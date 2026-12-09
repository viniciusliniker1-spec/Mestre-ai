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
  function segments(text, opts = {}) {
    const maxChars = opts.maxChars || 1800, limit = opts.limit || 100;
    let segs = [];
    for (const piece of tags.parse(text)) {
      const speech = piece.kind === 'speech';
      const who = speech ? piece.who : '';
      // o elenco manda no gênero quando o personagem é conhecido (opts.genderFor)
      const g = speech ? ((opts.genderFor && opts.genderFor(who)) || piece.g) : 'n';
      const voice = g === 'f' ? 'female' : g === 'm' ? 'male' : 'narrator';
      for (const p of piece.text.split(/\n+/).map((s) => s.trim()).filter(Boolean)) {
        for (const part of splitLong(p, maxChars)) segs.push({ voice, who, text: part });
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

  MI.speech = { segments };
  if (typeof module !== 'undefined') module.exports = MI.speech;
})(typeof window !== 'undefined' ? window : globalThis);
