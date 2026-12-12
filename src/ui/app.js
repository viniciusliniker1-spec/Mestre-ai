// Interface do Mestre IA. Fala só com MI.platform (artefato ou PWA) e com o núcleo MI.*.
(function () {
  const A = MI.audio;
  const { dice: D, tags: T, speech: SP, prompt: PR, turn: TU, state: ST, backup: BK, images: IM } = MI;
  const P = MI.platform;
  const ATTRS = D.ATTRS, fmt = D.fmt;
  const SHOW = 60;   // mensagens desenhadas de uma vez
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const S = { cine: false, adventures: [], cur: null, msgs: [], shown: 0, busy: false, mode: 'act', ctl: null, narrate: true, info: null, tab: 'hero', showRecap: false };
  // Preferências por aparelho (voz, velocidade); nunca guardam aventuras
  const pref = (k, d) => { try { const v = localStorage.getItem('mestre-ia:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
  const setPref = (k, v) => { try { localStorage.setItem('mestre-ia:' + k, JSON.stringify(v)); } catch {} };
  const hasTTS = () => !!P.tts;
  const colorFor = (name) => { let h = 0; for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360; return `hsl(${h} 62% 68%)`; };
  let toastT;
  function toast(t) { const n = $('#toast'); if (!n) return; n.textContent = t; n.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { n.hidden = true; }, 2600); }
  const save = (patch) => P.store.patch(S.cur.id, patch);
  const gone = new Set();   // aventuras apagadas: tarefas em segundo plano não gravam mais nelas
  const alive = (a) => !gone.has(a.id);

  /* ---------- Memória: resumo reescrito + "Anteriormente" ---------- */
  async function maybeSummarize(a, msgs) {
    if (!P.canPlay || !PR.shouldSummarize(a, msgs)) return;
    const req = PR.buildSummaryRequest(a, msgs);
    try {
      const r = PR.parseSummary(await P.llm.json(req, { tier: 'quick' }));
      if (!r) return;
      a.summary = r.summary; a.summarizedUpTo = req.upTo;
      const patch = { summary: a.summary, summarizedUpTo: req.upTo };
      if (r.recap) { a.recap = r.recap; a.recapAt = msgs.length; patch.recap = a.recap; patch.recapAt = a.recapAt; }
      if (!alive(a)) return;
      await P.store.patch(a.id, patch);
    } catch (e) { /* o resumo é opcional: tenta de novo na próxima jogada */ }
  }

  /* ---------- Diretor de cena: atualiza elenco, ficha e fatos depois de cada resposta ---------- */
  async function runDirector(a, msgs) {
    if (!P.canPlay || a.prefs.autoSheet === false) return null;
    try {
      const patch = await P.llm.json(PR.buildDirectorRequest(a, msgs), { tier: 'quick' });
      const r = ST.applyDirector(a, PR.extractJson(JSON.stringify(patch)) || patch, msgs.length - 1);
      Object.assign(a, r);
      if (S.cur && S.cur.id === a.id) { Object.assign(S.cur, r); renderPanel(); renderScene(); }
      if (!alive(a)) return null;
      await P.store.patch(a.id, { cast: r.cast, castArchive: r.castArchive, state: r.state, facts: r.facts });
      return IM.cueFrom(PR.extractJson(JSON.stringify(patch)) || patch);
    } catch (e) { /* o jogo segue sem atualizar a ficha */ }
    return null;
  }

  /* ---------- Prompt de imagem (copiar e colar no Gemini) ---------- */
  async function openImagePrompt() {
    if (!S.cur || S.busy) return;
    const a = S.cur, msgs = S.msgs;
    if (!P.canPlay) { toast && toast('Conecte uma IA para gerar o prompt.'); return; }
    if (!msgs.some((m) => m.type === 'narrator')) { toast && toast('Jogue uma cena antes de pedir o prompt.'); return; }
    const old = $('#ipBox'); if (old) old.remove();
    const box = el('div', 'ipbox'); box.id = 'ipBox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Prompt de imagem');
    const card = el('div', 'ipcard'), head = el('h3', '', '📋 Prompt de imagem'), st = el('p', 'note', 'Descrevendo a cena com todos os detalhes dos personagens…');
    const ta = el('textarea'); ta.readOnly = true; ta.rows = 14; ta.hidden = true;
    const row = el('div', 'iprow'), cp = el('button', 'btn', 'Copiar'), again = el('button', 'btn ghost', 'Gerar de novo'), x = el('button', 'btn ghost', 'Fechar');
    cp.disabled = again.disabled = true; row.append(cp, again, x); card.append(head, st, ta, row); box.append(card); document.body.append(box);
    x.onclick = () => box.remove();
    const run = async () => {
      cp.disabled = again.disabled = true; ta.hidden = true; st.textContent = 'Descrevendo a cena com todos os detalhes dos personagens…';
      try {
        const raw = await P.llm.json(IM.buildPromptRequest(a, msgs), { tier: 'default' });
        const r = IM.parsePromptReply(raw);
        if (!r) throw new Error('A IA não devolveu um prompt. Tente de novo.');
        const looks = IM.mergeLooks(a.looks, r.looks), patch = { looks };
        if (!a.imgStyle && r.style) patch.imgStyle = r.style;
        Object.assign(a, patch); if (S.cur && S.cur.id === a.id) Object.assign(S.cur, patch);
        if (alive(a)) await P.store.patch(a.id, patch);
        ta.value = r.prompt; ta.hidden = false;
        st.textContent = (r.title ? r.title + '. ' : '') + 'Copie e cole no Gemini. As fichas dos personagens ficam guardadas para manter o visual nas próximas cenas.';
      } catch (e) { st.textContent = 'Não consegui gerar o prompt. ' + (e && e.message ? String(e.message).slice(0, 300) : ''); }
      cp.disabled = again.disabled = false;
    };
    cp.onclick = async () => {
      if (ta.hidden) return;
      try { await navigator.clipboard.writeText(ta.value); cp.textContent = 'Copiado ✓'; }
      catch { ta.readOnly = false; ta.focus(); ta.select(); cp.textContent = 'Selecionado: copie com o menu'; }
      setTimeout(() => { cp.textContent = 'Copiar'; }, 2500);
    };
    again.onclick = run;
    run();
  }

  /* ---------- Imagens das cenas importantes (Gemini) ---------- */
  const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
  const imagesOn = () => !!(P.images && P.images.available());
  S.imgCount = 0;
  function attachImg(node, m) {
    if (!node || !m.img || !P.images || node.querySelector('.sceneimg')) return;
    const fig = el('figure', 'sceneimg'), im = el('img'); im.alt = m.imgCaption || 'Ilustração da cena'; im.loading = 'lazy';
    fig.append(im); if (m.imgCaption) fig.append(el('figcaption', '', m.imgCaption));
    const adv = S.cur && S.cur.id;
    P.images.url(adv, m.img).then((u) => { if (u) { im.src = u; node.append(fig); } }).catch(() => {});
  }
  // cue: { image, important }. manual ignora intervalo e teto. Devolve true se criou a imagem.
  async function illustrate(a, msgs, cue, manual) {
    if (!imagesOn() || (!manual && !pref('imgAuto', true))) return false;
    const target = [...msgs].reverse().find((m) => m.type === 'narrator');
    if (!target) return false;
    const d = IM.decide({ cue, msgs, manual, doneThisSession: S.imgCount, gap: pref('imgGap', IM.DEFAULTS.gap), cap: pref('imgCap', IM.DEFAULTS.cap) });
    if (!d.go) return false;
    const text = T.plain(target.text), first = IM.buildPrompt(a, cue, text, 0);
    if (first.skip) { if (manual) toast(first.skip === 'sensível' ? 'Esta cena é íntima. Não ilustro.' : 'Esta cena não tem personagens para ilustrar.'); return false; }
    const wait = el('div', 'imgwait', '🖼 Pintando a cena…'); const col = $('#colx'); if (col && S.cur && S.cur.id === a.id) { col.append(wait); scroll(); }
    try {
      // imagens anteriores dos mesmos personagens seguem como referência, para manter o visual
      const refs = [];
      for (const rid of IM.refsFor(msgs, first.names)) { try { const bl = await P.images.blob(a.id, rid); if (bl) refs.push({ mime: bl.type || 'image/png', data: await b64(bl) }); } catch {} }
      const { prompt } = IM.buildPrompt(a, cue, text, refs.length);
      const id = 'img' + Date.now().toString(36);
      await P.images.save(a.id, id, await P.images.generate(prompt, refs));
      S.imgCount++;
      if (!alive(a)) return false;
      target.img = id; target.imgCaption = (cue && cue.image) || ''; target.imgChars = first.names;
      await P.store.addMany(a.id, [target]);
      if (S.cur && S.cur.id === a.id) attachImg(document.querySelector(`#colx .msg[data-i="${target.i}"]`), target);
      return true;
    } catch (e) { if (manual) toast(e && e.message ? e.message : 'Não consegui gerar a imagem.'); return false; }
    finally { wait.remove(); }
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
      b.append(el('b', '', a.title + (ST.isAdultContent(a) ? ' 🔞' : '')), el('small', '', `${a.character?.name || ''} · ${new Date(a.updatedAt).toLocaleDateString('pt-BR')}`));
      b.onclick = () => { openAdv(a.id); $('#side').classList.remove('open'); };
      list.append(b);
    }
  }
  function showEmpty() {
    const m = $('#main'); m.replaceChildren(); document.body.classList.remove('panel-open');
    const top = el('div', 'top menu-only');
    const mb = el('button', 'btn ghost menu', '☰ Minhas aventuras'); mb.onclick = () => $('#side').classList.toggle('open');
    top.append(mb);
    const e = el('div', 'empty'), w = el('div');
    w.append(el('h2', '', 'Sua mesa está pronta'),
      el('p', '', 'Crie uma aventura e diga ou faça o que quiser. Fale, aja, pergunte ao mestre ou role os dados.'));
    const b = el('button', 'btn', '+ Nova aventura'); b.onclick = openNew;
    w.append(b); e.append(w); m.append(top, e);
  }
  async function openAdv(id) {
    const found = S.adventures.find((a) => a.id === id); if (!found) return;
    S.cur = { ...found };
    S.msgs = await P.store.messages(id);
    S.shown = Math.max(0, S.msgs.length - SHOW);
    S.showRecap = S.msgs.length >= 10 && !!S.cur.recap;
    renderGame(); refreshList();
    if (!S.msgs.length) turn({ autoStart: true, mode: 'act' });
  }

  /* ---------- Tela de jogo ---------- */
  function renderGame() {
    const a = S.cur;
    document.body.classList.remove('panel-open');
    $('#main').innerHTML = `
    <div class="top"><button class="btn ghost menu" id="menuBtn" aria-label="Aventuras">☰</button>
      <h2></h2><span class="tag" id="t-char"></span><span class="tag" id="t-mat"></span>
      <span class="voice" id="voiceBox" hidden>
        <button class="btn ghost" id="narrBtn" title="Ler as respostas do mestre em voz alta"></button>
        <select id="rateSel" aria-label="Velocidade"><option value="0.85">Lenta</option><option value="1">Normal</option><option value="1.2">Rápida</option></select>
      </span>
      <span class="voice" id="soundBox" hidden><button class="btn ghost" id="soundBtn" aria-pressed="false" title="Som ambiente e efeitos dos dados">🎧 Som</button><input type="range" id="vol" min="0" max="100" aria-label="Volume do som" hidden></span>
 <button class="btn ghost" id="ipBtn" title="Gerar o prompt da cena para colar no Gemini">📋 Prompt de imagem</button>
 <button class="btn ghost" id="imgBtn" title="Ilustrar a última cena" hidden>🖼 Ilustrar</button>
      <button class="btn ghost" id="cineBtn" title="Modo cinema: tela cheia, um parágrafo por vez">🎬 Cinema</button>
      <button class="btn ghost" id="setBtn" title="Configurações da aventura" aria-label="Configurações da aventura">⚙</button>
      <button class="btn ghost" id="undoBtn">↩ Desfazer</button>
      <button class="btn ghost" id="stopBtn" hidden>■ Parar</button>
      <button class="btn ghost danger" id="delBtn">Apagar</button></div>
    <div class="game">
      <div class="stage" id="stage">
        <div class="scene" id="scene" hidden></div>
        <div class="agebar" id="agebar" hidden><span>Idade do personagem não informada.</span><button class="btn ghost" id="ageBtn">Informar</button></div>
        <div class="log" id="log"><div class="col" id="colx"></div></div>
        <div class="toast" id="toast" hidden></div>
        <div class="composer"><div class="col">
          <div class="tabs" id="tabs">
            <button class="tab" data-m="say">💬 Falar</button><button class="tab" data-m="act">⚔ Agir</button>
            <button class="tab" data-m="ask">❓ Perguntar ao mestre</button><button class="tab" data-m="roll">🎲 Dados</button>
            <button class="tab idea" id="inspBtn" title="Três ideias do que fazer">💡 Inspiração</button></div>
          <div class="chips" id="ideas"></div>
          <div class="opts" id="opts"></div>
          <div class="row"><textarea id="inp" rows="1" aria-label="Sua jogada"></textarea><button class="btn mic" id="mic" hidden>🎤</button><button class="btn" id="send">Enviar</button></div>
          <label class="checkline" id="autoLine" hidden><input type="checkbox" id="autoSend"> Enviar sozinho quando eu terminar de falar</label>
          <div class="hint" id="vnote" style="padding:6px 0 0"></div>
        </div></div>
      </div>
      <section class="panel" id="panel">
        <div class="ptabs" id="ptabs"><button class="ptab" data-t="hero">Herói</button><button class="ptab" data-t="cast">Elenco</button><button class="ptab" data-t="diary">Diário</button></div>
        <div class="pbody" id="pbody"></div>
      </section>
    </div>
    <nav class="bottomnav" id="bnav"><button data-n="table">Mesa</button><button data-n="hero">Ficha</button><button data-n="cast">Elenco</button><button data-n="diary">Diário</button></nav>`;
    $('.top h2').textContent = a.title;
    $('#t-char').textContent = a.character.name;
    paintAdultTag();
    renderLog(); renderScene(); renderPanel(); paintAgeBar();
    $('#tabs').onclick = (e) => { const t = e.target.closest('.tab[data-m]'); if (t) setMode(t.dataset.m); };
    $('#inspBtn').onclick = inspire;
    $('#send').onclick = send;
    $('#inp').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    $('#inp').addEventListener('input', autoGrow);
    $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
    $('#stopBtn').onclick = () => S.ctl && S.ctl.abort();
    $('#undoBtn').onclick = undo;
    $('#setBtn').onclick = () => openSettings();
    $('#cineBtn').onclick = openCine;
    const ib = $('#imgBtn'); ib.hidden = !imagesOn();
    ib.onclick = async () => {
      if (S.busy || ib.disabled) return; ib.disabled = true;
      try { await illustrate(S.cur, S.msgs, null, true); } finally { ib.disabled = false; }
    };
    $('#ipBtn').onclick = openImagePrompt;
    setupSound();
    $('#ageBtn').onclick = () => openSettings(true);
    $('#ptabs').onclick = (e) => { const t = e.target.closest('.ptab'); if (t) { S.tab = t.dataset.t; renderPanel(); } };
    $('#bnav').onclick = (e) => { const b = e.target.closest('button'); if (b) setNav(b.dataset.n); };
    armDelete($('#delBtn'));
    setupVoice();
    setMode(S.mode); setBusy(S.busy); scroll(true);
  }
  function paintAdultTag() {
    const adult = ST.isAdultContent(S.cur), t = $('#t-mat');
    t.textContent = '🔞 adulto'; t.hidden = !adult;
  }
  function paintAgeBar() { const b = $('#agebar'); if (b) b.hidden = !!S.cur.character.age; }
  function setNav(n) {
    const open = n !== 'table';
    document.body.classList.toggle('panel-open', open);
    if (open) { S.tab = n; renderPanel(); }
    document.querySelectorAll('#bnav button').forEach((b) => b.classList.toggle('on', b.dataset.n === (open ? n : 'table')));
  }
  function renderScene() {
    const st = S.cur.state, box = $('#scene'), stage = $('#stage'); if (!box) return;
    const bits = [st.location && '📍 ' + st.location, st.time && '🕯 ' + st.time, st.weather && '☁ ' + st.weather].filter(Boolean);
    box.replaceChildren(...bits.map((b) => el('span', '', b))); box.hidden = !bits.length;
    const tone = ST.sceneTone(st); stage.dataset.time = tone.time; stage.dataset.weather = tone.weather;
    A.setAmbience(st.ambience || { chuva: 'chuva', tempestade: 'chuva', vento: 'vento' }[tone.weather] || '');
  }

  // Confirmação dentro da página (confirm() não funciona no artefato)
  function armDelete(btn) {
    let t;
    btn.onclick = async () => {
      if (btn.dataset.armed) {
        clearTimeout(t); gone.add(S.cur.id); await P.store.remove(S.cur.id); S.cur = null; S.msgs = []; await refreshList(); showEmpty(); return;
      }
      btn.dataset.armed = '1'; btn.textContent = 'Confirmar?';
      t = setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'Apagar'; }, 3000);
    };
  }
  function autoGrow() { const t = $('#inp'); if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; }
  function attrOptions(blank) {
    return `<option value="">${blank}</option>` + ATTRS.map((a) => `<option value="${a}">${a} (${fmt(S.cur.character.attributes?.[a] ?? 0)})</option>`).join('');
  }
  const DC_OPTS = '<option value="">sem CD</option><option value="10">CD 10 · fácil</option><option value="12">CD 12</option><option value="15">CD 15 · média</option><option value="18">CD 18</option><option value="20">CD 20 · difícil</option>';
  const ADV_OPTS = '<option value="">normal</option><option value="vantagem">vantagem</option><option value="desvantagem">desvantagem</option>';
  function setMode(m) {
    S.mode = m;
    document.querySelectorAll('.tab[data-m]').forEach((t) => t.classList.toggle('on', t.dataset.m === m));
    $('#inp').placeholder = { say: 'O que seu personagem diz em voz alta?', act: 'O que seu personagem faz?', ask: 'Pergunte ao mestre (não avança a história)…', roll: 'Motivo da rolagem (opcional)' }[m];
    $('#opts').innerHTML = m === 'act' ? `<label for="attr" style="margin:0">Testar com</label><select id="attr">${attrOptions('sem dado')}</select><select id="dc" aria-label="Dificuldade">${DC_OPTS}</select><select id="adv" aria-label="Vantagem">${ADV_OPTS}</select>`
      : m === 'roll' ? `<input type="number" id="cnt" value="1" min="1" max="10" aria-label="Quantidade"><select id="sides" aria-label="Dado">${D.SIDES.map((s) => `<option value="${s}"${s === 20 ? ' selected' : ''}>d${s}</option>`).join('')}</select>
         <span>+</span><input type="number" id="mod" value="0" aria-label="Modificador"><select id="attr" aria-label="Atributo">${attrOptions('sem atributo')}</select><select id="dc" aria-label="Dificuldade">${DC_OPTS}</select><select id="adv" aria-label="Vantagem">${ADV_OPTS}</select>` : '';
    $('#inp').focus();
  }
  function setBusy(b) {
    S.busy = b;
    const s = $('#send'); if (s) s.disabled = b || !P.canPlay;
    const st = $('#stopBtn'); if (st) st.hidden = !b;
    const u = $('#undoBtn'); if (u) u.disabled = b;
    const mc = $('#mic'); if (mc) mc.disabled = b;
    const ib = $('#inspBtn'); if (ib) ib.disabled = b;
  }

  /* ---------- Mensagens ---------- */
  function renderLog() {
    const box = $('#colx'); box.replaceChildren();
    if (S.shown > 0) {
      const lm = el('button', 'loadmore', `Carregar anteriores (${S.shown})`);
      lm.onclick = () => { const l = $('#log'), h = l.scrollHeight; S.shown = Math.max(0, S.shown - SHOW); renderLog(); l.scrollTop = l.scrollHeight - h; };
      box.append(lm);
    }
    if (S.showRecap) {
      const c = el('div', 'recapcard'); c.append(el('b', '', 'Anteriormente…'), document.createTextNode(S.cur.recap));
      const row = el('div', 'tools');
      if (hasTTS()) { const lb = el('button', '', '🔊 Ouvir'); lb.onclick = () => { if (P.tts.unlock) P.tts.unlock(); speakText(S.cur.recap); }; row.append(lb); }
      const cb = el('button', '', 'Fechar'); cb.onclick = () => { S.showRecap = false; c.remove(); }; row.append(cb);
      c.append(row); box.append(c);
    }
    for (let i = S.shown; i < S.msgs.length; i++) addMsg(S.msgs[i]);
    paintTools();
  }
  function addMsg(m, o = {}) {
    if (m.hidden) return null;
    const d = el('div', 'msg'); d.dataset.i = m.i;
    if (m.type === 'narrator') { d.className += ' narr'; renderNarr(d, m.text); attachImg(d, m); }
    else if (m.type === 'master') { d.className += ' master'; d.append(el('span', 'k', 'Mestre'), document.createTextNode(T.plain(m.text))); if (hasTTS()) d.append(listenBtn(m.text)); }
    else if (m.type === 'dice') {
      d.className += ' dicewrap';
      const sp = el('span', 'dice'), final = m.display || m.text;
      if (o.animate && !reduced()) {
        sp.classList.add('rolling'); A.dice('roll');
        d._anim = new Promise((ok) => {
          const t0 = Date.now(), sides = (m.dice && m.dice.sides) || 20;
          const iv = setInterval(() => {
            if (Date.now() - t0 > 700) { clearInterval(iv); sp.classList.remove('rolling'); sp.textContent = final; const c = D.diceClass(m.dice); if (c) { sp.classList.add(c); A.dice(c); } ok(); }
            else sp.textContent = '🎲 ' + (1 + Math.floor(Math.random() * sides)) + ' …';
          }, 60);
        });
      } else { sp.textContent = final; const c = D.diceClass(m.dice); if (c) sp.classList.add(c); }
      d.append(sp);
    } else {
      const k = { say: '💬 Falar', act: '⚔ Agir', ask: '❓ Perguntar' }[m.mode] || '';
      d.className += ' me ' + m.mode; d.append(el('span', 'k', k), document.createTextNode(m.display || m.text));
    }
    $('#colx').append(d); return d;
  }
  // Texto do narrador com as falas nomeadas, cada uma na cor do personagem
  function fillNarr(node, text) {
    node.textContent = '';
    for (const p of T.parse(text)) {
      if (p.kind === 'text') { node.append(document.createTextNode(p.text)); continue; }
      const sp = el('span', 'fala'); sp.style.setProperty('--c', colorFor(p.who || '?'));
      if (p.who) sp.append(el('span', 'who', p.who), document.createTextNode(' '));
      sp.append(document.createTextNode(p.text)); node.append(sp);
    }
  }
  // O botão de rolagem só aparece na última mensagem (withButton)
  function renderNarr(node, text, withButton) {
    const roll = T.parseRoll(text, ATTRS);
    fillNarr(node, text);
    if (roll && withButton) {
      const { sides, attribute, reason, dc, adv } = roll;
      const b = el('button', 'rollreq', `🎲 Rolar d${sides}${attribute ? ' · ' + attribute : ''}${dc ? ' · CD ' + dc : ''}${adv ? ' · ' + adv : ''}${reason ? ' — ' + reason : ''}`);
      b.onclick = () => { if (!S.busy) { b.remove(); turn({ mode: 'roll', sides, attribute, reason, dc, adv }); } };
      const w = el('div'); w.append(b); node.append(w);
    }
    if (hasTTS()) node.append(listenBtn(text));
  }
  function scroll(force) { const l = $('#log'); if (l && (force || l.scrollHeight - l.scrollTop - l.clientHeight < 220)) l.scrollTop = l.scrollHeight; }

  // Controle da narrativa: 📌 em toda resposta, ↻ na última, ✎ na última jogada
  function paintTools() {
    document.querySelectorAll('#colx .tools[data-t]').forEach((n) => n.remove());
    if (S.busy) return;
    const last = S.msgs.length - 1;
    const keep = TU.undoKeep(S.msgs, S.cur.summarizedUpTo), em = S.msgs[keep];
    const editable = em && em.type === 'player' && !em.hidden && ['say', 'act', 'ask'].includes(em.mode);
    document.querySelectorAll('#colx .msg[data-i]').forEach((node) => {
      const i = +node.dataset.i, m = S.msgs[i]; if (!m) return;
      const row = el('div', 'tools'); row.dataset.t = '1';
      if (m.type === 'narrator' || m.type === 'master') {
        const pb = el('button', '', '📌 Fixar como fato'); let sel = '';
        pb.onmousedown = (e) => { e.preventDefault(); sel = String(getSelection()).trim(); };
        pb.onclick = () => { pinFact(m, sel); sel = ''; };
        row.append(pb);
        if (i === last && i >= (S.cur.summarizedUpTo || 0)) { const rb = el('button', '', '↻ Outra versão'); rb.onclick = regenerate; row.append(rb); }
      }
      if (editable && i === keep) { const eb = el('button', '', '✎ Editar'); eb.onclick = editLast; row.append(eb); }
      if (row.children.length) node.append(row);
    });
  }
  async function pinFact(m, sel) {
    const plain = T.plain(m.text).replace(/\s+/g, ' ').trim();
    const text = (sel || plain.split(/(?<=[.!?…])\s/)[0]).slice(0, 200);
    if (!text) return;
    if (S.cur.facts.some((f) => f.text === text)) return toast('Esse fato já está no diário.');
    if (S.cur.facts.filter((f) => f.pinned).length >= ST.LIMITS.facts - 5) return toast('Muitos fatos fixados. Remova alguns no Diário.');
    S.cur.facts = [...S.cur.facts, { text, i: m.i, pinned: true }];
    await save({ facts: S.cur.facts });
    toast('📌 Fixado no diário'); renderPanel();
  }
  async function regenerate() {
    if (S.busy) return;
    const last = S.msgs[S.msgs.length - 1];
    if (!last || !['narrator', 'master'].includes(last.type) || S.msgs.length - 1 < (S.cur.summarizedUpTo || 0)) return;
    S.msgs.pop(); renderLog();
    turn({ mode: 'regen', ask: last.type === 'master', restore: last });
  }
  async function editLast() {
    if (S.busy) return;
    const keep = TU.undoKeep(S.msgs, S.cur.summarizedUpTo), m = S.msgs[keep];
    if (!m || m.type !== 'player' || m.hidden) return;
    await P.store.trim(S.cur.id, keep);
    S.msgs = S.msgs.slice(0, keep); renderLog();
    setMode(m.mode); const i = $('#inp'); i.value = m.display || ''; autoGrow(); i.focus();
  }

  function send() {
    const inp = $('#inp'), text = inp.value.trim();
    if (S.busy || !P.canPlay) return;
    if (S.mode !== 'roll' && !text) return;
    const o = { mode: S.mode, text };
    const dc = $('#dc'), adv = $('#adv');
    if (dc && dc.value) o.dc = +dc.value;
    if (adv && adv.value) o.adv = adv.value;
    if (S.mode === 'act') o.attribute = $('#attr').value;
    if (S.mode === 'roll') { o.sides = +$('#sides').value; o.count = +$('#cnt').value; o.modifier = +$('#mod').value || 0; o.attribute = $('#attr').value; o.reason = text; }
    turn(o, text);
  }

  /* ---------- Um turno de jogo ---------- */
  async function turn(o, rawText) {
    if (S.busy || !P.canPlay) return;
    const a = S.cur, base = S.msgs.length, added = [], nodes = [], anims = [];
    setBusy(true); S.showRecap = false;
    document.querySelectorAll('.rollreq, #colx .tools[data-t], .recapcard').forEach((b) => b.remove());
    stopVoice();
    const inp = $('#inp'); if (rawText != null) { inp.value = ''; autoGrow(); }
    $('#ideas').replaceChildren();
    const push = (m) => { m.i = S.msgs.length; m.t = Date.now(); S.msgs.push(m); added.push(m); const n = addMsg(m, { animate: true }); if (n) { nodes.push(n); if (n._anim) anims.push(n._anim); } scroll(true); };
    TU.entriesFor(a, o).forEach(push);
    if (anims.length) await Promise.all(anims);   // suspense: o dado termina de rolar antes do mestre responder

    const isAsk = o.mode === 'ask' || !!o.ask;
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
      if (S.narrate && !S.cine) speakText(reply.text);
      if (o.mode === 'regen') await P.store.trim(a.id, base);   // a versão antiga só sai depois que a nova chegou
      if (P.store.addMany) await P.store.addMany(a.id, added); else for (const m of added) await P.store.add(a.id, m);
      a.updatedAt = Date.now();
      await P.store.patch(a.id, { updatedAt: a.updatedAt });
      const snapshot = S.msgs.slice();
      // outra versão não reaplica o diretor (evitaria contar duas vezes as mudanças de relação)
      (isAsk || o.mode === 'regen' ? Promise.resolve(null) : runDirector(a, snapshot))
        .then((cue) => (isAsk || o.mode === 'regen' ? false : illustrate(a, snapshot, cue, false)))
        .then(() => maybeSummarize(a, snapshot)).then(refreshList);
    } catch (e) {
      live.remove();
      nodes.forEach((n) => n.remove()); S.msgs.length = base;
      if (o.restore) { S.msgs.push(o.restore); renderLog(); }
      if (rawText != null && e.code !== 'cancelled') { inp.value = rawText; autoGrow(); }
      if (e.code !== 'cancelled') { { const det = e.message && !/^(cancelado|sem texto)$/.test(e.message) ? '\nDetalhe: ' + String(e.message).slice(0, 300) : ''; const box = el('div', 'msg err', TU.errorCopy(e.code) + det); box.style.whiteSpace = 'pre-wrap'; $('#colx').append(box); } scroll(true); }
    }
    S.ctl = null; setBusy(false); paintTools(); if (S.cine) cineShow(0); else { const i2 = $('#inp'); i2 && i2.focus(); }
  }

  async function undo() {
    if (S.busy || !S.msgs.length) return;
    const keep = TU.undoKeep(S.msgs, S.cur.summarizedUpTo);
    await P.store.trim(S.cur.id, keep);
    S.msgs = S.msgs.slice(0, keep);
    S.shown = Math.min(S.shown, S.msgs.length);
    renderLog();
    if (!S.msgs.length) turn({ autoStart: true, mode: 'act' });
  }

  /* ---------- Inspiração ---------- */
  async function inspire() {
    if (S.busy || !P.canPlay) return;
    const box = $('#ideas'), btn = $('#inspBtn'); box.replaceChildren(el('span', 'hint', 'Pensando em ideias…')); btn.disabled = true;
    try {
      const ideas = PR.parseIdeas(await P.llm.json(PR.buildInspirationRequest(S.cur, S.msgs), { tier: 'quick' }));
      box.replaceChildren();
      if (!ideas.length) box.append(el('span', 'hint', 'Sem ideias agora. Tente de novo.'));
      for (const t of ideas) {
        const c = el('button', 'chip idea', t);
        c.onclick = () => { setMode('act'); const i = $('#inp'); i.value = t; autoGrow(); i.focus(); box.replaceChildren(); };
        box.append(c);
      }
    } catch { box.replaceChildren(el('span', 'hint', 'Não consegui pensar em ideias agora.')); }
    btn.disabled = S.busy;
  }

  /* ---------- Painel: Herói, Elenco, Diário ---------- */
  function renderPanel() {
    const body = $('#pbody'); if (!body) return;
    document.querySelectorAll('.ptab').forEach((t) => t.classList.toggle('on', t.dataset.t === S.tab));
    const n = Object.keys(S.cur.cast).length;
    document.querySelector('.ptab[data-t=cast]').textContent = n ? `Elenco (${n})` : 'Elenco';
    document.querySelectorAll('#bnav button').forEach((b) => b.classList.toggle('on', document.body.classList.contains('panel-open') ? b.dataset.n === S.tab : b.dataset.n === 'table'));
    const keepScroll = body.scrollTop;
    body.replaceChildren();
    if (S.tab === 'hero') heroPanel(body); else if (S.tab === 'cast') castPanel(body); else diaryPanel(body);
    body.scrollTop = keepScroll;
  }
  function numInput(v, on, o = {}) {
    const i = el('input'); i.type = 'number'; i.value = v == null ? '' : v; if (o.min != null) i.min = o.min; if (o.max != null) i.max = o.max;
    if (o.label) i.setAttribute('aria-label', o.label);
    i.onchange = () => on(i.value === '' ? null : +i.value); return i;
  }
  async function saveState(mut) { S.cur.state = mut(S.cur.state); await save({ state: S.cur.state }); renderPanel(); renderScene(); }
  function heroPanel(body) {
    const a = S.cur, st = a.state, c = a.character;
    body.append(el('h4', '', 'Personagem'));
    body.append(el('div', '', `${c.name} · ${c.age ? c.age + ' anos' : 'idade não informada'}`));
    body.append(el('h4', '', 'Vida'));
    const pct = st.hp != null && st.hpMax ? Math.max(0, Math.min(100, (st.hp / st.hpMax) * 100)) : 0;
    const bar = el('div', 'hpbar' + (pct <= 30 ? ' low' : '')), fill = el('i'); fill.style.width = pct + '%'; bar.append(fill); body.append(bar);
    const hp = el('div', 'pair'); hp.append(numInput(st.hp, (v) => saveState((s) => ({ ...s, hp: v == null ? null : Math.max(0, v) })), { min: 0, label: 'Vida atual' }), el('span', '', '/'), numInput(st.hpMax, (v) => saveState((s) => ({ ...s, hpMax: v && v > 0 ? v : null })), { min: 1, label: 'Vida máxima' }));
    body.append(hp);
    body.append(el('h4', '', 'Condições'));
    const cs = el('div', 'chips');
    st.conditions.forEach((x, i) => { const ch = el('span', 'chip', x), rm = el('button', '', '✕'); rm.setAttribute('aria-label', 'Remover ' + x); rm.onclick = () => saveState((s) => ({ ...s, conditions: s.conditions.filter((_, j) => j !== i) })); ch.append(rm); cs.append(ch); });
    body.append(cs);
    const ci = el('input'); ci.type = 'text'; ci.placeholder = 'Adicionar condição…'; ci.onkeydown = (e) => { if (e.key === 'Enter' && ci.value.trim()) saveState((s) => ({ ...s, conditions: [...s.conditions, ci.value.trim().slice(0, 40)].slice(-ST.LIMITS.conditions) })); };
    body.append(ci);
    body.append(el('h4', '', 'Moedas'));
    const co = el('div', 'pair'); co.append(numInput(st.coins, (v) => saveState((s) => ({ ...s, coins: Math.max(0, v || 0) })), { min: 0, label: 'Moedas' })); body.append(co);
    body.append(el('h4', '', 'Inventário'));
    st.inventory.forEach((it, i) => {
      const r = el('div', 'rowitem'); r.append(el('span', '', it.name), numInput(it.qty, (v) => saveState((s) => ({ ...s, inventory: s.inventory.map((x, j) => (j === i ? { ...x, qty: Math.max(1, v || 1) } : x)) })), { min: 1, label: 'Quantidade de ' + it.name }));
      const rm = el('button', 'x', '✕'); rm.setAttribute('aria-label', 'Remover ' + it.name); rm.onclick = () => saveState((s) => ({ ...s, inventory: s.inventory.filter((_, j) => j !== i) })); r.append(rm); body.append(r);
    });
    const ni = el('input'); ni.type = 'text'; ni.placeholder = 'Adicionar item…'; ni.style.marginTop = '8px';
    ni.onkeydown = (e) => { if (e.key === 'Enter' && ni.value.trim()) saveState((s) => ({ ...s, inventory: [...s.inventory, { name: ni.value.trim().slice(0, 60), qty: 1, note: '' }].slice(-ST.LIMITS.inventory) })); };
    body.append(ni);
    body.append(el('h4', '', 'Atributos'));
    const g = el('div', 'attrs2');
    for (const k of ATTRS) {
      const w = el('label'); w.style.margin = '0'; w.append(document.createTextNode(k.slice(0, 4)), numInput(c.attributes[k] ?? 0, async (v) => { S.cur.character = { ...c, attributes: { ...c.attributes, [k]: Math.max(-2, Math.min(5, v || 0)) } }; await save({ character: S.cur.character }); renderPanel(); }, { min: -2, max: 5, label: k })); g.append(w);
    }
    body.append(g);
  }
  function diaryPanel(body) {
    const a = S.cur;
    body.append(el('h4', '', 'Anteriormente'));
    if (a.recap) {
      body.append(el('div', '', a.recap));
      if (hasTTS()) { const lb = el('button', 'listen', '🔊 Ouvir'); lb.onclick = () => { if (P.tts.unlock) P.tts.unlock(); speakText(a.recap); }; body.append(lb); }
    } else body.append(el('div', 'hint', 'O resumo aparece aqui depois de algumas jogadas.'));
    body.append(el('h4', '', 'Missões'));
    if (!a.state.quests.length) body.append(el('div', 'hint', 'Nenhuma missão ainda.'));
    a.state.quests.forEach((q, i) => {
      const r = el('div', 'rowitem'), sel = el('select'); sel.setAttribute('aria-label', 'Estado de ' + q.title);
      for (const k of ['ativa', 'concluída', 'falhou']) { const o = el('option', '', k); o.value = k; sel.append(o); } sel.value = q.status;
      sel.style.width = 'auto'; sel.onchange = () => saveState((s) => ({ ...s, quests: s.quests.map((x, j) => (j === i ? { ...x, status: sel.value } : x)) }));
      const t = el('span', '', q.title + (q.note ? ' — ' + q.note : '')), rm = el('button', 'x', '✕'); rm.setAttribute('aria-label', 'Remover ' + q.title);
      rm.onclick = () => saveState((s) => ({ ...s, quests: s.quests.filter((_, j) => j !== i) })); r.append(t, sel, rm); body.append(r);
    });
    const qi = el('input'); qi.type = 'text'; qi.placeholder = 'Adicionar missão…'; qi.style.marginTop = '8px';
    qi.onkeydown = (e) => { if (e.key === 'Enter' && qi.value.trim()) saveState((s) => ({ ...s, quests: [...s.quests, { title: qi.value.trim().slice(0, 80), status: 'ativa', note: '' }].slice(-ST.LIMITS.quests) })); };
    body.append(qi);
    body.append(el('h4', '', 'Fatos'));
    if (!a.facts.length) body.append(el('div', 'hint', 'Fixe trechos da história com 📌 para o mestre nunca esquecer.'));
    a.facts.forEach((f, i) => {
      const r = el('div', 'rowitem'), rm = el('button', 'x', '✕'); rm.setAttribute('aria-label', 'Remover fato');
      rm.onclick = async () => { S.cur.facts = S.cur.facts.filter((_, j) => j !== i); await save({ facts: S.cur.facts }); renderPanel(); };
      r.append(el('span', '', (f.pinned ? '📌 ' : '') + f.text), rm); body.append(r);
    });
  }

  /* ---------- Elenco ---------- */
  const castList = () => Object.values(S.cur.cast).sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  const GEN = { f: 'feminino', m: 'masculino', n: 'neutro' };
  function meter(label, v) {
    const w = el('div', 'meter'); w.title = `${label}: ${v > 0 ? '+' : ''}${v}`;
    const bar = el('span', 'bar'), fill = el('i'); fill.style.width = Math.abs(v) / 2 + '%'; fill.style.setProperty('--sign', v >= 0 ? 'var(--say)' : 'var(--dice)');
    if (v < 0) { fill.style.left = 'auto'; fill.style.right = '50%'; } bar.append(fill);
    w.append(el('small', '', label), bar); return w;
  }
  async function saveCast(entry) {
    S.cur.cast = ST.castUpsert(S.cur.cast, entry, S.msgs.length, true);
    await save({ cast: S.cur.cast });
    renderPanel();
  }
  function castCard(c) {
    const card = el('div', 'card' + (c.status === 'morto' ? ' dead' : ''));
    const top = el('div', 'card-top');
    const ini = el('span', 'ini', (c.name || '?')[0].toUpperCase()); ini.style.background = colorFor(c.name);
    const head = el('div'); head.append(el('b', '', c.name), el('small', '', [GEN[c.gender], c.ageBand, c.status].filter(Boolean).join(' · ')));
    top.append(ini, head);
    card.append(top);
    if (c.look) card.append(el('div', 'look', c.look));
    const ms = el('div', 'meters'); ms.append(meter('Afeto', c.relation?.afeto || 0), meter('Confiança', c.relation?.confianca || 0)); card.append(ms);
    if (c.speech) card.append(el('div', 'hint', 'Fala: ' + c.speech));
    if (c.secret) {
      const row = el('div', 'hint', 'Segredo: ???'), rb = el('button', 'listen', 'Revelar');
      rb.onclick = () => { const shown = rb.dataset.on; rb.dataset.on = shown ? '' : '1'; row.firstChild.textContent = shown ? 'Segredo: ???' : 'Segredo: ' + c.secret; rb.textContent = shown ? 'Revelar' : 'Esconder'; };
      row.append(' ', rb); card.append(row);
    }
    const acts = el('div', 'card-acts');
    if (hasTTS()) { const lb = el('button', 'listen', '🔊 Ouvir voz'); lb.onclick = () => { if (P.tts.unlock) P.tts.unlock(); speakText(`<fala de="${c.name}" g="${c.gender}">Olá, eu sou ${c.name}.</fala>`); }; acts.append(lb); }
    const eb = el('button', 'listen', 'Editar'); acts.append(eb); card.append(acts);
    eb.onclick = () => {
      const f = el('div', 'edit');
      const fld = (label, key, val) => { const l = el('label', '', label), i = el('input'); i.type = 'text'; i.value = val || ''; i.dataset.k = key; l.append(i); f.append(l); return i; };
      fld('Nome', 'name', c.name); fld('Aparência', 'look', c.look); fld('Jeito de falar', 'speech', c.speech);
      const gl = el('label', '', 'Gênero'), gs = el('select'); gs.dataset.k = 'gender';
      for (const k of ['f', 'm', 'n']) { const o = el('option', '', GEN[k]); o.value = k; gs.append(o); } gs.value = c.gender; gl.append(gs); f.append(gl);
      let vi = null;
      if (hasTTS() && P.tts.voices.length) {
        const vl = el('label', '', 'Voz própria'); vi = el('select'); const o0 = el('option', '', 'padrão do gênero'); o0.value = ''; vi.append(o0);
        for (const v of P.tts.voices) { const o = el('option', '', v.label); o.value = v.id; vi.append(o); } vi.value = c.voice?.[voiceKind()] || ''; vl.append(vi); f.append(vl);
      } else if (hasTTS() && P.tts.kind === 'eleven') {
        const vl = el('label', '', 'ID da voz na ElevenLabs (vazio = padrão)'); vi = el('input'); vi.type = 'text'; vi.value = c.voice?.eleven || ''; vl.append(vi); f.append(vl);
      }
      const sv = el('button', 'btn', 'Salvar'); f.append(sv); card.append(f); eb.hidden = true;
      sv.onclick = () => {
        const entry = { id: c.id };
        f.querySelectorAll('[data-k]').forEach((i) => { entry[i.dataset.k] = i.value; });
        if (vi) entry.voice = P.tts.voices.length ? { [voiceKind()]: vi.value || undefined } : { eleven: vi.value.trim().replace(/[^A-Za-z0-9]/g, '') || undefined };
        saveCast(entry);
      };
    };
    return card;
  }
  const DEFAULT_VOICES = { narrator: 'buttery', female: 'glassy', male: 'rounded' };
  const voiceKind = () => (P.tts && P.tts.kind === 'browser' ? 'browser' : P.tts && P.tts.kind === 'eleven' ? 'eleven' : 'claude');
  const vpref = (r) => (voiceKind() === 'browser' ? 'bv' : 'v') + r;   // chaves das vozes padrão, por mecanismo
  const voiceDefaults = () => (P.tts && P.tts.defaults) || DEFAULT_VOICES;
  const voiceMap = () => { const d = voiceDefaults(); return { narrator: pref(vpref('N'), d.narrator), female: pref(vpref('F'), d.female), male: pref(vpref('N'), d.narrator) }; };   // homens usam a voz do mestre
  function castPanel(box) {
    const auto = el('div', 'checkline'), cb = el('input'); cb.type = 'checkbox'; cb.checked = S.cur.prefs.autoSheet !== false;
    cb.onchange = async () => { S.cur.prefs = { ...S.cur.prefs, autoSheet: cb.checked }; await save({ prefs: S.cur.prefs }); };
    auto.append(cb, document.createTextNode(' Atualizar ficha e elenco automaticamente')); box.append(auto);
    if (P.engines && P.engines.length > 1) {
      const eb = el('div', 'opts'), es = el('select'); es.setAttribute('aria-label', 'Voz da narração'); eb.append(el('span', '', 'Voz da narração:'));
      for (const e of P.engines) { const o = el('option', '', e.label); o.value = e.id; es.append(o); }
      es.value = P.engines.find((e) => e.tts === P.tts)?.id || P.engines[0].id;
      es.onchange = () => { stopVoice(); P.useEngine(es.value); setPref('engine', es.value); const rs = $('#rateSel'); if (rs) rs.hidden = !(P.tts && P.tts.rate); renderPanel(); };
      eb.append(es); box.append(eb);
    }
    if (hasTTS() && P.tts.voices.length) {
      const vb = el('div', 'opts'); vb.append(el('span', '', 'Vozes padrão:'));
      for (const [key, label] of [['narrator', 'Voz do mestre']]) {
        const sel = el('select'); sel.setAttribute('aria-label', label);
        for (const v of P.tts.voices) { const o = el('option', '', `${label}: ${v.label}`); o.value = v.id; sel.append(o); }
        const pk = vpref({ narrator: 'N', female: 'F', male: 'M' }[key]); sel.value = pref(pk, voiceDefaults()[key]);
        sel.onchange = () => setPref(pk, sel.value); vb.append(sel);
      }
      box.append(vb);
    }
    if (P.images) {
      const ib = el('div', 'opts'), cb2 = el('input'); cb2.type = 'checkbox'; cb2.id = 'imgAuto'; cb2.checked = pref('imgAuto', true);
      cb2.onchange = () => setPref('imgAuto', cb2.checked);
      const lb = el('label', '', ' Ilustrar cenas importantes sozinho'); lb.setAttribute('for', 'imgAuto'); lb.prepend(cb2);
      const cap = el('input'); cap.type = 'number'; cap.min = 0; cap.max = 20; cap.id = 'imgCap'; cap.value = pref('imgCap', IM.DEFAULTS.cap); cap.setAttribute('aria-label', 'Máximo de imagens por sessão');
      cap.onchange = () => setPref('imgCap', Math.max(0, Math.min(20, +cap.value || 0)));
      ib.append(lb, el('span', '', 'Máx. por sessão:'), cap);
      box.append(ib, el('div', 'hint', imagesOn() ? 'O botão 🖼 Ilustrar, no alto, pede uma imagem da cena atual na hora.' : 'Para ilustrar as cenas, coloque a chave do Gemini em Conectar IA.'));
    }
    const list = castList();
    if (!list.length) box.append(el('div', 'hint', 'Os personagens aparecem aqui conforme entram na história.'));
    const grid = el('div', 'cards'); for (const c of list) grid.append(castCard(c)); box.append(grid);
  }

  /* ---------- Preferências do narrador (criação e configurações) ---------- */
  const TONE = [['humor', 'Humor'], ['horror', 'Horror'], ['romance', 'Romance'], ['violencia', 'Violência']];
  // Monta os campos em `box` e devolve read(), que lê o que o jogador escolheu.
  function buildPrefs(box, prefs) {
    box.replaceChildren();
    const pl = el('label', '', 'Persona do narrador'), ps = el('select');
    const o0 = el('option', '', 'Padrão'); o0.value = ''; ps.append(o0);
    for (const [id, p] of Object.entries(PR.PERSONAS)) { const o = el('option', '', p.label); o.value = id; ps.append(o); }
    const oc = el('option', '', 'Escrever a minha…'); oc.value = '__custom'; ps.append(oc);
    const pt = el('input'); pt.type = 'text'; pt.placeholder = 'Ex.: um velho marinheiro rouco e supersticioso'; pt.hidden = true;
    const isPreset = !prefs.persona || PR.PERSONAS[prefs.persona];
    ps.value = isPreset ? (prefs.persona || '') : '__custom'; pt.value = isPreset ? '' : prefs.persona; pt.hidden = isPreset;
    ps.onchange = () => { pt.hidden = ps.value !== '__custom'; };
    pl.append(ps); box.append(pl, pt);
    const ll = el('label', '', 'Tamanho das respostas'), ls = el('select');
    for (const [v, t] of [['curta', 'Curta'], ['media', 'Média'], ['longa', 'Longa']]) { const o = el('option', '', t); o.value = v; ls.append(o); }
    ls.value = prefs.length || 'media'; ll.append(ls); box.append(ll);
    const tw = el('div', 'tones'), tsels = {};
    for (const [k, label] of TONE) {
      const l = el('label', '', label), s = el('select');
      ['0 · nenhum', '1 · leve', '2 · forte', '3 · intenso'].forEach((t, i) => { const o = el('option', '', t); o.value = i; s.append(o); });
      s.value = prefs.tone && prefs.tone[k] != null ? prefs.tone[k] : 1; tsels[k] = s; l.append(s); tw.append(l);
    }
    box.append(el('label', '', 'Tom (de 0 a 3)'), tw);
    const li = el('input'); li.type = 'text'; li.value = (prefs.lines || []).join(', '); li.placeholder = 'Ex.: tortura, vício';
    const vi = el('input'); vi.type = 'text'; vi.value = (prefs.veils || []).join(', '); vi.placeholder = 'Ex.: cenas íntimas';
    const l1 = el('label', '', 'Linhas: temas que nunca aparecem (separe por vírgula)'); l1.append(li);
    const l2 = el('label', '', 'Véus: temas que acontecem fora de cena (separe por vírgula)'); l2.append(vi);
    box.append(l1, l2);
    const split = (s) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 12);
    return () => ({
      persona: ps.value === '__custom' ? pt.value.trim().slice(0, 160) : ps.value, length: ls.value,
      tone: Object.fromEntries(TONE.map(([k]) => [k, +tsels[k].value])), lines: split(li.value), veils: split(vi.value),
    });
  }

  /* ---------- Nova aventura ---------- */
  let readNewPrefs = null, aiInit = null;
  function lockAdult(ageInput, check, note) {
    const age = +ageInput.value, minor = age > 0 && age < 18;
    if (minor) check.checked = false;
    check.disabled = minor; note.hidden = !minor;
  }
  function openNew() {
    aiInit = null; $('#aiNote').textContent = '';
    readNewPrefs = buildPrefs($('#f-prefs'), { tone: {}, lines: [], veils: [] });
    $('#f-mature').disabled = false; $('#f-mature-note').hidden = true;
    $('#dlg').showModal(); $('#side').classList.remove('open');
  }
  $('#attrs').innerHTML = ATTRS.map((a) => `<label>${a}<input type="number" name="attr_${a}" value="0" min="-2" max="5"></label>`).join('');
  $('#newBtn').onclick = openNew;
  $('#cancel').onclick = () => $('#dlg').close();
  $('#f-age').oninput = () => lockAdult($('#f-age'), $('#f-mature'), $('#f-mature-note'));
  $('#aiBtn').onclick = async () => {
    const f = new FormData($('#form')), note = $('#aiNote');
    if (!P.canPlay) { note.textContent = 'Narrador indisponível agora.'; return; }
    if (!f.get('charName')) { note.textContent = 'Escreva o nome do personagem primeiro.'; return; }
    note.textContent = 'Pensando…'; $('#aiBtn').disabled = true;
    try {
      const r = PR.parseComplete(await P.llm.json(PR.buildCompleteRequest({ title: f.get('title'), genre: f.get('genre'), premise: f.get('premise'), charName: f.get('charName'), charAge: f.get('charAge'), charDesc: f.get('charDesc') }), { tier: 'quick' }));
      if (!r) throw new Error('vazio');
      $('#f-cdesc').value = r.description; aiInit = { hp: r.hp, inventory: r.inventory };
      note.textContent = `Pronto. Vida inicial ${r.hp} e ${r.inventory.length} itens sugeridos.`;
    } catch { note.textContent = 'Não consegui completar agora. Tente de novo.'; }
    $('#aiBtn').disabled = false;
  };
  $('#form').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'ok') return;
    const f = new FormData($('#form'));
    const age = Math.round(+f.get('charAge'));
    const prefs = { ...ST.withDefaults({}).prefs, ...readNewPrefs() };
    const a = ST.newAdventure({
      title: f.get('title'), genre: f.get('genre'), premise: f.get('premise'), narratorStyle: f.get('narratorStyle'),
      mature: f.get('mature') === 'on', charName: f.get('charName'), charDesc: f.get('charDesc'), charAge: age,
      attrs: Object.fromEntries(ATTRS.map((k) => [k, f.get('attr_' + k)])), prefs, init: aiInit,
    }, crypto.randomUUID());
    await P.store.create(a);
    $('#form').reset(); aiInit = null;
    await refreshList(); await openAdv(a.id);
  });

  /* ---------- Configurações da aventura ---------- */
  let readSettings = null;
  function openSettings(focusAge) {
    const a = S.cur, box = $('#set-body'); box.replaceChildren(); $('#set-err').textContent = '';
    const sl = el('label', '', 'Estilo do narrador'), si = el('input'); si.type = 'text'; si.value = a.narratorStyle || ''; sl.append(si); box.append(sl);
    const prefsBox = el('div'); box.append(prefsBox);
    const read = buildPrefs(prefsBox, a.prefs);
    const al = el('label', '', a.character.age ? 'Idade do personagem' : 'Idade do personagem (obrigatória)'), ai = el('input'); ai.type = 'number'; ai.min = 8; ai.max = 120;
    if (a.character.age) { ai.value = a.character.age; ai.disabled = true; } else { const inf = ST.inferAge(a); ai.value = inf || ''; ai.placeholder = 'Idade'; }
    al.append(ai); box.append(al);
    if (a.character.age) box.append(el('div', 'hint', 'A idade registrada não pode ser alterada.'));
    else box.append(el('div', 'hint', 'Use a idade já estabelecida na história. Não é possível mudar a idade de um menor para liberar conteúdo adulto.'));
    const mc = el('div', 'check'), mi = el('input'); mi.type = 'checkbox'; mi.id = 's-mature'; mi.checked = !!a.mature;
    const ml = el('label', '', 'Permitir conteúdo adulto (NSFW)'); ml.setAttribute('for', 's-mature'); mc.append(mi, ml); box.append(mc);
    const mn = el('div', 'hint', 'Personagens menores de 18 anos não têm conteúdo adulto. Esta opção fica desligada e travada.');
    box.append(mn);
    // a idade já estabelecida na história manda sobre a digitada
    const sync = () => { const ag = a.character.age || ST.inferAge(a) || +ai.value; const minor = ag && ag < 18; if (minor) mi.checked = false; mi.disabled = !!minor; mn.hidden = !minor; };
    ai.oninput = sync; sync();
    readSettings = () => {
      let age = a.character.age;
      if (!age && ai.value) { const c = ST.checkAge(a, ai.value); if (!c.ok) return { error: c.error }; age = c.age; }
      const p = read();
      return { patch: { narratorStyle: si.value.trim(), prefs: { ...a.prefs, ...p }, character: age ? { ...a.character, age } : a.character, mature: mi.checked && !(age && age < 18) } };
    };
    $('#set').showModal(); if (focusAge) ai.focus();
  }
  $('#set-cancel').onclick = () => $('#set').close();
  $('#set-save').onclick = async () => {
    const r = readSettings(); if (r.error) { $('#set-err').textContent = r.error; return; }
    Object.assign(S.cur, r.patch); await save(r.patch);
    $('#set').close(); paintAdultTag(); paintAgeBar(); renderPanel(); refreshList(); toast('Configurações salvas');
  };

  /* ---------- Voz: narração e ditado ---------- */
  async function speakText(text) {
    if (!hasTTS()) return;
    const cast = S.cur ? S.cur.cast : {};
    // o narrador interpreta todas as falas com uma voz só
    const segs = SP.segments(text, { single: true, maxChars: P.tts.maxChars, merge: P.tts.merge });
    if (!segs.length) return;
    try { const r = await P.tts.speak(segs, { voices: voiceMap(), rate: pref('rate', 1) }); if (r && r.fallback) vnote('A ElevenLabs não respondeu agora. Usei a voz do navegador.'); }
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
      const nb = $('#narrBtn'), rs = $('#rateSel');
      rs.hidden = !P.tts.rate;
      rs.value = String(pref('rate', 1));
      const paint = () => { nb.textContent = S.narrate ? '🔊 Narração ligada' : '🔇 Narração desligada'; };
      paint();
      nb.onclick = () => { if (P.tts.unlock) P.tts.unlock(); S.narrate = !S.narrate; setPref('narrate', S.narrate); if (!S.narrate) stopVoice(); paint(); };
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
    for (const e of P.engines || []) if (e.tts.onState) e.tts.onState(({ state }) => A.duck(state === 'speaking' || state === 'starting'));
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

  /* ---------- Som ambiente e efeitos ---------- */
  function setupSound() {
    const box = $('#soundBox'); if (!A.supported) return;
    box.hidden = false;
    const btn = $('#soundBtn'), vol = $('#vol');
    vol.value = Math.round(pref('vol', 0.5) * 100); A.setVolume(vol.value / 100);
    const paint = () => { const on = A.isOn(); btn.textContent = on ? '🎧 Som ligado' : '🎧 Som'; btn.setAttribute('aria-pressed', String(on)); vol.hidden = !on; };
    btn.onclick = () => { A.enable(!A.isOn()); paint(); if (A.isOn()) renderScene(); };   // o primeiro clique é o que libera o áudio
    vol.oninput = () => { A.setVolume(vol.value / 100); setPref('vol', vol.value / 100); };
    paint();
  }

  /* ---------- Modo cinema: tela cheia, um parágrafo por vez ---------- */
  const cine = { paras: [], raw: [], idx: 0, entered: false };
  function lastReply() { const m = S.msgs[S.msgs.length - 1]; return m && (m.type === 'narrator' || m.type === 'master') ? m : null; }
  function openCine() {
    if (S.cine || !S.cur) return;
    S.cine = true; document.body.classList.add('cinema');
    if (P.tts && P.tts.unlock) P.tts.unlock();
    S.narrate = true; setPref('narrate', true);
    const nb = $('#narrBtn'); if (nb) nb.textContent = '🔊 Narração ligada';
    try { const r = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); if (r && r.then) r.then(() => { cine.entered = true; }).catch(() => {}); } catch (e) { /* tela cheia recusada: segue em janela */ }
    let box = $('#cine'); if (box) box.remove();
    box = el('div', 'cine'); box.id = 'cine'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Modo cinema');
    const exit = el('button', 'btn ghost cine-exit', '✕ Sair'); exit.id = 'cineExit'; exit.onclick = closeCine;
    const dice = el('div', 'cine-dice'); dice.id = 'cineDice';
    const txt = el('div', 'cine-text'); txt.id = 'cineText'; txt.setAttribute('aria-live', 'polite');
    const act = el('div', 'cine-act'); act.id = 'cineAct';
    const hint = el('div', 'cine-hint'); hint.id = 'cineHint';
    box.append(exit, dice, txt, act, hint);
    box.onclick = (e) => { if (!e.target.closest('button,textarea,input,select')) cineNext(); };
    document.body.append(box);
    cineShow(0);
  }
  function closeCine() {
    if (!S.cine) return;
    S.cine = false; document.body.classList.remove('cinema'); stopVoice();
    const b = $('#cine'); if (b) b.remove();
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    scroll(true);
  }
  function cineShow(i) {
    const box = $('#cine'); if (!box) return;
    const txt = $('#cineText'), act = $('#cineAct'), hint = $('#cineHint'), dice = $('#cineDice');
    act.replaceChildren(); dice.textContent = '';
    if (S.busy) { txt.textContent = 'O mestre pensa…'; hint.textContent = ''; return; }
    const m = lastReply();
    if (!m) { cine.paras = []; cine.raw = []; txt.textContent = 'Sua vez.'; cineAskRow(act); hint.textContent = ''; return; }
    cine.raw = T.stripRoll(m.text).split(/\n+/).map((x) => x.trim()).filter(Boolean);   // com as tags de fala, para a voz certa
    cine.paras = cine.raw.map((x) => T.plain(x));
    cine.idx = Math.max(0, Math.min(i, cine.paras.length - 1));
    const lastDice = [...S.msgs].reverse().find((x) => x.type === 'dice' || x.type === 'player');
    if (lastDice && lastDice.type === 'dice' && cine.idx === 0) dice.textContent = lastDice.display || lastDice.text;
    txt.textContent = cine.paras[cine.idx] || '';
    const isLast = cine.idx >= cine.paras.length - 1;
    if (S.narrate && cine.raw[cine.idx]) speakText(cine.raw[cine.idx]);
    hint.textContent = isLast ? '' : 'Toque, clique ou aperte Espaço para continuar';
    if (isLast) {
      const roll = m.type === 'narrator' ? T.parseRoll(m.text, ATTRS) : null;
      if (roll) { const rb = el('button', 'rollreq', `🎲 Rolar d${roll.sides}${roll.attribute ? ' · ' + roll.attribute : ''}${roll.dc ? ' · CD ' + roll.dc : ''}${roll.reason ? ' — ' + roll.reason : ''}`); rb.onclick = () => { if (!S.busy) { cineShow(0); turn({ mode: 'roll', ...roll }); cineShow(0); } }; act.append(rb); }
      cineAskRow(act);
    }
  }
  function cineAskRow(act) {
    const row = el('div', 'cine-row'), inp = el('textarea'); inp.id = 'cineInp'; inp.rows = 1; inp.placeholder = S.mode === 'say' ? 'O que seu personagem diz?' : 'O que seu personagem faz?'; inp.setAttribute('aria-label', 'Sua jogada');
    const go = el('button', 'btn', 'Enviar'); go.id = 'cineSend';
    const submit = () => { const t = inp.value.trim(); if (!t || S.busy) return; if (S.mode === 'roll' || S.mode === 'ask') setMode('act'); $('#inp').value = t; cineShow(0); send(); cineShow(0); };
    go.onclick = submit; inp.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } e.stopPropagation(); };
    row.append(inp, go); act.append(row);
  }
  function cineNext() { if (!S.cine || S.busy) return; if (cine.idx < cine.paras.length - 1) cineShow(cine.idx + 1); }
  document.addEventListener('keydown', (e) => {
    if (!S.cine) return;
    if (e.key === 'Escape') { closeCine(); return; }
    if ((e.key === ' ' || e.key === 'ArrowRight') && !e.target.closest('textarea,input,select')) { e.preventDefault(); cineNext(); }
  });
  document.addEventListener('fullscreenchange', () => { if (cine.entered && !document.fullscreenElement && S.cine) { cine.entered = false; closeCine(); } });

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
    if (P.useEngine) P.useEngine(pref('engine', null));
    initVoice();
    const st = $('#status'); st.textContent = S.info.status; st.className = 'status' + (S.info.warn ? ' warn' : '');
    await refreshList();
    if (S.adventures.length && matchMedia('(max-width:760px)').matches) $('#side').classList.add('open');
  })();
})();
