// Modo "só navegador" (GitHub Pages): sem servidor. Vem DEPOIS de pwa.js e troca o que depende dele.
// Aventuras no IndexedDB do aparelho; a IA é chamada direto do navegador com a chave guardada só neste aparelho.
(function (root) {
  const MI = root.MI, P = MI.platform;

  /* ---------- Armazenamento: IndexedDB ---------- */
  const DB = 'mestre-ia';
  let dbp = null;
  const open = () => (dbp = dbp || new Promise((ok, no) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('adv')) d.createObjectStore('adv', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('msgs')) d.createObjectStore('msgs', { keyPath: ['adv', 'i'] }).createIndex('adv', 'adv');
      if (!d.objectStoreNames.contains('imgs')) d.createObjectStore('imgs', { keyPath: ['adv', 'id'] }).createIndex('adv', 'adv');
    };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const run = async (stores, mode, fn) => {
    const d = await open();
    return new Promise((ok, no) => {
      const tx = d.transaction(stores, mode); let out;
      Promise.resolve(fn(...stores.map((s) => tx.objectStore(s)))).then((v) => { out = v; }, no);
      tx.oncomplete = () => ok(out); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error);
    });
  };
  const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const msgsOf = (s, id) => req(s.index('adv').getAll(id)).then((l) => l.sort((a, b) => a.i - b.i).map(({ adv, ...m }) => m));
  const store = {
    list: () => run(['adv'], 'readonly', (a) => req(a.getAll())).then((l) => l.sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0))),
    create: (a) => run(['adv'], 'readwrite', (s) => req(s.put(a))),
    patch: (id, p) => run(['adv'], 'readwrite', async (s) => { const cur = await req(s.get(id)); if (cur) await req(s.put({ ...cur, ...p, id })); }),
    messages: (id) => run(['msgs'], 'readonly', (s) => msgsOf(s, id)),
    add: (id, m) => store.addMany(id, [m]),
    addMany: (id, list) => run(['msgs'], 'readwrite', async (s) => { for (const m of list) await req(s.put({ ...m, adv: id })); }),
    trim: (id, keep) => run(['msgs'], 'readwrite', async (s) => { for (const m of await req(s.index('adv').getAll(id))) if (m.i >= keep) await req(s.delete([id, m.i])); }),
    remove: (id) => run(['adv', 'msgs', 'imgs'], 'readwrite', async (a, s, g) => {
      await req(a.delete(id));
      for (const m of await req(s.index('adv').getAll(id))) await req(s.delete([id, m.i]));
      for (const x of await req(g.index('adv').getAll(id))) await req(g.delete([id, x.id]));
    }),
  };

  /* ---------- Conexão com a IA (fica só neste aparelho) ---------- */
  const KEY = 'mi-conn';
  const PRESETS = {
    anthropic: { label: 'Claude (Anthropic)', base: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5', quick: 'claude-haiku-5-5' },
    gemini: { label: 'Gemini (Google)', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite', quick: 'gemini-3.5-flash-lite' },
    openrouter: { label: 'OpenRouter (vários modelos)', base: 'https://openrouter.ai/api/v1', model: '', quick: '' },
    openai: { label: 'Outra API compatível com OpenAI', base: 'https://api.openai.com/v1', model: '', quick: '' },
  };
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const keep = (c) => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {} };
  const ready = (c) => !!(c.key && c.model);
  const LLMErr = (message, code, text) => ({ code, message, text });
  const codeFor = (s) => (s === 429 ? 'rate_limited' : s === 401 || s === 403 ? 'not_granted' : 'upstream_error');

  async function* sse(body) {
    const dec = new TextDecoder(), reader = body.getReader(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const ev = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = ev.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
        if (data) yield data;
      }
    }
  }
  async function stream(rq, o = {}) {
    const c = load();
    if (!ready(c)) throw LLMErr('Conecte uma IA em "Conectar IA" na barra lateral.', 'not_granted');
    const model = (o.tier === 'quick' && c.quick) || c.model, maxTokens = rq.task === 'summary' ? 900 : 1400;
    let acc = '', truncated = false, r;
    const system = rq.system, messages = rq.messages;
    try {
      r = c.provider === 'anthropic'
        ? await fetch(c.base.replace(/\/$/, '') + '/messages', { method: 'POST', signal: o.signal,
            headers: { 'content-type': 'application/json', 'x-api-key': c.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
            body: JSON.stringify({ model, max_tokens: maxTokens, ...(system ? { system } : {}), messages, stream: true }) })
        : await fetch(c.base.replace(/\/$/, '') + '/chat/completions', { method: 'POST', signal: o.signal,
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.key },
            body: JSON.stringify({ model, max_tokens: maxTokens, stream: true, messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages] }) });
    } catch (e) { throw e && e.name === 'AbortError' ? LLMErr('cancelado', 'cancelled', acc) : LLMErr('Sem conexão com a IA. Veja a internet e a chave.', 'upstream_error'); }
    if (!r.ok) throw LLMErr(`IA ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`, codeFor(r.status));
    try {
      for await (const data of sse(r.body)) {
        if (data === '[DONE]') break;
        let j; try { j = JSON.parse(data); } catch { continue; }
        let t = '';
        if (c.provider === 'anthropic') { if (j.type === 'content_block_delta' && j.delta && j.delta.text) t = j.delta.text; else if (j.type === 'message_delta' && j.delta && j.delta.stop_reason === 'max_tokens') truncated = true; }
        else { const ch = j.choices && j.choices[0]; if (ch && ch.delta && ch.delta.content) t = ch.delta.content; if (ch && ch.finish_reason === 'length') truncated = true; }
        if (t) { acc += t; if (o.onText) o.onText({ text: acc, delta: t }); }
      }
    } catch (e) { throw e && e.name === 'AbortError' ? LLMErr('cancelado', 'cancelled', acc) : LLMErr(String(e), 'upstream_error', acc); }
    if (!acc.trim()) throw LLMErr('sem texto', 'empty_completion');
    return { text: acc, truncated };
  }
  P.llm = {
    stream,
    complete: async (rq, o = {}) => (await stream(rq, { tier: o.tier || 'quick' })).text,
    json: async (rq, o = {}) => {
      const text = (await stream(rq, { tier: o.tier || 'quick' })).text, j = MI.prompt.extractJson(text);
      if (!j) throw LLMErr('resposta sem JSON', 'invalid_json', text);
      return j;
    },
  };
  P.store = store;
  P.name = 'pages';

  /* ---------- Imagens das cenas: Gemini direto do navegador ---------- */
  const GEMINI = 'gemini-2.5-flash-image';
  const b64blob = (b64, type) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: type || 'image/png' }); };
  P.images = {
    // com o narrador no Gemini, a mesma chave serve para as imagens
    key: () => { const c = load(); return (c.gemini && c.gemini.key) || (c.provider === 'gemini' ? c.key : '') || ''; },
    available: () => !!P.images.key(),
    async generate(prompt, refs = []) {
      const g = { ...(load().gemini || {}), key: P.images.key() };
      let r;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(g.model || GEMINI)}:generateContent`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': g.key },
          body: JSON.stringify({ contents: [{ parts: [...refs.map((x) => ({ inlineData: { mimeType: x.mime, data: x.data } })), { text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }),
        });
      } catch { throw new Error('Sem conexão com o Gemini.'); }
      if (!r.ok) throw new Error(r.status === 400 || r.status === 403 ? 'O Gemini recusou a chave ou o modelo. Confira em Conectar IA.' : r.status === 429 ? 'Limite do Gemini atingido. Tente mais tarde.' : `Gemini ${r.status}`);
      const j = await r.json().catch(() => ({}));
      const part = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).find((x) => x.inlineData || x.inline_data);
      const d = part && (part.inlineData || part.inline_data);
      if (!d || !d.data) throw new Error('O Gemini não gerou imagem para esta cena.');
      return b64blob(d.data, d.mimeType || d.mime_type);
    },
    save: (adv, id, blob) => run(['imgs'], 'readwrite', (s) => req(s.put({ adv, id, blob }))),
    blob: (adv, id) => run(['imgs'], 'readonly', (s) => req(s.get([adv, id]))).then((x) => (x && x.blob) || null),
    url: (adv, id) => run(['imgs'], 'readonly', (s) => req(s.get([adv, id]))).then((x) => (x && x.blob ? URL.createObjectURL(x.blob) : null)),
  };

  /* ---------- Janela "Conectar IA" ---------- */
  function connectDialog() {
    const c = { provider: 'anthropic', ...PRESETS.anthropic, ...load() };
    const d = document.createElement('dialog'); d.id = 'connDlg'; d.className = 'dlg';
    const mk = (t, tag = 'input', type = 'text') => { const l = document.createElement('label'); l.append(document.createTextNode(t)); const i = document.createElement(tag); if (tag === 'input') i.type = type; l.append(i); d.append(l); return i; };
    const h = document.createElement('h3'); h.textContent = 'Conectar IA'; d.append(h);
    const info = document.createElement('p'); info.className = 'hint';
    info.textContent = 'A chave fica só neste aparelho e nunca vai para o GitHub. Quem abrir este site em outro aparelho precisa colocar a própria chave.'; d.append(info);
    const pv = mk('Serviço', 'select'); for (const [k, v] of Object.entries(PRESETS)) { const o = document.createElement('option'); o.value = k; o.textContent = v.label; pv.append(o); }
    const key = mk('Chave de API', 'input', 'password'), base = mk('Endereço da API'), model = mk('Modelo do narrador'), quick = mk('Modelo rápido (opcional, para ficha e resumo)');
    key.autocomplete = 'off';
    pv.value = c.provider; key.value = c.key || ''; base.value = c.base; model.value = c.model || ''; quick.value = c.quick || '';
    pv.onchange = () => { const p = PRESETS[pv.value]; base.value = p.base; model.value = p.model; quick.value = p.quick; };
    const gh = document.createElement('h4'); gh.textContent = 'Imagens das cenas (opcional)'; d.append(gh);
    const gi = document.createElement('p'); gi.className = 'hint'; gi.textContent = 'Chave da API do Gemini. As imagens só saem em cenas importantes, com limite por sessão. Se o narrador for o Gemini, a mesma chave já vale para as imagens.'; d.append(gi);
    const gk = mk('Chave do Gemini', 'input', 'password'), gm = mk('Modelo de imagem');
    const gcur = c.gemini || {}; gk.value = gcur.key || ''; gm.value = gcur.model || GEMINI; gk.autocomplete = 'off';
    const err = document.createElement('div'); err.className = 'err'; d.append(err);
    const act = document.createElement('div'); act.className = 'actions';
    const no = document.createElement('button'); no.className = 'btn ghost'; no.textContent = 'Cancelar'; no.onclick = () => d.close();
    const ok = document.createElement('button'); ok.className = 'btn'; ok.textContent = 'Salvar';
    ok.onclick = () => {
      const narr = key.value.trim() || model.value.trim();   // o narrador é opcional se só quiser as imagens agora
      if (narr && !(key.value.trim() && model.value.trim())) { err.textContent = 'Para o narrador, preencha a chave e o modelo (ex.: ' + (PRESETS[pv.value].model || 'o nome do modelo no seu serviço') + ').'; return; }
      if (!narr && !gk.value.trim() && pv.value !== 'gemini') { err.textContent = 'Preencha a chave do narrador ou a do Gemini.'; return; }
      keep({ provider: pv.value, key: key.value.trim(), base: base.value.trim() || PRESETS[pv.value].base, model: model.value.trim(), quick: quick.value.trim(), gemini: gk.value.trim() && pv.value !== 'gemini' ? { key: gk.value.trim(), model: gm.value.trim() || GEMINI } : undefined });
      d.close(); paintStatus();
    };
    act.append(no, ok); d.append(act); d.onclose = () => d.remove();
    document.body.append(d); d.showModal();
  }
  function paintStatus() {
    const c = load(), s = document.getElementById('status');
    const ib = document.getElementById('imgBtn'); if (ib) ib.hidden = !P.images.available();
    if (s) { s.textContent = ready(c) ? `IA: ${PRESETS[c.provider] ? PRESETS[c.provider].label : c.provider} · ${c.model}` : '⚠ Nenhuma IA conectada. Toque em "Conectar IA".'; s.classList.toggle('warn', !ready(c)); }
  }

  P.fetchStatus = async () => ({ provider: 'pages', tts: false });   // não há servidor para perguntar
  const baseInit = P.init;
  P.init = async () => {
    await baseInit.call(P);   // monta vozes do navegador e o botão de instalar
    P.engines = (P.engines || []).filter((e) => e.id === 'browser');
    P.useEngine(null);
    const foot = document.querySelector('.side-foot');
    if (foot && !document.getElementById('connBtn')) { const b = document.createElement('button'); b.className = 'btn ghost'; b.id = 'connBtn'; b.textContent = '🔌 Conectar IA'; b.onclick = connectDialog; foot.prepend(b); }
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}
    const c = load();
    return { status: ready(c) ? `IA: ${PRESETS[c.provider] ? PRESETS[c.provider].label : c.provider} · ${c.model}` : '⚠ Nenhuma IA conectada. Toque em "Conectar IA".', warn: !ready(c), emptyHint: 'Nenhuma aventura ainda. Conecte uma IA e crie a primeira. Para trazer as suas, use Importar.' };
  };
})(typeof window !== 'undefined' ? window : globalThis);
