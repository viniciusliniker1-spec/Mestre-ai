// Interface do Mestre IA. Fala só com MI.platform (artefato ou PWA) e com o núcleo MI.*.
(function () {
  const { dice: D, tags: T, speech: SP, prompt: PR, turn: TU, state: ST, backup: BK } = MI;
  const P = MI.platform;
  const ATTRS = D.ATTRS, fmt = D.fmt;
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  const S = { adventures: [], cur: null, msgs: [], busy: false, mode: 'act', ctl: null, narrate: true, info: null };
  // Preferências por aparelho (voz, velocidade); nunca guardam aventuras
  const pref = (k, d) => { try { const v = localStorage.getItem('mestre-ia:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
  const setPref = (k, v) => { try { localStorage.setItem('mestre-ia:' + k, JSON.stringify(v)); } catch {} };
  const hasTTS = () => !!P.tts;

  /* ---------- Resumo automático ---------- */
  async function maybeSummarize(a, msgs) {
    if (!P.canPlay || !PR.shouldSummarize(a, msgs)) return;
    const req = PR.buildSummaryRequest(a, msgs);
    try {
      const text = (await P.llm.complete(req, { tier: 'quick' })).trim();
      if (text) { a.summary = text; a.summarizedUpTo = req.upTo; await P.store.patch(a.id, { summary: a.summary, summarizedUpTo: req.upTo }); }
    } catch (e) { /* o resumo é opcional: tenta de novo na próxima jogada */ }
  }

  /* ---------- Lista e abertura ---------- */
  async function refreshList() {
    let failed = false;
    try { S.adventures = (await P.store.list()).map(ST.withDefaults); } catch { S.adventures = []; failed = true; }
    const list = $('#list'); list.replaceChildren();
    if (failed) list.append(el('div', 'hint', 'Não consegui carregar as aventuras salvas. Recarregue a página.'));
    else if (!S.adventures.length) list.append(el('div', 'hint', S.info.emptyHint));
    for (const a of S.adventures) {
      const b = el('button', 'item' + (S.cur && S.cur.id === a.id ? ' active' : ''));
      b.append(el('b', '', a.title + (a.mature ? ' 🔞' : '')), el('small', '', `${a.character?.name || ''} · ${new Date(a.updatedAt).toLocaleDateString('pt-BR')}`));
      b.onclick = () => { openAdv(a.id); $('#side').classList.remove('open'); };
      list.append(b);
    }
  }
  function showEmpty() {
    const m = $('#main'); m.replaceChildren();
    const top = el('div', 'top menu-only');
    const mb = el('button', 'btn ghost menu', '☰ Minhas aventuras'); mb.onclick = () => $('#side').classList.toggle('open');
    top.append(mb);
    const e = el('div', 'empty'), w = el('div');
    w.append(el('h2', '', 'Sua mesa está pronta'),
      el('p', '', 'Crie uma aventura e diga ou faça o que quiser. Fale, aja, pergunte ao mestre ou role os dados.'));
    const b = el('button', 'btn', '+ Nova aventura'); b.onclick = () => $('#dlg').showModal();
    w.append(b); e.append(w); m.append(top, e);
  }
  async function openAdv(id) {
    const found = S.adventures.find((a) => a.id === id); if (!found) return;
    S.cur = { ...found };
    S.msgs = await P.store.messages(id);
    renderGame(); refreshList();
    if (!S.msgs.length) turn({ autoStart: true, mode: 'act' });
  }

  /* ---------- Tela de jogo ---------- */
  function renderGame() {
    const a = S.cur;
    $('#main').innerHTML = `
    <div class="top"><button class="btn ghost menu" id="menuBtn" aria-label="Aventuras">☰</button>
      <h2></h2><span class="tag" id="t-char"></span><span class="tag" id="t-mat"></span>
      <span class="voice" id="voiceBox" hidden>
        <button class="btn ghost" id="narrBtn" title="Ler as respostas do mestre em voz alta"></button>
        <select id="voiceSel" aria-label="Voz"></select>
        <select id="rateSel" aria-label="Velocidade"><option value="0.85">Lenta</option><option value="1">Normal</option><option value="1.2">Rápida</option></select>
      </span>
      <button class="btn ghost" id="undoBtn">↩ Desfazer</button>
      <button class="btn ghost" id="stopBtn" hidden>■ Parar</button>
      <button class="btn ghost danger" id="delBtn">Apagar</button></div>
    <div class="log" id="log"><div class="col" id="colx"></div></div>
    <div class="composer"><div class="col">
      <div class="tabs" id="tabs">
        <button class="tab" data-m="say">💬 Falar</button><button class="tab" data-m="act">⚔ Agir</button>
        <button class="tab" data-m="ask">❓ Perguntar ao mestre</button><button class="tab" data-m="roll">🎲 Dados</button></div>
      <div class="opts" id="opts"></div>
      <div class="row"><textarea id="inp" rows="1" aria-label="Sua jogada"></textarea><button class="btn mic" id="mic" hidden>🎤</button><button class="btn" id="send">Enviar</button></div>
      <label class="checkline" id="autoLine" hidden><input type="checkbox" id="autoSend"> Enviar sozinho quando eu terminar de falar</label>
      <div class="hint" id="vnote" style="padding:6px 0 0"></div>
    </div></div>`;
    $('.top h2').textContent = a.title;
    $('#t-char').textContent = a.character.name;
    $('#t-mat').textContent = a.mature ? '🔞 adulto' : 'livre para todos';
    $('#t-mat').hidden = !a.mature;
    S.msgs.forEach(addMsg);
    $('#tabs').onclick = (e) => { const t = e.target.closest('.tab'); if (t) setMode(t.dataset.m); };
    $('#send').onclick = send;
    $('#inp').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    $('#inp').addEventListener('input', autoGrow);
    $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
    $('#stopBtn').onclick = () => S.ctl && S.ctl.abort();
    $('#undoBtn').onclick = undo;
    armDelete($('#delBtn'));
    setupVoice();
    setMode(S.mode); setBusy(S.busy); scroll(true);
  }
  // Confirmação dentro da página (confirm() não funciona no artefato)
  function armDelete(btn) {
    let t;
    btn.onclick = async () => {
      if (btn.dataset.armed) {
        clearTimeout(t); await P.store.remove(S.cur.id); S.cur = null; S.msgs = []; await refreshList(); showEmpty(); return;
      }
      btn.dataset.armed = '1'; btn.textContent = 'Confirmar?';
      t = setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'Apagar'; }, 3000);
    };
  }
  function autoGrow() { const t = $('#inp'); if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; }
  function attrOptions(blank) {
    return `<option value="">${blank}</option>` + ATTRS.map((a) => `<option value="${a}">${a} (${fmt(S.cur.character.attributes?.[a] ?? 0)})</option>`).join('');
  }
  function setMode(m) {
    S.mode = m;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.m === m));
    $('#inp').placeholder = { say: 'O que seu personagem diz em voz alta?', act: 'O que seu personagem faz?', ask: 'Pergunte ao mestre (não avança a história)…', roll: 'Motivo da rolagem (opcional)' }[m];
    $('#opts').innerHTML = m === 'act' ? `<label for="attr" style="margin:0">Testar com</label><select id="attr">${attrOptions('sem dado')}</select>`
      : m === 'roll' ? `<input type="number" id="cnt" value="1" min="1" max="10" aria-label="Quantidade"><select id="sides" aria-label="Dado">${D.SIDES.map((s) => `<option value="${s}"${s === 20 ? ' selected' : ''}>d${s}</option>`).join('')}</select>
         <span>+</span><input type="number" id="mod" value="0" aria-label="Modificador"><select id="attr" aria-label="Atributo">${attrOptions('sem atributo')}</select>` : '';
    $('#inp').focus();
  }
  function setBusy(b) {
    S.busy = b;
    const s = $('#send'); if (s) s.disabled = b || !P.canPlay;
    const st = $('#stopBtn'); if (st) st.hidden = !b;
    const u = $('#undoBtn'); if (u) u.disabled = b;
    const mc = $('#mic'); if (mc) mc.disabled = b;
  }

  function addMsg(m) {
    if (m.hidden) return null;
    const d = el('div', 'msg');
    if (m.type === 'narrator') { d.className += ' narr'; renderNarr(d, m.text); }
    else if (m.type === 'master') { d.className += ' master'; d.append(el('span', 'k', 'Mestre'), document.createTextNode(T.plain(m.text))); if (hasTTS()) d.append(listenBtn(m.text)); }
    else if (m.type === 'dice') { d.className += ' dicewrap'; d.append(el('span', 'dice', m.display || m.text)); }
    else {
      const k = { say: '💬 Falar', act: '⚔ Agir', ask: '❓ Perguntar' }[m.mode] || '';
      d.className += ' me ' + m.mode; d.append(el('span', 'k', k), document.createTextNode(m.display || m.text));
    }
    $('#colx').append(d); return d;
  }
  // Texto do narrador; o botão de rolagem só aparece na última mensagem (withButton)
  function renderNarr(node, text, withButton) {
    const roll = T.parseRoll(text, ATTRS);
    node.textContent = T.plain(text);
    if (roll && withButton) {
      const { sides, attribute, reason } = roll;
      const b = el('button', 'rollreq', `🎲 Rolar d${sides}${attribute ? ' · ' + attribute : ''}${reason ? ' — ' + reason : ''}`);
      b.onclick = () => { if (!S.busy) { b.remove(); turn({ mode: 'roll', sides, attribute, reason }); } };
      const w = el('div'); w.append(b); node.append(w);
    }
    if (hasTTS()) node.append(listenBtn(text));
  }
  function scroll(force) { const l = $('#log'); if (l && (force || l.scrollHeight - l.scrollTop - l.clientHeight < 220)) l.scrollTop = l.scrollHeight; }

  function send() {
    const inp = $('#inp'), text = inp.value.trim();
    if (S.busy || !P.canPlay) return;
    if (S.mode !== 'roll' && !text) return;
    const o = { mode: S.mode, text };
    if (S.mode === 'act') o.attribute = $('#attr').value;
    if (S.mode === 'roll') { o.sides = +$('#sides').value; o.count = +$('#cnt').value; o.modifier = +$('#mod').value || 0; o.attribute = $('#attr').value; o.reason = text; }
    turn(o, text);
  }

  /* ---------- Um turno de jogo ---------- */
  async function turn(o, rawText) {
    if (S.busy || !P.canPlay) return;
    const a = S.cur, base = S.msgs.length, added = [], nodes = [];
    setBusy(true);
    document.querySelectorAll('.rollreq').forEach((b) => b.remove());
    stopVoice();
    const inp = $('#inp'); if (rawText != null) { inp.value = ''; autoGrow(); }
    const push = (m) => { m.i = S.msgs.length; m.t = Date.now(); S.msgs.push(m); added.push(m); const n = addMsg(m); if (n) nodes.push(n); scroll(true); };
    TU.entriesFor(a, o).forEach(push);

    const isAsk = o.mode === 'ask';
    const live = el('div', 'msg live ' + (isAsk ? 'master' : 'narr'));
    live.append(el('span', 'think', 'O mestre pensa…'));
    $('#colx').append(live); scroll(true);
    S.ctl = new AbortController();
    try {
      const req = PR.buildTurnRequest(a, S.msgs, { voiceTags: !!P.caps.voiceTags });
      const r = await P.llm.stream(req, {
        signal: S.ctl.signal, tier: 'default',
        onText: ({ text }) => {
          live.replaceChildren();
          if (isAsk) live.append(el('span', 'k', 'Mestre'));
          live.append(document.createTextNode(T.liveClean(text)));
          scroll();
        },
      });
      live.remove();
      const reply = { type: isAsk ? 'master' : 'narrator', text: r.text.trim(), t: Date.now(), i: S.msgs.length };
      S.msgs.push(reply); added.push(reply);
      const n = addMsg(reply); if (n && reply.type === 'narrator') renderNarr(n, reply.text, true);
      if (r.truncated) $('#colx').append(el('div', 'hint', 'A resposta foi cortada pelo limite de tamanho. Continue agindo ou peça para o mestre seguir.'));
      scroll(true);
      if (S.narrate) speakText(reply.text);
      if (P.store.addMany) await P.store.addMany(a.id, added); else for (const m of added) await P.store.add(a.id, m);
      a.updatedAt = Date.now();
      await P.store.patch(a.id, { updatedAt: a.updatedAt });
      maybeSummarize(a, S.msgs).then(refreshList);
    } catch (e) {
      live.remove();
      nodes.forEach((n) => n.remove()); S.msgs.length = base;
      if (rawText != null && e.code !== 'cancelled') { inp.value = rawText; autoGrow(); }
      if (e.code !== 'cancelled') { $('#colx').append(el('div', 'msg err', TU.errorCopy(e.code))); scroll(true); }
    }
    S.ctl = null; setBusy(false); const i2 = $('#inp'); i2 && i2.focus();
  }

  async function undo() {
    if (S.busy || !S.msgs.length) return;
    const keep = TU.undoKeep(S.msgs, S.cur.summarizedUpTo);
    await P.store.trim(S.cur.id, keep);
    S.msgs = S.msgs.slice(0, keep);
    renderGame();
    if (!S.msgs.length) turn({ autoStart: true, mode: 'act' });
  }

  /* ---------- Nova aventura ---------- */
  $('#attrs').innerHTML = ATTRS.map((a) => `<label>${a}<input type="number" name="attr_${a}" value="0" min="-2" max="5"></label>`).join('');
  $('#newBtn').onclick = () => { $('#dlg').showModal(); $('#side').classList.remove('open'); };
  $('#cancel').onclick = () => $('#dlg').close();
  $('#form').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'ok') return;
    const f = new FormData($('#form'));
    const a = ST.newAdventure({
      title: f.get('title'), genre: f.get('genre'), premise: f.get('premise'), narratorStyle: f.get('narratorStyle'),
      mature: f.get('mature') === 'on', charName: f.get('charName'), charDesc: f.get('charDesc'),
      attrs: Object.fromEntries(ATTRS.map((k) => [k, f.get('attr_' + k)])),
    }, crypto.randomUUID());
    await P.store.create(a);
    $('#form').reset();
    await refreshList(); await openAdv(a.id);
  });

  /* ---------- Voz: narração e ditado ---------- */
  const voiceName = () => pref('voice', P.tts && P.tts.voices[0] ? P.tts.voices[0].id : undefined);
  async function speakText(text) {
    if (!hasTTS()) return;
    const segs = SP.segments(text, { maxChars: P.tts.maxChars, merge: P.tts.merge });
    if (!segs.length) return;
    try { await P.tts.speak(segs, { voice: voiceName(), rate: pref('rate', 1) }); }
    catch (e) {
      if (e && e.code === 'not_granted') { P.tts = null; const v = $('#voiceBox'); if (v) v.hidden = true; }
      else if (e && e.code === 'busy') vnote('Pare o ditado para ouvir a narração.');
      else if (e && e.message) vnote(e.message);
    }
  }
  function stopVoice() { if (hasTTS()) P.tts.stop(); }
  function listenBtn(text) {
    const b = el('button', 'listen', '🔊 Ouvir'); b.onclick = () => { if (P.tts.unlock) P.tts.unlock(); speakText(text); };
    const w = el('div'); w.append(b); return w;
  }
  const vnote = (t) => { const n = $('#vnote'); if (n) n.textContent = t || ''; };

  let dictBase = '', dictOn = false;
  function paintMic() {
    const m = $('#mic'); if (!m) return;
    m.classList.toggle('rec', dictOn); m.textContent = dictOn ? '■' : '🎤';
    m.title = dictOn ? 'Parar de ouvrir' : 'Ditar por voz'; m.setAttribute('aria-label', m.title);
  }
  function toggleMic() {
    if (!P.stt) return;
    if (P.tts && P.tts.unlock) P.tts.unlock();
    if (dictOn) {
      P.stt.stop().then(() => { if (pref('autoSend', false) && $('#inp').value.trim() && !S.busy) send(); }).catch(() => {});
      return;
    }
    if (S.busy) return;
    stopVoice();
    dictBase = $('#inp').value; vnote('');
    P.stt.start().catch((e) => {
      dictOn = false; paintMic();
      const c = e && e.code;
      if (c === 'not_granted') vnote('Microfone não autorizado. Libere nas permissões.');
      else if (c === 'unavailable') vnote('Ditado indisponível neste navegador ou conta.');
      else if (c === 'rate_limited') vnote('Muitos ditados seguidos. Espere um instante.');
      else if (c === 'upstream_error') vnote('Não consegui ouvir. Tente de novo.');
    });
  }
  function setupVoice() {
    if (hasTTS()) {
      $('#voiceBox').hidden = false;
      const nb = $('#narrBtn'), vs = $('#voiceSel'), rs = $('#rateSel');
      const voices = P.tts.voices;
      vs.hidden = !voices.length; rs.hidden = !P.tts.rate;
      for (const v of voices) { const o = el('option', '', v.label); o.value = v.id; vs.append(o); }
      if (voices.length) vs.value = voiceName();
      rs.value = String(pref('rate', 1));
      const paint = () => { nb.textContent = S.narrate ? '🔊 Narração ligada' : '🔇 Narração desligada'; };
      paint();
      nb.onclick = () => { if (P.tts.unlock) P.tts.unlock(); S.narrate = !S.narrate; setPref('narrate', S.narrate); if (!S.narrate) stopVoice(); paint(); };
      vs.onchange = () => setPref('voice', vs.value);
      rs.onchange = () => { setPref('rate', +rs.value); if (P.tts.setRate) P.tts.setRate(+rs.value); };
    }
    if (P.stt) {
      $('#mic').hidden = false; $('#autoLine').hidden = false;
      $('#autoSend').checked = pref('autoSend', false);
      $('#autoSend').onchange = (e) => setPref('autoSend', e.target.checked);
      $('#mic').onclick = toggleMic; paintMic();
    }
    if (!hasTTS() && !P.stt) vnote(P.voiceNote());
    else if (!P.stt) vnote('Ditado indisponível neste navegador. A narração está disponível.');
    else if (!hasTTS()) vnote('Narração indisponível neste navegador. O ditado está disponível.');
  }
  function initVoice() {
    S.narrate = pref('narrate', true);
    if (hasTTS() && P.tts.setRate) P.tts.setRate(pref('rate', 1));
    if (!P.stt) return;
    P.stt.onPartial(({ text }) => {
      const i = $('#inp'); if (!i || !dictOn) return;
      i.value = dictBase + (text ? (dictBase && !/\s$/.test(dictBase) ? ' ' : '') + text : ''); autoGrow();
    });
    P.stt.onFinal(({ text }) => {
      const i = $('#inp'); if (!i) return;
      dictBase = (dictBase + text).replace(/^\s+/, ''); i.value = dictBase; autoGrow();
    });
    P.stt.onState(({ state, reason }) => {
      dictOn = state !== 'idle'; paintMic();
      if (state === 'idle' && reason === 'not_granted') vnote('Microfone não autorizado. Libere nas permissões.');
      if (state === 'idle' && reason === 'upstream_error') vnote('O microfone falhou. Tente de novo.');
    });
  }

  /* ---------- Backup ---------- */
  const note = (t) => { $('#bk-note').textContent = t; };
  async function exportAll() {
    note('Preparando backup…');
    try {
      const items = [];
      for (const adv of await P.store.list()) items.push({ adv, messages: await P.store.messages(adv.id) });
      if (!items.length) { note('Não há aventuras para exportar.'); return; }
      const data = BK.serialize(BK.toDocument(items));
      if (!P.files) { $('#bk-text').value = data; $('#bk').showModal(); note(''); return; }
      await P.files.save(BK.filename(), data);
      note(`Backup salvo (${items.length} aventura${items.length > 1 ? 's' : ''}).`);
    } catch (e) { note(e && e.code === 'declined' ? 'Backup cancelado.' : 'Não consegui gerar o backup. Tente de novo.'); }
  }
  async function importFile(file) {
    try {
      const items = BK.parse(await file.text());
      for (const { adv, messages } of items) {
        note(`Importando ${adv.title}…`);
        await P.store.create(adv);
        if (P.store.addMany) await P.store.addMany(adv.id, messages); else for (const m of messages) await P.store.add(adv.id, m);
      }
      note(`${items.length} aventura${items.length === 1 ? '' : 's'} importada${items.length === 1 ? '' : 's'}.`);
      await refreshList();
    } catch (e) { note('Esse arquivo não é um backup válido do Mestre IA.'); }
  }
  $('#expBtn').onclick = exportAll;
  $('#impBtn').onclick = () => $('#impFile').click();
  $('#impFile').onchange = (e) => { const f = e.target.files[0]; if (f) importFile(f); e.target.value = ''; };
  $('#bk-close').onclick = () => $('#bk').close();
  $('#bk-copy').onclick = async () => {
    const t = $('#bk-text'); t.select();
    try { await navigator.clipboard.writeText(t.value); $('#bk-copy').textContent = 'Copiado'; } catch { $('#bk-copy').textContent = 'Selecionado: copie manualmente'; }
  };
  $('#main').addEventListener('click', (e) => { if (!e.target.closest('.menu')) $('#side').classList.remove('open'); });

  /* ---------- Início ---------- */
  (async function init() {
    S.info = { emptyHint: 'Nenhuma aventura ainda. Crie a primeira.' };
    showEmpty();
    try { S.info = await P.init(); } catch (e) { S.info = { status: '⚠ Não consegui conectar ao servidor.', warn: true, emptyHint: '' }; }
    initVoice();
    const st = $('#status'); st.textContent = S.info.status; st.className = 'status' + (S.info.warn ? ' warn' : '');
    await refreshList();
    if (S.adventures.length && matchMedia('(max-width:760px)').matches) $('#side').classList.add('open');
  })();
})();
