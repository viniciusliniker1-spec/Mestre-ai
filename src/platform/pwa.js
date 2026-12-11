// Plataforma "PWA": narrador via servidor (qualquer modelo), aventuras em arquivos no servidor,
// voz ElevenLabs via /api/tts (voz do narrador e das personagens femininas), ditado pelo navegador.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const j = async (path, method, body) => {
    const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 401) { location.href = '/login'; throw Object.assign(new Error('sessão'), { code: 'session_expired' }); }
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
    if (r.status === 401) { location.href = '/login'; throw { code: 'session_expired', message: 'sessão expirada' }; }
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
      const r = await fetch('/api/llm/json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req, tier: o.tier || 'quick' }) });
      if (r.status === 401) { location.href = '/login'; throw { code: 'session_expired', message: 'sessão expirada' }; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw { code: d.code || 'upstream_error', message: d.error || r.statusText };
      if (!d.json) throw { code: 'invalid_json', message: 'resposta sem JSON', text: d.text };
      return d.json;
    },
  };

  // ---- Voz ElevenLabs (via servidor): um trecho por vez, o próximo já sendo buscado ----
  const player = new Audio();
  const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
  let gen = 0, ttsHandlers = [], unlocked = false;
  const emit = (state) => ttsHandlers.forEach((h) => h({ state }));
  const endPlayback = () => { const f = player.onended; player.onended = null; player.pause(); if (f) f(); };
  async function clip(seg) {
    const r = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: seg.text, voice: seg.voice, who: seg.who, voiceId: seg.pick && seg.pick.eleven }) });
    if (!r.ok) throw { code: 'upstream_error', message: (await r.json().catch(() => ({}))).error || 'falha na voz' };
    return URL.createObjectURL(await r.blob());
  }
  const ttsApi = {
    kind: 'eleven', maxChars: 2400, merge: true, voices: [], rate: false,
    unlock() { if (unlocked) return; unlocked = true; player.src = SILENT; player.play().catch(() => {}); },
    async speak(segments, o = {}) {
      if (!segments.length) return;
      const me = ++gen; endPlayback(); emit('speaking');
      let next = clip(segments[0]);
      try {
        await next.then(() => {}, async (e) => {   // a ElevenLabs falhou antes de tocar: usa a voz do navegador
          if (!ttsApi.fallback) throw e;
          next = null; emit('idle');
          await ttsApi.fallback.speak(segments.flatMap((s) => (MI.speech.segments(s.text, { maxChars: ttsApi.fallback.maxChars }).map((x) => ({ ...s, text: x.text })))), o);
          throw { fallback: true };
        });
        for (let i = 0; i < segments.length; i++) {
          const url = await next;
          if (me !== gen) { URL.revokeObjectURL(url); return; }
          next = i + 1 < segments.length ? clip(segments[i + 1]) : null;
          if (next) next.catch(() => {});
          await new Promise((ok, no) => { player.onended = ok; player.onerror = () => no({ code: 'upstream_error', message: 'não consegui tocar o áudio' }); player.src = url; player.play().catch(() => no({ code: 'upstream_error', message: 'o navegador bloqueou o áudio' })); });
          URL.revokeObjectURL(url);
          if (me !== gen) return;
        }
      } catch (e) { if (e && e.fallback) return { fallback: true }; throw e; }
      finally { if (me === gen) emit('idle'); }
    },
    async stop() { gen++; endPlayback(); emit('idle'); if (ttsApi.fallback) ttsApi.fallback.stop(); },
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

  // Service worker + botão "Instalar app" (Chrome/Edge) + dica para iPhone
  let deferredInstall = null;
  function setupInstall() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    const btn = document.getElementById('installBtn'), note = document.getElementById('installNote');
    if (!btn) return;
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (standalone) return;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; btn.hidden = false; });
    window.addEventListener('appinstalled', () => { btn.hidden = true; deferredInstall = null; });
    btn.onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice.catch(() => {}); deferredInstall = null; btn.hidden = true; };
    if (/iphone|ipad|ipod/i.test(navigator.userAgent) && note) {
      note.textContent = 'Para instalar: toque em Compartilhar e depois em "Adicionar à Tela de Início".';
      note.hidden = false;
    }
  }

  const P = (MI.platform = {
    name: 'pwa',
    caps: { voiceTags: true },
    store, llm, tts: null, stt: sttApi, files: filesApi,
    async init() {
      const st = P.fetchStatus ? await P.fetchStatus() : await j('/api/status', 'GET');
      const browser = MI.browserTTS && MI.browserTTS.create();
      ttsApi.fallback = browser;
      P.engines = [st.tts && { id: 'eleven', label: 'ElevenLabs', tts: ttsApi }, browser && { id: 'browser', label: 'Voz do navegador (Google/Microsoft)', tts: browser }].filter(Boolean);
      P.useEngine = (id) => { const e = P.engines.find((x) => x.id === id) || P.engines[0]; P.tts = e ? e.tts : null; return e ? e.id : null; };
      P.useEngine(null);
      P.canPlay = true;
      if (st.image) {
        P.images = {
          available: () => true,
          async generate(prompt, refs = []) {
            const r = await fetch('/api/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, refs }) });
            if (r.status === 401) { location.href = '/login'; throw new Error('sessão expirada'); }
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Não consegui gerar a imagem.');
            return r.blob();
          },
          async save(adv, id, blob) { const r = await fetch(`${A}/${adv}/images/${id}`, { method: 'PUT', headers: { 'content-type': blob.type || 'image/png' }, body: blob }); if (!r.ok) throw new Error('Não consegui guardar a imagem.'); },
          blob: async (adv, id) => { const r = await fetch(`${A}/${adv}/images/${id}`); return r.ok ? r.blob() : null; },
          url: async (adv, id) => `${A}/${adv}/images/${id}`,
        };
      }
      setupInstall();
      return st.provider === 'mock'
        ? { status: '⚠ Sem IA conectada (modo de teste). Configure o arquivo .env.', warn: true, emptyHint: 'Nenhuma aventura ainda. Crie a primeira.' }
        : { status: `IA: ${st.provider} · ${st.model}`, warn: false, emptyHint: 'Nenhuma aventura ainda. Crie a primeira.' };
    },
    voiceNote: () => 'Ditado indisponível neste navegador. Use Chrome ou Edge, ou o microfone do teclado do celular.',
  });
})(typeof window !== 'undefined' ? window : globalThis);
