// Forma de uma aventura, elenco, ficha do mundo e aplicação do que o diretor de cena devolve.
// Campos novos são sempre opcionais: aventuras antigas abrem sem migração.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const D = root.MI.dice || (typeof require !== 'undefined' ? require('./dice.js') : null);

  const LIMITS = { cast: 60, inventory: 50, facts: 40, conditions: 20, quests: 20, field: 400 };
  const AMBIENCES = ['chuva', 'vento', 'fogueira', 'taverna', 'caverna', 'floresta', 'cidade', 'silencio'];
  const STATUSES = ['presente', 'ausente', 'morto'];
  const QUEST_STATUS = ['ativa', 'concluída', 'falhou'];

  const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const str = (v, max = LIMITS.field) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const castKey = (name) => norm(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  const defaultState = () => ({ location: '', time: '', weather: '', mood: '', ambience: '', hp: null, hpMax: null, conditions: [], coins: 0, inventory: [], quests: [] });
  const defaultPrefs = () => ({ persona: '', length: 'media', tone: { humor: 1, horror: 1, romance: 1, violencia: 1 }, lines: [], veils: [], autoSheet: true });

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
    a.cast = { ...(a.cast || {}) };
    a.castArchive = { ...(a.castArchive || {}) };
    a.state = { ...defaultState(), ...(a.state || {}) };
    a.facts = Array.isArray(a.facts) ? a.facts : [];
    a.recap = a.recap || '';
    a.recapAt = a.recapAt || 0;
    const p = a.prefs || {};
    a.prefs = { ...defaultPrefs(), ...p, tone: { ...defaultPrefs().tone, ...(p.tone || {}) }, lines: p.lines || [], veils: p.veils || [] };
    return a;
  }

  /* ---------- Idade e conteúdo adulto ---------- */
  // Idade citada na descrição ("Jovem de 17 anos"), para aventuras antigas sem o campo idade.
  function inferAge(adv) {
    const m = String((adv.character && adv.character.description) || '').match(/\b(\d{1,2})\s*anos\b/i);
    return m ? +m[1] : null;
  }
  const effectiveAge = (adv) => { const c = adv.character || {}; return c.age ? +c.age : inferAge(adv); };
  // Conteúdo adulto só vale para adulto: idade desconhecida não libera nada a mais que o jogador já tinha
  // marcado, mas qualquer idade abaixo de 18 (informada ou descrita) desliga o modo adulto.
  const isAdultContent = (adv) => !!adv.mature && !(effectiveAge(adv) != null && effectiveAge(adv) < 18);
  // Valida a idade digitada: 8..120 e sem contradizer a idade já descrita (nunca "envelhecer" um menor).
  function checkAge(adv, age) {
    const n = Math.round(+age);
    if (!(n >= 8 && n <= 120)) return { ok: false, error: 'Informe uma idade entre 8 e 120 anos.' };
    const known = inferAge(adv);
    if (known != null && known !== n) {
      return { ok: false, error: known < 18 && n >= 18
        ? `A história já estabelece o personagem com ${known} anos. Não é possível mudar a idade de um menor para liberar conteúdo adulto.`
        : `A descrição do personagem diz ${known} anos. Use essa idade ou corrija a descrição.` };
    }
    return { ok: true, age: n };
  }

  // Tom visual da cena a partir do texto livre de hora e clima.
  function sceneTone(state = {}) {
    const t = norm(state.time), w = norm(state.weather);
    const time = /madrugada|alvorada|amanhecer|aurora/.test(t) ? 'madrugada' : /noite|anoitecer|meia-noite|lua/.test(t) ? 'noite'
      : /tarde|entardecer|crepusculo|poente/.test(t) ? 'tarde' : /manha|dia|meio-dia|sol/.test(t) ? 'dia' : '';
    const weather = /tempest|trovao|raio/.test(w) ? 'tempestade' : /chuv|garoa|temporal/.test(w) ? 'chuva' : /neblin|nevoa|bruma/.test(w) ? 'neblina'
      : /neve|nevasca|gelo/.test(w) ? 'neve' : /vento|ventan/.test(w) ? 'vento' : '';
    return { time, weather };
  }

  // form = { title, genre, premise, narratorStyle, mature, charName, charDesc, charAge, attrs, prefs, init: { hp, inventory } }
  // Menor de 18 nunca nasce com conteúdo adulto.
  function newAdventure(form, id, now = Date.now()) {
    const attributes = Object.fromEntries(D.ATTRS.map((k) => [k, Math.max(-2, Math.min(5, +(form.attrs || {})[k] || 0))]));
    const character = { name: form.charName.trim(), description: (form.charDesc || '').trim(), attributes };
    const age = form.charAge ? Math.round(+form.charAge) : 0;
    if (age) character.age = age;
    const adv = {
      id, title: form.title.trim(), genre: (form.genre || '').trim(), premise: form.premise.trim(),
      narratorStyle: (form.narratorStyle || '').trim(), mature: !!form.mature && !(age && age < 18), character,
      summary: '', summarizedUpTo: 0, createdAt: now, updatedAt: now,
    };
    if (form.prefs) adv.prefs = form.prefs;
    if (form.init) {
      const hp = Math.round(+form.init.hp) || 0;
      adv.state = { ...defaultState(), hp: hp || null, hpMax: hp || null, inventory: (form.init.inventory || []).slice(0, LIMITS.inventory).map((i) => ({ name: str(i.name, 60), qty: Math.max(1, Math.round(+i.qty || 1)), note: '' })).filter((i) => i.name) };
    }
    return adv;
  }

  /* ---------- Elenco ---------- */
  const GENDERS = ['f', 'm', 'n'];
  // Funde os campos informados no cartão do personagem (cria se não existir).
  // manual = true: edição do jogador; os campos mudados ficam travados e o diretor não os sobrescreve.
  function castUpsert(cast, entry, i = 0, manual = false) {
    const name = str(entry.name, 60);
    const id = entry.id || castKey(name);
    if (!id) return cast;
    const cur = cast[id] || { id, name: name || id, gender: 'n', relation: { afeto: 0, confianca: 0 }, status: 'presente', firstSeen: i, lastSeen: i };
    const next = { ...cur, relation: { ...cur.relation } };
    const locked = new Set(cur.locked || []);
    const set = (k, v) => { if (manual) { if (next[k] !== v) locked.add(k); next[k] = v; } else if (!locked.has(k)) next[k] = v; };
    if (name) set('name', name);
    if (GENDERS.includes(entry.gender)) set('gender', entry.gender);
    for (const k of ['ageBand', 'look', 'personality', 'speech', 'want', 'fear', 'secret']) { const v = str(entry[k]); if (v) set(k, v); }
    if (locked.size) next.locked = [...locked];
    if (entry.relation_delta) {
      for (const k of ['afeto', 'confianca']) if (entry.relation_delta[k] != null) next.relation[k] = clamp(next.relation[k] + num(entry.relation_delta[k]), -100, 100);
    }
    if (entry.relation) for (const k of ['afeto', 'confianca']) if (entry.relation[k] != null) next.relation[k] = clamp(num(entry.relation[k]), -100, 100);
    if (STATUSES.includes(entry.status)) next.status = entry.status;
    if (entry.voice && typeof entry.voice === 'object') next.voice = { ...(cur.voice || {}), ...entry.voice };
    next.lastSeen = Math.max(next.lastSeen ?? 0, i);
    return { ...cast, [id]: next };
  }

  // Os NPCs que vão para o prompt: presentes, citados nas últimas mensagens e os de relação mais forte.
  function relevantCast(adv, recentMsgs = [], max = 8) {
    const list = Object.values(adv.cast || {}).filter((c) => c.status !== 'morto' || mentioned(c, recentMsgs));
    const text = norm(recentMsgs.slice(-6).map((m) => m.text).join(' '));
    const score = (c) => (c.status === 'presente' ? 100 : 0) + (text.includes(norm(c.name)) ? 80 : 0)
      + Math.abs(c.relation?.afeto || 0) / 4 + Math.abs(c.relation?.confianca || 0) / 4 + (c.lastSeen || 0) / 1000;
    return list.sort((a, b) => score(b) - score(a)).slice(0, max);
  }
  function mentioned(c, msgs) { return norm(msgs.slice(-6).map((m) => m.text).join(' ')).includes(norm(c.name)); }

  const findInCast = (cast, name) => {
    const k = castKey(name);
    return cast[k] || Object.values(cast).find((c) => castKey(c.name) === k || castKey(c.name).split('-')[0] === k) || null;
  };

  /* ---------- Patch do diretor de cena ---------- */
  function applyDirector(adv, patch, i = 0) {
    if (!patch || typeof patch !== 'object') return { cast: adv.cast, state: adv.state, facts: adv.facts, castArchive: adv.castArchive };
    let cast = { ...adv.cast }, castArchive = { ...adv.castArchive };
    for (const e of Array.isArray(patch.cast) ? patch.cast : []) {
      if (!e || typeof e !== 'object') continue;
      const existing = e.id && cast[e.id] ? cast[e.id] : findInCast(cast, e.name || e.id);
      cast = castUpsert(cast, existing ? { ...e, id: existing.id } : e, i);
    }
    // teto do elenco: os ausentes mais antigos vão para o arquivo
    const ids = Object.keys(cast);
    if (ids.length > LIMITS.cast) {
      const order = ids.sort((x, y) => (cast[x].status === 'presente') - (cast[y].status === 'presente') || (cast[x].lastSeen || 0) - (cast[y].lastSeen || 0));
      for (const id of order.slice(0, ids.length - LIMITS.cast)) { castArchive[id] = cast[id]; delete cast[id]; }
    }

    const s = { ...adv.state, conditions: [...adv.state.conditions], inventory: adv.state.inventory.map((x) => ({ ...x })), quests: adv.state.quests.map((x) => ({ ...x })) };
    const ps = patch.state && typeof patch.state === 'object' ? patch.state : {};
    for (const k of ['location', 'time', 'weather', 'mood']) { const v = str(ps[k], 120); if (v) s[k] = v; }
    if (AMBIENCES.includes(ps.ambience)) s.ambience = ps.ambience;
    if (ps.hpMax != null && num(ps.hpMax) > 0) s.hpMax = Math.round(num(ps.hpMax));
    if (ps.hp != null) s.hp = Math.round(num(ps.hp));
    if (ps.hp_delta != null && s.hp != null) s.hp += Math.round(num(ps.hp_delta));
    if (s.hp != null) s.hp = clamp(s.hp, 0, s.hpMax != null ? s.hpMax : Math.max(s.hp, 0));
    if (ps.coins_delta != null) s.coins = Math.max(0, Math.round(num(s.coins) + num(ps.coins_delta)));
    for (const c of ps.conditions_add || []) { const v = str(c, 40); if (v) s.conditions.push(v); }
    s.conditions = s.conditions.filter((c, i, arr) => arr.findIndex((x) => norm(x) === norm(c)) === i).filter((c) => !(ps.conditions_remove || []).some((r) => norm(r) === norm(c))).slice(-LIMITS.conditions);
    for (const it of ps.inventory_add || []) {
      const item = typeof it === 'string' ? { name: it } : it; const name = str(item && item.name, 60); if (!name) continue;
      const have = s.inventory.find((x) => norm(x.name) === norm(name));
      if (have) have.qty = Math.max(1, num(have.qty, 1) + Math.max(1, Math.round(num(item.qty, 1))));
      else s.inventory.push({ name, qty: Math.max(1, Math.round(num(item.qty, 1))), note: str(item.note, 120) });
    }
    for (const it of ps.inventory_remove || []) {
      const name = typeof it === 'string' ? it : it && it.name;
      s.inventory = s.inventory.filter((x) => norm(x.name) !== norm(name));
    }
    s.inventory = s.inventory.slice(-LIMITS.inventory);
    for (const q of ps.quests_upsert || []) {
      const title = str(q && q.title, 80); if (!title) continue;
      const have = s.quests.find((x) => norm(x.title) === norm(title));
      const status = QUEST_STATUS.includes(q.status) ? q.status : (have ? have.status : 'ativa');
      if (have) Object.assign(have, { status, note: str(q.note, 200) || have.note });
      else s.quests.push({ title, status, note: str(q.note, 200) });
    }
    s.quests = s.quests.slice(-LIMITS.quests);

    let facts = adv.facts.map((f) => ({ ...f }));
    for (const f of patch.facts_add || []) {
      const text = str(typeof f === 'string' ? f : f && f.text, 200);
      if (text && !facts.some((x) => norm(x.text) === norm(text))) facts.push({ text, i });
    }
    if (facts.length > LIMITS.facts) {   // fatos fixados nunca saem
      const pinned = facts.filter((f) => f.pinned);
      const rest = facts.filter((f) => !f.pinned).slice(-(LIMITS.facts - pinned.length));
      facts = [...pinned, ...rest].sort((a, b) => (a.i || 0) - (b.i || 0));
    }
    return { cast, state: s, facts, castArchive };
  }

  MI.state = { LIMITS, AMBIENCES, withDefaults, newAdventure, inferAge, effectiveAge, isAdultContent, checkAge, sceneTone, castKey, castUpsert, relevantCast, findInCast, applyDirector };
  if (typeof module !== 'undefined') module.exports = MI.state;
})(typeof window !== 'undefined' ? window : globalThis);
