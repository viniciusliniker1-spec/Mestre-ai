// Ilustração de cenas importantes (Gemini). Só decide QUANDO e O QUE pedir; quem chama a API é a plataforma.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
  const DEFAULTS = { gap: 6, cap: 3 };   // mínimo de respostas do mestre entre imagens; máximo por sessão

  // A cena do diretor: { important: boolean, image: 'descrição visual curta' }
  function cueFrom(patch) {
    const s = patch && typeof patch === 'object' ? patch.scene : null;
    if (!s || typeof s !== 'object') return null;
    const characters = (Array.isArray(s.characters) ? s.characters : []).map((x) => clip(x, 60)).filter(Boolean).slice(0, 3);
    return { important: s.important === true, image: clip(s.image, 300), why: clip(s.why, 120), characters };
  }

  // Termos sexuais ou de nudez: a cena não vira imagem de pessoas (vira só o ambiente, ou nada).
  const SENSITIVE = /\b(sexo|sexual|sexualmente|transa|transar|nu|nua|nus|nuas|nudez|despid[oa]s?|erotic[oa]s?|orgasmo|genitais?|seios|mamilos?|bunda|gemidos?|masturb\w*|banho|tina|beijos? apaixonad\w+)\b/;
  const sensitive = (text) => SENSITIVE.test(norm(text));

  // Importante = o diretor marcou, ou o dado acabou de dar crítico/falha crítica. Respeita o intervalo e o teto.
  function decide({ cue, msgs, manual, doneThisSession = 0, gap = DEFAULTS.gap, cap = DEFAULTS.cap }) {
    if (manual) return { go: true, reason: 'pedido' };
    const list = msgs || [];
    const lastRoll = [...list].reverse().slice(0, 3).find((m) => m.type === 'dice');
    const roll = lastRoll && lastRoll.dice && (lastRoll.dice.tier === 'crítico' ? 'crítico' : lastRoll.dice.tier === 'falha crítica' ? 'falha crítica' : '');
    const important = !!(cue && cue.important) || !!roll;
    if (!important) return { go: false, reason: 'cena comum' };
    if (doneThisSession >= cap) return { go: false, reason: 'limite da sessão' };
    let since = 0;
    for (let k = list.length - 1; k >= 0; k--) { if (list[k].img) break; if (list[k].type === 'narrator') since++; }
    if (list.some((m) => m.img) && since < gap) return { go: false, reason: 'imagem recente' };
    return { go: true, reason: roll ? 'dado ' + roll : (cue && cue.why) || 'cena importante' };
  }

  // Quem aparece na imagem: os nomes do diretor (ou, sem eles, o herói e o elenco presente). Sem personagens, não há imagem.
  function cast(adv, cue) {
    const hero = adv && adv.character && adv.character.name ? { name: adv.character.name, look: adv.character.description || '' } : null;
    const all = Object.values((adv && adv.cast) || {}).filter((c) => c.look || c.name);
    const find = (n) => (hero && norm(hero.name) === norm(n) ? hero : all.find((c) => norm(c.name) === norm(n) || norm(c.name).split(' ')[0] === norm(n).split(' ')[0]));
    const named = ((cue && cue.characters) || []).map(find).filter(Boolean);
    const list = named.length ? named : [hero, ...all.filter((c) => c.status === 'presente')].filter(Boolean);
    return list.filter((c, i, arr) => arr.findIndex((x) => norm(x.name) === norm(c.name)) === i).slice(0, 3);
  }

  // Monta o pedido da imagem. Nunca pede nudez nem cena sexual. Cena sensível ou sem personagens: não gera (skip).
  // refs = quantas imagens de referência seguem anexas, para manter a aparência dos personagens.
  function buildPrompt(adv, cue, narration, refs = 0) {
    const st = (adv && adv.state) || {};
    const where = [st.location, st.time, st.weather].filter(Boolean).join(', ');
    const scene = clip(cue && cue.image, 300) || clip(narration, 300);
    const people = cast(adv, cue);
    if (sensitive(scene) || sensitive(narration)) return { skip: 'sensível', prompt: '', names: [] };
    if (!people.length) return { skip: 'sem personagens', prompt: '', names: [] };
    const canon = people.map((c) => `- ${c.name}: ${clip(c.look, 200) || 'aparência livre, mas sempre a mesma'}`).join('\n');
    const prompt = [
      `Ilustração de uma cena de RPG de fantasia. Gênero: ${(adv && adv.genre) || 'fantasia'}.`,
      where ? `Lugar e momento: ${where}.` : '',
      `Cena: ${scene}`,
      'PERSONAGENS NA CENA (aparência fixa, igual em todas as imagens desta aventura):',
      canon,
      'CONSISTÊNCIA: cada personagem precisa ter SEMPRE o mesmo rosto, formato de rosto, cor e corte de cabelo, cor de pele, idade aparente, altura relativa, roupas e acessórios. Não troque a aparência de ninguém e não invente traços novos.' + (refs ? ` As ${refs} imagem(ns) de referência anexa(s) mostram esses personagens já desenhados: copie fielmente rosto, cabelo, roupas e o estilo de arte delas.` : ' Escolha um visual coerente com as descrições e mantenha-o.'),
      'Estilo: pintura digital cinematográfica, luz dramática, cores ricas, composição em paisagem 16:9.',
      'Regras: sem texto, sem letras, sem legendas, sem marca d\'água. Sem nudez e sem conteúdo sexual ou erótico. Sem violência gráfica explícita.',
    ].filter(Boolean).join('\n');
    return { prompt, names: people.map((c) => c.name) };
  }

  // Imagens anteriores com os mesmos personagens, para servir de referência (as mais recentes primeiro).
  function refsFor(msgs, names, max = 2) {
    const want = new Set((names || []).map(norm));
    return [...(msgs || [])].reverse().filter((m) => m.img && (m.imgChars || []).some((n) => want.has(norm(n)))).slice(0, max).map((m) => m.img);
  }

  /* ---------- Prompt de imagem para colar no Gemini (sem chave de API) ---------- */
  const PROMPT_SYSTEM = `Você é DIRETOR DE ARTE de um RPG de texto. Escreve o PROMPT DE IMAGEM completo e detalhado de UMA cena, para o jogador colar no Gemini (gerador de imagens). Você nunca desenha: só descreve.
O prompt vai em INGLÊS (o gerador entende melhor), em texto corrido e bem organizado, e precisa servir sozinho, sem contexto da história. Estrutura do campo "prompt":
1) STYLE: um parágrafo de estilo fixo (técnica, paleta, iluminação, enquadramento 16:9). Se o estilo já foi fixado ("estilo fixo" abaixo), copie-o igual, palavra por palavra.
2) SCENE: o que acontece agora: lugar, hora, clima, objetos, poses, ações, expressões, composição (onde cada personagem está no quadro, ângulo de câmera).
3) CHARACTERS: uma ficha COMPLETA por personagem que aparece, com nome. Cada ficha descreve: sexo, idade aparente, altura e porte, formato do rosto, olhos (cor e formato), sobrancelhas, nariz, boca, cor e tom da pele, marcas e cicatrizes, cabelo (cor, comprimento, corte, penteado), pelos faciais, roupas peça por peça (cores, tecidos, estado), calçados, armas, joias e acessórios. Seja concreto e específico, nada vago como "bonito" ou "roupas simples".
4) CONSISTENCY: uma frase final dizendo que cada personagem deve ter exatamente o rosto, o cabelo, as roupas e os traços descritos, sem mudar nada, e que as fichas valem para todas as imagens da série.
5) NEGATIVES: sem texto, sem letras, sem legenda, sem marca d'água, sem dedos ou membros extras, sem nudez, sem conteúdo sexual.
Fichas de aparência já fixadas ("fichas fixas" abaixo): copie fielmente os traços já fixados e só ACRESCENTE o que faltar. Nunca contradiga uma ficha fixa, a não ser que a história tenha mudado algo (ferimento, roupa nova): nesse caso descreva a mudança como detalhe da cena, sem apagar a ficha.
Para personagens novos ou ainda vagos, INVENTE traços concretos e coerentes com a história e o gênero; eles ficarão fixados para as próximas imagens.
Regras de conteúdo: nunca nudez, nem cena sexual ou erótica. Se a cena for íntima ou sexual, desenhe um momento não explícito (personagens vestidos, olhares, ambiente, clima) ou o lugar em que ela acontece. Todo personagem em cena romântica é adulto (18+); nunca descreva menores de forma sensual. Violência: sem sangue ou gore explícito.
Responda SOMENTE com JSON: {"titulo":"3 a 6 palavras em português","estilo":"o parágrafo STYLE","prompt":"o prompt completo em inglês","fichas":{"Nome":"ficha física completa, em inglês, sem a ação da cena"}}`;

  function buildPromptRequest(adv, msgs) {
    const plain = (t) => (MI.tags ? MI.tags.plain(t) : String(t || ''));
    const list = (msgs || []).filter((m) => m.type === 'narrator' || m.type === 'player' || m.type === 'action' || (m.type !== 'master' && m.type !== 'dice' && m.text)).slice(-6);
    const recent = list.map((m) => (m.type === 'narrator' ? 'MESTRE: ' : 'JOGADOR: ') + clip(plain(m.text), 1400)).join('\n\n');
    const st = (adv && adv.state) || {};
    const ch = (adv && adv.character) || {};
    const hero = `${ch.name || 'Jogador'} (protagonista${ch.age ? ', ' + ch.age + ' anos' : ''}): ${clip(ch.description, 400)}`;
    const people = MI.state && MI.state.relevantCast ? MI.state.relevantCast(adv, msgs || [], 8) : Object.values((adv && adv.cast) || {}).slice(0, 8);
    const cast = people.filter((c) => c.status !== 'morto' || true).map((c) => ({ name: c.name, gender: c.gender, ageBand: c.ageBand, status: c.status, look: c.look }));
    const looks = (adv && adv.looks) || {};
    return {
      task: 'imageprompt', system: PROMPT_SYSTEM,
      messages: [{ role: 'user', content: [
        `Gênero da aventura: ${(adv && adv.genre) || 'fantasia'}.`,
        `Lugar e momento: ${[st.location, st.time, st.weather].filter(Boolean).join(', ') || 'não informado'}.`,
        `Protagonista: ${hero}`,
        `Elenco conhecido (JSON): ${JSON.stringify(cast)}`,
        `Estilo fixo: ${(adv && adv.imgStyle) || '(ainda não definido: crie um)'}`,
        `Fichas fixas (JSON): ${JSON.stringify(looks)}`,
        '',
        `Últimas mensagens (a cena a ilustrar é a mais recente):\n${recent}`,
        '',
        'Escreva o prompt de imagem da cena atual. Responda SOMENTE com o JSON.',
      ].join('\n') }],
    };
  }

  // Lê a resposta: { titulo, estilo, prompt, fichas }. Devolve null se não veio prompt.
  function parsePromptReply(x) {
    const o = typeof x === 'string' ? (MI.prompt ? MI.prompt.extractJson(x) : null) : x;
    if (!o || typeof o.prompt !== 'string' || o.prompt.trim().length < 40) return null;
    const fichas = {};
    if (o.fichas && typeof o.fichas === 'object') for (const [k, v] of Object.entries(o.fichas)) if (typeof v === 'string' && v.trim() && k.trim()) fichas[clip(k, 60)] = clip(v, 1200);
    return { title: clip(o.titulo, 60), style: clip(o.estilo, 900), prompt: o.prompt.trim(), looks: fichas };
  }

  // Guarda as fichas novas sem apagar as antigas (a primeira descrição de cada personagem vale).
  function mergeLooks(old, fresh) {
    const out = { ...(old || {}) };
    const have = new Set(Object.keys(out).map(norm));
    for (const [k, v] of Object.entries(fresh || {})) if (!have.has(norm(k))) out[k] = v;
    return out;
  }

  const api = { DEFAULTS, cueFrom, sensitive, decide, buildPrompt, refsFor, buildPromptRequest, parsePromptReply, mergeLooks };
  MI.images = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
