// Forma de uma aventura e valores padrão. Campos novos sempre são opcionais:
// aventuras antigas precisam abrir sem migração.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const D = root.MI.dice || (typeof require !== 'undefined' ? require('./dice.js') : null);

  // Preenche o que faltar numa aventura vinda do banco, do servidor ou de um backup.
  function withDefaults(adv) {
    const a = { ...adv };
    a.summary = a.summary || '';
    a.summarizedUpTo = a.summarizedUpTo || 0;
    a.genre = a.genre || '';
    a.narratorStyle = a.narratorStyle || '';
    a.mature = !!a.mature;
    a.character = { name: 'Aventureiro', description: '', ...(a.character || {}) };
    a.character.attributes = { ...(a.character.attributes || {}) };
    return a;
  }

  // form = { title, genre, premise, narratorStyle, mature, charName, charDesc, attrs: { Força: 0, ... } }
  function newAdventure(form, id, now = Date.now()) {
    const attributes = Object.fromEntries(D.ATTRS.map((k) => [k, Math.max(-2, Math.min(5, +(form.attrs || {})[k] || 0))]));
    return {
      id, title: form.title.trim(), genre: (form.genre || '').trim(), premise: form.premise.trim(),
      narratorStyle: (form.narratorStyle || '').trim(), mature: !!form.mature,
      character: { name: form.charName.trim(), description: (form.charDesc || '').trim(), attributes },
      summary: '', summarizedUpTo: 0, createdAt: now, updatedAt: now,
    };
  }

  MI.state = { withDefaults, newAdventure };
  if (typeof module !== 'undefined') module.exports = MI.state;
})(typeof window !== 'undefined' ? window : globalThis);
