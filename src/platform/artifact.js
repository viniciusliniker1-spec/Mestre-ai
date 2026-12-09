// Plataforma "artefato" (claude.ai): narrador = Claude (sample), aventuras no db da nuvem
// (ou neste navegador), voz do Claude (tts), ditado (dictation) e arquivos (downloads).
(function (root) {
  const MI = (root.MI = root.MI || {});
  const use = (n) => (root.claude && root.claude.use ? root.claude.use(n) : Promise.resolve(null)).catch(() => null);
  const pad = (n) => String(n).padStart(6, '0');
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const sortAdv = (l) => l.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  let db = null, sample = null, downloads = null, dict = null, tts = null;

  // ---- Armazenamento: nuvem (db) quando disponível, senão este navegador ----
  const LS = 'mestre-ia:v1';
  const mem = (() => { try { return JSON.parse(localStorage.getItem(LS)) || { advs: {}, msgs: {} }; } catch { return { advs: {}, msgs: {} }; } })();
  const flush = () => { try { localStorage.setItem(LS, JSON.stringify(mem)); } catch {} };

  const store = {
    async list() {
      if (db) return sortAdv((await db.collection('adventures').get()).docs.map((d) => ({ ...d.data() })));
      return sortAdv(Object.values(mem.advs).map(clone));
    },
    async create(a) {
      if (db) return db.doc('adventures/' + a.id).set(clone(a));
      mem.advs[a.id] = clone(a); mem.msgs[a.id] = []; flush();
    },
    async patch(id, p) {
      if (db) return db.doc('adventures/' + id).update(clone(p));
      Object.assign(mem.advs[id], clone(p)); flush();
    },
    async messages(id) {
      if (db) return (await db.collection(`adventures/${id}/messages`).orderBy('i').get()).docs.map((d) => ({ ...d.data() }));
      return clone(mem.msgs[id] || []);
    },
    async add(id, m) {
      if (db) return db.doc(`adventures/${id}/messages/${pad(m.i)}`).set(clone(m));
      (mem.msgs[id] ||= []).push(clone(m)); flush();
    },
    async addMany(id, msgs) { for (const m of msgs) await this.add(id, m); },
    async trim(id, keep) {
      if (db) {
        const snap = await db.collection(`adventures/${id}/messages`).where('i', '>=', keep).get();
        for (const d of snap.docs) await db.doc(`adventures/${id}/messages/${d.id}`).delete();
        return;
      }
      mem.msgs[id] = (mem.msgs[id] || []).filter((m) => m.i < keep); flush();
    },
    async remove(id) {
      if (db) { await this.trim(id, 0); return db.doc('adventures/' + id).delete(); }
      delete mem.advs[id]; delete mem.msgs[id]; flush();
    },
  };

  // ---- Narrador: o artefato só aceita um texto, então sistema + mensagens viram um bloco ----
  const toInput = (req) => [req.system, ...req.messages.map((m) => m.content)].filter(Boolean).join('\n\n');
  const llm = {
    stream: (req, o = {}) => sample(toInput(req), { cache: false, signal: o.signal, modelTier: o.tier || 'default', onText: o.onText }),
    complete: async (req, o = {}) => (await sample(toInput(req), { cache: false, modelTier: o.tier || 'quick' })).text,
    json: (req, o = {}) => sample.json(toInput(req), { cache: false, modelTier: o.tier || 'quick' }),
  };

  // ---- Voz do Claude: uma voz escolhida pelo usuário (as falas <f> ainda não trocam de voz aqui) ----
  const ttsApi = () => ({
    kind: 'claude', maxChars: 1800, merge: false,
    voices: [{ id: 'buttery', label: 'Voz 1' }, { id: 'airy', label: 'Voz 2' }, { id: 'glassy', label: 'Voz 3' }, { id: 'rounded', label: 'Voz 4' }],
    rate: true,
    // Cada trecho vira uma linha com a voz do seu personagem: a do NPC (se escolhida) ou a padrão do gênero.
    speak: (segments, o = {}) => {
      const map = o.voices || {};
      // mulheres falam um pouco mais rápido, para soar mais jovens
      const base = o.rate || 1;
      const lines = segments.map((s) => ({ text: s.text.slice(0, 2000), voice: (s.pick && s.pick.claude) || map[s.voice] || 'buttery', rate: Math.min(1.5, Math.max(0.7, base * (s.voice === 'female' ? 1.1 : 1))) }));
      return tts.speak(lines, { rate: base, language: 'pt-BR' });
    },
    stop: () => tts.stop().catch(() => {}),
    setRate: (r) => { if (tts.setRate) tts.setRate(r); },
    onState: (h) => tts.onState(h),
  });
  const sttApi = () => ({
    start: () => dict.start(),
    stop: () => dict.stop(),
    onPartial: (h) => dict.onPartial(h),
    onFinal: (h) => dict.onFinal(h),
    onState: (h) => dict.onState(h),
  });
  const filesApi = () => ({ save: (filename, text) => downloads.save({ filename, data: text }) });

  const P = (MI.platform = {
    name: 'artifact',
    caps: { voiceTags: true },
    store, llm, tts: null, stt: null, files: null,
    async init() {
      [db, sample, downloads, dict, tts] = await Promise.all([use('db'), use('sample'), use('downloads'), use('dictation'), use('tts')]);
      const claude = tts ? ttsApi() : null, browser = MI.browserTTS && MI.browserTTS.create();
      P.engines = [claude && { id: 'claude', label: 'Voz do Claude', tts: claude }, browser && { id: 'browser', label: 'Voz do navegador (Google/Microsoft)', tts: browser }].filter(Boolean);
      P.useEngine = (id) => { const e = P.engines.find((x) => x.id === id) || P.engines[0]; P.tts = e ? e.tts : null; return e ? e.id : null; };
      P.useEngine(null);
      P.stt = dict ? sttApi() : null;
      P.files = downloads ? filesApi() : null;
      P.canPlay = !!sample;
      if (!sample) return { status: '⚠ Narrador indisponível nesta visualização.', warn: true, emptyHint: 'Nenhuma aventura ainda. Crie a primeira.' };
      if (db) return { status: 'Narrador: Claude · salvo na nuvem', warn: false, emptyHint: 'Nenhuma aventura ainda. Crie a primeira.' };
      return {
        status: '⚠ Nuvem indisponível nesta visualização: suas aventuras da nuvem não aparecem. Abra o link do artefato direto no claude.ai.',
        warn: true, emptyHint: 'Nenhuma aventura neste navegador. As que você salvou na nuvem não aparecem nesta visualização.',
      };
    },
    voiceNote: () => 'Voz indisponível aqui. O ditado e a narração funcionam no Chrome ou Edge, no computador. No celular, use o microfone do próprio teclado.',
  });
})(typeof window !== 'undefined' ? window : globalThis);
