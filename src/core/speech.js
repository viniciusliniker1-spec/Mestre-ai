// Texto -> trechos de voz. Cada trecho tem voz ('narrator', 'female' ou 'male') e quem fala (who).
(function (root) {
  const MI = (root.MI = root.MI || {});
  const tags = root.MI.tags || (typeof require !== 'undefined' ? require('./tags.js') : null);

  function splitLong(t, maxChars) {
    if (t.length <= maxChars) return [t];
    const out = [];
    let cur = '';
    for (const s of t.split(/(?<=[.!?…])\s+/)) {
      if ((cur + ' ' + s).length > maxChars) { if (cur.trim()) out.push(cur.trim()); cur = s; } else cur += ' ' + s;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.flatMap((p) => (p.length > maxChars ? p.match(new RegExp(`[\\s\\S]{1,${maxChars}}`, 'g')) : [p]));
  }

  // opts.maxChars: tamanho máximo de um trecho. opts.merge: junta parágrafos seguidos da mesma voz.
  // opts.limit: máximo de trechos.
  const nrm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Texto sem etiquetas <fala>: as falas entre aspas viram voz feminina quando o nome de uma
  // das mulheres da lista aparece logo antes (ou, se não houver, logo depois) da fala.
  // Quem fala é quem foi citado mais perto: nome feminino ou "ela" contra "ele" e nomes masculinos.
  function splitQuotes(text, names, males, state) {
    const re = /(?:“([^”]{6,})”|"([^"\n]{6,})")/g;
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const mark = (list) => new RegExp('(?<![a-z])(?:' + list.map(esc).join('|') + ')(?![a-z])', 'g');
    const F = mark([...names, 'ela', 'mulher']), M = mark(['ele', 'homem', ...males]);
    const near = (chunk, from) => {
      const t = nrm(chunk); let f = -1, m = -1, x;
      F.lastIndex = 0; while ((x = F.exec(t))) f = x.index;
      M.lastIndex = 0; while ((x = M.exec(t))) m = x.index;
      return { f, m };
    };
    // sem nome por perto, a fala continua com quem falou por último
    const verdict = (before, after) => {
      const b = near(before); if (b.f >= 0 || b.m >= 0) return (state.last = b.f > b.m);
      const t = nrm(after); F.lastIndex = 0; M.lastIndex = 0;
      const f = F.exec(t), mm = M.exec(t);
      if (f || mm) return (state.last = !!f && (!mm || f.index < mm.index));
      return !!state.last;
    };
    const out = []; let last = 0, m;
    while ((m = re.exec(text))) {
      const before = ((state.ctx || '') + text.slice(0, m.index)).replace(/"[^"]*"|“[^”]*”/g, ' '), after = text.slice(m.index + m[0].length, m.index + m[0].length + 70).split(/["“]/)[0];
      if (!verdict(before, after)) continue;
      if (m.index > last) out.push({ text: text.slice(last, m.index), female: false });
      out.push({ text: m[1] || m[2], female: true }); last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), female: false });
    state.ctx = ((state.ctx || '') + text + '\n').slice(-1500);
    return out.length ? out : [{ text, female: false }];
  }

  function segments(text, opts = {}) {
    const maxChars = opts.maxChars || 1800, limit = opts.limit || 100;
    let segs = []; const qstate = { last: false };
    for (const piece of tags.parse(text)) {
      const speech = piece.kind === 'speech';
      const who = speech ? piece.who : '';
      // o elenco manda no gênero quando o personagem é conhecido (opts.genderFor)
      const g = speech ? ((opts.genderFor && opts.genderFor(who)) || piece.g) : 'n';
      // só as mulheres usam a voz feminina; todo o resto fala com a voz do mestre
      const voice = g === 'f' && !opts.single ? 'female' : 'narrator';
      const names = opts.single ? [] : (opts.femaleNames || []).map(nrm).filter(Boolean);
      for (const p of piece.text.split(/\n+/).map((s) => s.trim()).filter(Boolean)) {
        const parts = !speech && names.length ? splitQuotes(p, names, (opts.maleNames || []).map(nrm).filter(Boolean), qstate) : [{ text: p, female: false }];
        for (const q of parts) for (const part of splitLong(q.text.trim(), maxChars)) if (part) segs.push({ voice: q.female ? 'female' : voice, who: opts.single ? '' : q.female ? (opts.femaleNames || [])[0] : who, text: part });
      }
    }
    if (opts.merge) {
      const merged = [];
      for (const s of segs) {
        const prev = merged[merged.length - 1];
        if (prev && prev.voice === s.voice && prev.who === s.who && prev.text.length + 2 + s.text.length <= maxChars) prev.text += '\n\n' + s.text;
        else merged.push({ ...s });
      }
      segs = merged;
    }
    return segs.slice(0, limit);
  }

  // Escolhe vozes do navegador (speechSynthesis) para narrador, mulheres e homens.
  // list = [{ id, name, lang }]. Só vozes em português; sem voz masculina, usa a mesma com tom mais grave.
  const FEMALE = /(francisca|thalita|maria|luciana|vit[oó]ria|camila|fernanda|raquel|isabela|google portugu[eê]s do brasil|female|feminin)/i;
  const MALE = /(ant[oô]nio|daniel|felipe|ricardo|donato|humberto|jo[aã]o|male|masculin)/i;
  function pickVoices(list) {
    const pt = (list || []).filter((v) => /^pt/i.test(v.lang || ''));
    const brFirst = [...pt.filter((v) => /pt[-_]br/i.test(v.lang)), ...pt.filter((v) => !/pt[-_]br/i.test(v.lang))];
    const female = brFirst.find((v) => FEMALE.test(v.name)) || null;
    const male = brFirst.find((v) => MALE.test(v.name) && v !== female) || null;
    const any = brFirst[0] || null;
    const f = female || any, m = male || any;
    return {
      narrator: { id: m && m.id, pitch: male ? 1 : 0.8, rate: 0.95 },
      female: { id: f && f.id, pitch: female ? 1 : 1.1, rate: 1 },
      male: { id: m && m.id, pitch: male ? 1 : 0.8, rate: 1 },
    };
  }

  MI.speech = { segments, pickVoices };
  if (typeof module !== 'undefined') module.exports = MI.speech;
})(typeof window !== 'undefined' ? window : globalThis);
