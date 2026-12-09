// Formato de backup (versão 1): o mesmo arquivo serve ao artefato e ao PWA.
(function (root) {
  const MI = (root.MI = root.MI || {});

  // items = [{ adv, messages }]
  const toDocument = (items, now = new Date()) => ({
    app: 'mestre-ia', version: 1, exportedAt: now.toISOString(),
    adventures: items.map(({ adv, messages }) => ({ ...adv, messages })),
  });
  const serialize = (doc) => JSON.stringify(doc, null, 1);
  const filename = (now = new Date()) => `mestre-ia-backup-${now.toISOString().slice(0, 10)}.json`;

  // Lê o texto de um backup. Lança Error('formato') se não for do Mestre IA.
  function parse(text) {
    const j = JSON.parse(text);
    if (!j || j.app !== 'mestre-ia' || !Array.isArray(j.adventures)) throw new Error('formato');
    const out = [];
    for (const a of j.adventures) {
      const { messages = [], ...adv } = a;
      if (!adv.id || !adv.title) continue;
      out.push({ adv, messages: [...messages].sort((x, y) => (x.i ?? 0) - (y.i ?? 0)) });
    }
    return out;
  }

  MI.backup = { toDocument, serialize, filename, parse };
  if (typeof module !== 'undefined') module.exports = MI.backup;
})(typeof window !== 'undefined' ? window : globalThis);
