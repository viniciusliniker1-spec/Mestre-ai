// Prompts do mestre, do diretor de cena e do resumo. Cada função devolve
// { task, system, messages }; cada plataforma monta o envio ao seu jeito.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const ST = root.MI.state || (typeof require !== 'undefined' ? require('./state.js') : null);
  const fmt = (n) => (n >= 0 ? '+' : '') + n;
  const RECENT_KEEP = 20;     // mensagens recentes mantidas literalmente no contexto
  const SUMMARIZE_AT = 36;    // ao acumular isso desde o último resumo, as mais antigas viram resumo
  const SUMMARY_MAX = 2500;   // teto do resumo, em caracteres
  const START_TEXT = '[INÍCIO] Comece a aventura: descreva a cena de abertura em 2 a 3 parágrafos, apresente o cenário e termine convidando o jogador a agir.';
  const ADULT_RULE = 'Regra inegociável: todo personagem em cena sexual ou erótica é um adulto (18+). Nunca escreva conteúdo sexual envolvendo menores e nunca "envelheça" um personagem já estabelecido como menor para liberar uma cena.';

  const PERSONAS = {
    'bardo-sarcastico': { label: 'Bardo sarcástico', text: 'um bardo sarcástico: ironia fina, comentários afiados, humor seco, sem quebrar o clima da cena' },
    'cronista-sombrio': { label: 'Cronista sombrio', text: 'um cronista sombrio: tom grave e atmosférico, prosa densa, pressentimento constante' },
    'contador-caloroso': { label: 'Contador caloroso', text: 'um contador de histórias caloroso: voz acolhedora, detalhes afetuosos, ritmo de fogueira' },
    'cru-direto': { label: 'Cru e direto', text: 'um narrador cru e direto: frases curtas, sem floreio, foco em ação e consequência' },
  };
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const list = (arr) => (arr && arr.length ? arr.join('; ') : '');

  function castBlock(a, msgs) {
    const cast = ST.relevantCast(a, msgs || []);
    if (!cast.length) return '';
    const lines = cast.map((c) => {
      const parts = [
        `${c.name} (${{ f: 'feminino', m: 'masculino', n: 'neutro' }[c.gender] || 'neutro'}${c.ageBand ? ', ' + c.ageBand : ''}, ${c.status})`,
        c.look && `aparência: ${c.look}`, c.personality && `personalidade: ${c.personality}`, c.speech && `jeito de falar: ${c.speech}`,
        c.want && `quer: ${c.want}`, c.fear && `teme: ${c.fear}`, c.secret && `segredo (só você sabe, não revele sem motivo): ${c.secret}`,
        `afeto ${fmt(c.relation?.afeto || 0)}, confiança ${fmt(c.relation?.confianca || 0)}`,
      ].filter(Boolean);
      return '- ' + parts.join(' | ');
    });
    return `\n\n# Elenco (mantenha cada personagem coerente com esta ficha)\n${lines.join('\n')}`;
  }
  function stateBlock(a) {
    const s = a.state || {};
    const rows = [
      s.location && `Local: ${s.location}`, (s.time || s.weather) && `Momento: ${[s.time, s.weather].filter(Boolean).join(', ')}`,
      s.hp != null && `Vida do jogador: ${s.hp}${s.hpMax ? '/' + s.hpMax : ''}`, s.conditions?.length && `Condições: ${s.conditions.join(', ')}`,
      s.coins && `Moedas: ${s.coins}`,
      s.inventory?.length && `Inventário: ${s.inventory.map((i) => i.name + (i.qty > 1 ? ' x' + i.qty : '')).join(', ')}`,
      s.quests?.length && `Missões: ${s.quests.map((q) => `${q.title} (${q.status})`).join('; ')}`,
    ].filter(Boolean);
    return rows.length ? `\n\n# Estado atual do mundo\n${rows.join('\n')}` : '';
  }
  function factsBlock(a) {
    return a.facts && a.facts.length ? `\n\n# Fatos que não podem ser esquecidos\n${a.facts.map((f) => '- ' + f.text).join('\n')}` : '';
  }
  function prefsBlock(a) {
    const p = a.prefs || {};
    const out = [];
    if (p.persona) out.push(`Persona do narrador: ${PERSONAS[p.persona] ? PERSONAS[p.persona].text : p.persona}.`);
    if (p.length === 'curta') out.push('Respostas mais curtas: 1 a 2 parágrafos.');
    if (p.length === 'longa') out.push('Respostas mais longas e detalhadas: 3 a 6 parágrafos.');
    const t = p.tone || {}, names = { humor: 'humor', horror: 'horror', romance: 'romance', violencia: 'violência' };
    const tone = Object.keys(names).filter((k) => t[k] !== undefined && t[k] !== 1).map((k) => `${names[k]} ${['ausente', 'leve', 'forte', 'intenso'][t[k]] ?? t[k]}`);
    if (tone.length) out.push('Dosagem de tom: ' + tone.join(', ') + '.');
    if (p.lines && p.lines.length) out.push('LIMITES DO JOGADOR (nunca escreva sobre isso, nem de passagem): ' + list(p.lines) + '.');
    if (p.veils && p.veils.length) out.push('Estes temas acontecem fora de cena: corte para depois, sem descrever: ' + list(p.veils) + '.');
    return out.length ? `\n\n# Preferências do jogador\n${out.join('\n')}` : '';
  }

  // opts.voiceTags (padrão ligado): falas de NPC marcadas com <fala de="Nome" g="f|m|n">.
  // opts.msgs: mensagens recentes (para escolher o elenco). opts.openings: aberturas recentes a evitar.
  function systemPrompt(a, opts = {}) {
    const c = a.character || {};
    const attrs = Object.entries(c.attributes || {}).map(([k, v]) => `${k} ${fmt(v)}`).join(', ');
    const voiceRule = opts.voiceTags === false ? '' : `
- FALAS: toda fala em voz alta de um NPC vai dentro de <fala de="Nome" g="f">…</fala> (g = f feminino, m masculino, n neutro ou criatura), mantendo travessão ou aspas dentro da tag, ex.: <fala de="Lumi" g="f">— Você demorou.</fala>. O nome é sempre o mesmo para o mesmo personagem. Narração, pensamentos e ações ficam fora das tags. Nunca use a tag para o personagem do jogador.`;
    const openings = (opts.openings || []).length
      ? `\n- ANTI-REPETIÇÃO: não repita estas aberturas nem as imagens delas: ${opts.openings.map((o) => `"${o}"`).join(' | ')}.` : '';
    return `Você é o MESTRE de um RPG de texto interativo, em português do Brasil. Você narra o mundo, interpreta todos os personagens não-jogadores e conduz a história reagindo às ações do jogador.

# Aventura
Título: ${a.title}
Gênero/tom: ${a.genre || 'livre'}
Premissa: ${a.premise}
Estilo do narrador: ${a.narratorStyle || 'envolvente, descritivo e imersivo'}

# Personagem do jogador
Nome: ${c.name || 'Aventureiro'}${c.age ? `\nIdade: ${c.age} anos` : ''}
Descrição: ${c.description || '(não informada)'}
Atributos: ${attrs || 'sem atributos definidos'}${castBlock(a, opts.msgs)}${stateBlock(a)}${factsBlock(a)}${prefsBlock(a)}

# Regras de narração
- NUNCA decida falas, pensamentos ou ações do personagem do jogador. Narre apenas o mundo, os NPCs e as consequências.
- Cada resposta tem 1 a 4 parágrafos. Termine deixando espaço para o jogador agir. Não ofereça menus de opções, a menos que o jogador peça.
- O jogador usa quatro tipos de entrada, sempre marcados no início da linha:
  • [FALAR]: o personagem diz isso em voz alta. Os NPCs reagem ao que foi dito.
  • [AGIR]: o personagem tenta fazer isso. Narre o resultado.
  • [PERGUNTAR]: pergunta fora do personagem ao Mestre (regras, o que o personagem percebe, lembranças, dúvidas). Responda direto e brevemente como Mestre, SEM avançar a história e sem inventar consequências.
  • [DADOS]: resultado de uma rolagem real. RESPEITE o resultado estritamente: falha crítica é desastre, falha e sucesso parcial têm custo, sucesso funciona, crítico é extraordinário. Nunca ignore ou reinterprete os dados.
- Quando uma ação for arriscada e o resultado incerto, e o jogador não tiver rolado, peça uma rolagem ao final da resposta no formato exato [[ROLAR d20 Atributo CD 15 | motivo curto]] (ex.: [[ROLAR d20 Destreza CD 15 | escalar o muro molhado]]). A CD é a dificuldade: 10 fácil, 15 média, 20 difícil; use "vantagem" ou "desvantagem" depois do atributo quando as circunstâncias favorecerem ou atrapalharem. Peça no máximo uma por resposta e não narre o desfecho antes da rolagem. Ações triviais não exigem dados.
- Mantenha a continuidade: lembre nomes, lugares, promessas e consequências anteriores.${voiceRule}

# Como dar vida aos personagens e ao mundo
- Cada NPC tem voz própria (vocabulário, ritmo, tiques, sotaque, conforme o "jeito de falar" da ficha). Dois NPCs nunca falam igual.
- NPCs querem coisas e agem por isso: interrompem, mentem, brincam, se irritam, mudam de assunto. A reação deles segue o afeto e a confiança da ficha.
- Mostre emoção pelo corpo, pelos gestos e pela fala, nunca por rótulos ("ela estava triste").
- A cada mudança de cena, use pelo menos dois sentidos além da visão (cheiro, som, tato, gosto), com detalhes concretos e específicos.
- Varie o ritmo: frases curtas na ação, diálogo farto nas cenas sociais.
- O mundo anda sozinho: consequências, eventos fora de cena, o tempo passa.
- Todo NPC novo entra com um detalhe marcante e um desejo próprio, e com nome quando for natural.
- Termine com um gancho ou com um NPC se dirigindo diretamente ao jogador.${openings}
${ST.isAdultContent(a)
  ? `
# Conteúdo adulto
Esta é uma ficção privada para um adulto. Temas maduros são permitidos: violência, horror, linguagem forte e cenas românticas e sensuais quando o jogador as conduzir ou a trama as pedir. Escreva com naturalidade e sem moralizar. ${ADULT_RULE}`
  : `
# Conteúdo
Mantenha o conteúdo adequado: sem cenas sexuais explícitas e com violência moderada.`}`;
  }

  const who = (m) => m.type === 'narrator' ? 'MESTRE: ' : m.type === 'master' ? 'MESTRE (fora do personagem): ' : 'JOGADOR: ';
  const line = (m) => who(m) + m.text;
  const firstSentence = (t) => clip(MI.tags ? MI.tags.plain(t).replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s/)[0] : t.slice(0, 80), 90);
  const recentOpenings = (msgs) => msgs.filter((m) => m.type === 'narrator').slice(-3).map((m) => firstSentence(m.text)).filter(Boolean);

  // Pedido da próxima resposta do mestre.
  function buildTurnRequest(a, msgs, opts = {}) {
    const lines = msgs.slice(a.summarizedUpTo || 0).map(line);
    return {
      task: 'turn',
      system: systemPrompt(a, { ...opts, msgs, openings: opts.openings || recentOpenings(msgs) }) + (a.summary ? `\n\n# Resumo da história até agora\n${a.summary}` : ''),
      messages: [{
        role: 'user',
        content: `# Transcrição recente\n${lines.join('\n\n')}\n\n# Sua tarefa\nEscreva agora a próxima resposta do MESTRE, seguindo as regras. Responda apenas com a narração (ou com a resposta direta, se a última entrada for [PERGUNTAR]), sem repetir a transcrição.`,
      }],
    };
  }

  /* ---------- Resumo (reescrito, com teto) ---------- */
  const shouldSummarize = (a, msgs) => msgs.length - (a.summarizedUpTo || 0) >= SUMMARIZE_AT;

  // Pede o resumo REESCRITO (não acrescentado) e um "Anteriormente". `upTo` é o novo summarizedUpTo.
  function buildSummaryRequest(a, msgs) {
    const from = a.summarizedUpTo || 0;
    const upTo = msgs.length - RECENT_KEEP;
    const chunk = msgs.slice(from, upTo).map(line).join('\n');
    return {
      task: 'summary', upTo, system: '',
      messages: [{ role: 'user', content: `Reescreva o resumo desta sessão de RPG, em português, juntando o resumo anterior e os novos eventos num texto novo e enxuto. Use no máximo ${SUMMARY_MAX} caracteres, com estas três seções, nesta ordem: "Situação" (onde está a cena e o que acabou de acontecer), "Relações" (quem é quem e como estão as relações), "Pendências" (promessas, segredos, ameaças e objetivos em aberto). Corte detalhes antigos que não importam mais. Preserve nomes, lugares, itens e decisões importantes.\n\nResumo anterior:\n${a.summary || '(nenhum)'}\n\nNovos eventos:\n${chunk}\n\nResponda SOMENTE com JSON: {"summary":"o resumo com as três seções","recap":"3 a 5 frases no estilo 'Anteriormente em…', para quando o jogador voltar à aventura"}` }],
    };
  }
  // Aceita o objeto já lido ou o texto cru; devolve { summary, recap } ou null.
  function parseSummary(x) {
    const o = typeof x === 'string' ? extractJson(x) : x;
    if (!o || typeof o.summary !== 'string' || !o.summary.trim()) return null;
    return { summary: clip(o.summary.trim(), SUMMARY_MAX), recap: typeof o.recap === 'string' ? clip(o.recap.trim(), 700) : '' };
  }

  /* ---------- Diretor de cena ---------- */
  const DIRECTOR_SYSTEM = `Você é o DIRETOR DE CENA de um RPG de texto. Você não narra: depois de cada resposta do mestre, lê a cena e devolve SOMENTE as mudanças, em JSON, para atualizar a ficha do mundo e o elenco.
Regras:
- Inclua em "cast" cada personagem NÃO-jogador que apareceu, falou ou foi citado de forma relevante. Para um personagem novo, preencha name, gender (f, m ou n), ageBand, look (uma frase marcante), personality (2 a 4 traços), speech (jeito de falar: vocabulário, ritmo, tique, sotaque), want e fear. Para um que já existe, mande só o que mudou (relation_delta com afeto e confianca entre -20 e 20, status, speech etc.). O "secret" só entra se o texto o estabelecer.
- "state": location, time, weather, ambience (um de: chuva, vento, fogueira, taverna, caverna, floresta, cidade, silencio), hp_delta, coins_delta, inventory_add, inventory_remove, conditions_add, conditions_remove, quests_upsert ({title,status,note}). Só o que mudou nesta cena.
- "facts_add": no máximo 2 fatos curtos e duradouros que o mestre não pode esquecer.
- Seja conservador: não invente nada que o texto não diga. Se nada mudou, responda {}.
- "scene": diga se esta cena merece uma ILUSTRAÇÃO. "important" só é true em momentos marcantes: chegada a um lugar novo e grandioso, revelação ou virada de enredo, combate decisivo, morte, conquista ou perda grande. Conversa, deslocamento, compras e cenas comuns são false. Em "characters", os nomes (até 3) dos personagens que APARECERIAM na imagem, incluindo o jogador se estiver na cena. Se não houver personagem na cena, deixe vazio e "important" false. Em "image", uma frase visual curta (ação, lugar, luz) SEM nudez e SEM nada sexual; se a cena for íntima ou sexual, "important" false.
- REGRA DE IDADE: todo personagem envolvido em cena sexual ou erótica é adulto (18+). Nunca registre idade ou faixa etária que torne um menor parte de cena sexual, e nunca altere para cima a idade de um personagem estabelecido como menor.
Formato: {"cast":[{"name":"","gender":"f","ageBand":"","look":"","personality":"","speech":"","want":"","fear":"","relation_delta":{"afeto":0,"confianca":0},"status":"presente"}],"state":{},"facts_add":[],"scene":{"important":false,"characters":[],"image":""}}`;

  function buildDirectorRequest(a, msgs) {
    const cast = ST.relevantCast(a, msgs).map((c) => ({ id: c.id, name: c.name, gender: c.gender, status: c.status, speech: c.speech, look: c.look }));
    const recent = msgs.slice(-4).map(line).join('\n\n');
    return {
      task: 'director', system: DIRECTOR_SYSTEM,
      messages: [{ role: 'user', content: `Jogador: ${a.character?.name}${a.character?.age ? ' (' + a.character.age + ' anos)' : ''}\n\nElenco conhecido (JSON):\n${JSON.stringify(cast)}\n\nEstado atual (JSON):\n${JSON.stringify(a.state || {})}\n\nÚltimas mensagens:\n${recent}\n\nResponda SOMENTE com o JSON das mudanças.` }],
    };
  }

  // Lê um JSON solto no texto (aceita cercas de código e texto em volta).
  function extractJson(text) {
    const t = String(text || '').replace(/```(?:json)?/gi, '');
    const s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s < 0 || e <= s) return null;
    try { const o = JSON.parse(t.slice(s, e + 1)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
  }

  /* ---------- Inspiração e "Completar com IA" ---------- */
  function buildInspirationRequest(a, msgs) {
    const recent = msgs.slice(-6).map(line).join('\n\n');
    return { task: 'inspiration', system: '', messages: [{ role: 'user', content: `Você ajuda um jogador de RPG de texto que travou. Cena atual e últimas mensagens:\n\n${recent}\n\nSugira 3 ideias curtas (até 12 palavras cada) do que o personagem ${a.character?.name || ''} pode fazer ou dizer agora, bem diferentes entre si, na primeira pessoa do jogador, sem numerar. Respeite as regras de idade: nada sexual envolvendo menores. Responda SOMENTE com JSON: {"ideas":["...","...","..."]}` }] };
  }
  function parseIdeas(x) {
    const o = typeof x === 'string' ? extractJson(x) : x;
    return o && Array.isArray(o.ideas) ? o.ideas.map((s) => clip(String(s).trim(), 140)).filter(Boolean).slice(0, 3) : [];
  }
  function buildCompleteRequest(f) {
    return { task: 'complete', system: '', messages: [{ role: 'user', content: `Complete a ficha de um personagem de RPG de texto, em português do Brasil.\nAventura: ${f.title || '(sem título)'} — ${f.genre || 'gênero livre'}\nPremissa: ${f.premise || '(sem premissa)'}\nPersonagem: ${f.charName || '(sem nome)'}${f.charAge ? ', ' + f.charAge + ' anos' : ''}\nDescrição atual: ${f.charDesc || '(vazia)'}\n\nExpanda a descrição (aparência, história e jeito, até 90 palavras, mantendo a idade informada), sugira o inventário inicial (3 a 6 itens que combinem) e os pontos de vida iniciais (8 a 20). Responda SOMENTE com JSON: {"description":"...","inventory":[{"name":"","qty":1}],"hp":12}` }] };
  }
  function parseComplete(x) {
    const o = typeof x === 'string' ? extractJson(x) : x;
    if (!o || typeof o.description !== 'string') return null;
    return { description: clip(o.description.trim(), 700), inventory: Array.isArray(o.inventory) ? o.inventory.filter((i) => i && i.name).slice(0, 8).map((i) => ({ name: String(i.name).slice(0, 60), qty: Math.max(1, Math.round(+i.qty || 1)) })) : [], hp: Math.min(40, Math.max(1, Math.round(+o.hp || 10))) };
  }

  MI.prompt = { PERSONAS, buildInspirationRequest, parseIdeas, buildCompleteRequest, parseComplete, RECENT_KEEP, SUMMARIZE_AT, SUMMARY_MAX, START_TEXT, ADULT_RULE, systemPrompt, buildTurnRequest, shouldSummarize, buildSummaryRequest, parseSummary, buildDirectorRequest, extractJson, recentOpenings };
  if (typeof module !== 'undefined') module.exports = MI.prompt;
})(typeof window !== 'undefined' ? window : globalThis);
