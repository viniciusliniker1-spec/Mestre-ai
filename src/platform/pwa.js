// Plataforma "PWA": narrador via servidor (qualquer modelo), aventuras em arquivos no servidor,
// voz ElevenLabs via /api/tts (voz do narrador e das personagens femininas), ditado pelo navegador.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const j = async (path, method, body) => {
    const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { code: 'upstream_error' });
    return data;
  };
  const A = '/api/store/adventures';
  const store = {
    list: () => j(A, 'GET'),
    create: (a) => j(A, 'POST', { adv: a }),
    patch: (id, p) => j(`${A}/${id}`, 'PATCH', { patch: p }),
    messages: (id) => j(`${A}/${id}/messages`, 'GET'),
    add: (id, m) => j(`${A}/${id}/messages`, 'POST', { messages: [m] }),
    addMany: (id, msgs) => j(`${A}/${id}/messages`, 'POST', { messages: msgs }),
    trim: (id, keep) => j(`${A}/${id}/trim`, 'POST', { keep }),
    remove: (id) => j(`${A}/${id}`, 'DELETE'),
  };

  // ---- Narrador: SSE do servidor ----
  async function stream(req, o = {}) {
    let acc = '', truncated = false;
    let r;
    try {
      r = await fetch('/api/llm/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req, tier: o.tier || 'default' }), signal: o.signal });
    } catch (e) {
      throw e && e.name === 'AbortError' ? { code: 'cancelled', message: 'cancelado', text: acc } : { code: 'upstream_error', message: String(e) };
    }
    if (!r.ok) throw { code: 'upstream_error', message: (await r.json().catch(() => ({}))).error || r.statusText };
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const ev = buf.slice(0, i); buf = buf.slice(i + 2);
          if (!ev.startsWith('data:')) continue;
          const m = JSON.parse(ev.slice(5));
          if (m.type === 'token') { acc += m.text; if (o.onText) o.onText({ text: acc, delta: m.text }); }
          else if (m.type === 'done') truncated = !!m.truncated;
          else if (m.type === 'error') throw { code: m.code || 'upstream_error', message: m.error, text: acc };
        }
      }
    } catch (e) {
      if (e && e.name === 'AbortError') throw { code: 'cancelled', message: 'cancelado', text: acc };
      throw e && e.code ? e : { code: 'upstream_error', message: String(e), text: acc };
    }
    if (!acc.trim()) throw { code: 'empty_completion', message: 'sem texto' };
    return { text: acc, truncated };
  }
  const llm = {
    stream,
    complete: async (req, o = {}) => (await stream(req, { tier: o.tier || 'quick' })).text,
    json: async (req, o = {}) => {
      const t = (await stream(req, { tier: o.tier || 'quick' })).text;
      const m = t.match(/[\[{][\s\S]*[\]}]/);
      try { return JSON.parse(m ? m[0] : t); } catch { throw { code: 'invalid_json', message: 'resposta sem JSON', text: t }; }
    },
  };

  // ---- Voz ElevenLabs (via servidor): um trecho por vez, o próximo já sendo buscado ----
  const player = new Audio();
  const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
  let gen = 0, ttsHandlers = [], unlocked = false;
  const emit = (state) => ttsHandlers.forEach((h) => h({ state }));
  const endPlayback = () => { const f = player.onended; player.onended = null; player.pause(); if (f) f(); };
  async function clip(seg) {
    const r = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: seg.text, voice: seg.voice }) });
    if (!r.ok) throw { code: 'upstream_error', message: (await r.json().catch(() => ({}))).error || 'falha na voz' };
    return URL.createObjectURL(await r.blob());
  }
  const ttsApi = {
    kind: 'eleven', maxChars: 2400, merge: true, voices: [], rate: false,
    unlock() { if (unlocked) return; unlocked = true; player.src = SILENT; player.play().catch(() => {}); },
    async speak(segments) {
      if (!segments.length) return;
      const me = ++gen; endPlayback(); emit('speaking');
      let next = clip(segments[0]);
      try {
        for (let i = 0; i < segments.length; i++) {
          const url = await next;
          if (me !== gen) { URL.revokeObjectURL(url); return; }
          next = i + 1 < segments.length ? clip(segments[i + 1]) : null;
          if (next) next.catch(() => {});
          await new Promise((ok, no) => { player.onended = ok; player.onerror = () => no({ code: 'upstream_error', message: 'não consegui tocar o áudio' }); player.src = url; player.play().catch(() => no({ code: 'upstream_error', message: 'o navegador bloqueou o áudio' })); });
          URL.revokeObjectURL(url);
          if (me !== gen) return;
        }
      } finally { if (me === gen) emit('idle'); }
    },
    async stop() { gen++; endPlayback(); emit('idle'); },
    onState(h) { ttsHandlers.push(h); return () => { ttsHandlers = ttsHandlers.filter((x) => x !== h); }; },
  };

  // ---- Ditado: reconhecimento de voz do navegador (Chrome/Edge) ----
  const SR = root.SpeechRecognition || root.webkitSpeechRecognition;
  let rec = null, sttP = [], sttF = [], sttS = [], recEnded = null;
  const sttApi = SR ? {
    start() {
      return new Promise((ok, no) => {
        rec = new SR(); rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = true;
        let first = true, failed = null;
        rec.onstart = () => { sttS.forEach((h) => h({ state: 'listening' })); ok(); };
        rec.onresult = (e) => {
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const r = e.results[i];
            if (r.isFinal) { const t = r[0].transcript.trim(); sttF.forEach((h) => h({ text: (first ? '' : ' ') + t })); first = false; }
            else interim += r[0].transcript;
          }
          sttP.forEach((h) => h({ text: interim }));
        };
        rec.onerror = (e) => { failed = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'not_granted' : e.error === 'no-speech' || e.error === 'aborted' ? null : 'upstream_error'; if (failed) no({ code: failed, message: e.error }); };
        rec.onend = () => { sttP.forEach((h) => h({ text: '' })); sttS.forEach((h) => h({ state: 'idle', reason: failed || 'stopped' })); if (recEnded) { recEnded(); recEnded = null; } };
        try { rec.start(); } catch (e) { no({ code: 'upstream_error', message: String(e) }); }
      });
    },
    stop() { return new Promise((ok) => { if (!rec) return ok(); recEnded = ok; try { rec.stop(); } catch { ok(); } }); },
    onPartial: (h) => { sttP.push(h); },
    onFinal: (h) => { sttF.push(h); },
    onState: (h) => { sttS.push(h); },
  } : null;

  const filesApi = {
    async save(filename, text) {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return { status: 'saved' };
    },
  };

  const P = (MI.platform = {
    name: 'pwa',
    caps: { voiceTags: false },
    store, llm, tts: null, stt: sttApi, files: filesApi,
    async init() {
      const st = await j('/api/status', 'GET');
      P.tts = st.tts ? ttsApi : null;
      P.caps.voiceTags = !!st.tts;   // sem ElevenLabs não há por que marcar as falas
      P.canPlay = true;
      return st.provider === 'mock'
        ? { status: '⚠ Sem IA conectada (modo de teste). Configure o arquivo .env.', warn: true, emptyHint: 'Nenhuma aventura ainda. Crie a primeira.' }
        : { status: `IA: ${st.provider} · ${st.model}`, warn: false, emptyHint: 'Nenhuma aventura ainda. Crie a primeira.' };
    },
    voiceNote: () => 'Ditado indisponível neste navegador. Use Chrome ou Edge, ou o microfone do teclado do celular.',
  });
})(typeof window !== 'undefined' ? window : globalThis);
