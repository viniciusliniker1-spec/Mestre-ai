// Prompts do mestre. Devolve { system, messages, task }; cada plataforma monta o envio ao seu jeito.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const fmt = (n) => (n >= 0 ? '+' : '') + n;
  const RECENT_KEEP = 20;   // mensagens recentes mantidas literalmente no contexto
  const SUMMARIZE_AT = 36;  // ao acumular isso desde o último resumo, as mais antigas viram resumo
  const START_TEXT = '[INÍCIO] Comece a aventura: descreva a cena de abertura em 2 a 3 parágrafos, apresente o cenário e termine convidando o jogador a agir.';

  // opts.voiceTags: pede ao mestre para marcar falas femininas com <f>…</f> (voz alternada no PWA).
  function systemPrompt(a, opts = {}) {
    const c = a.character || {};
    const attrs = Object.entries(c.attributes || {}).map(([k, v]) => `${k} ${fmt(v)}`).join(', ');
    const voiceRule = opts.voiceTags
      ? '\n- VOZES: sempre que um personagem FEMININO (NPC) falar em voz alta, coloque a fala inteira entre as tags <f> e </f>, mantendo travessão ou aspas dentro da tag (ex.: <f>— Quem é você?</f>). Falas de personagens masculinos e todo o texto de narração ficam SEM tag. Nunca use essas tags para o personagem do jogador.'
      : '';
    return `Você é o MESTRE de um RPG de texto interativo, em português do Brasil. Você narra o mundo, interpreta todos os personagens não-jogadores e conduz a história reagindo às ações do jogador.

# Aventura
Título: ${a.title}
Gênero/tom: ${a.genre || 'livre'}
Premissa: ${a.premise}
Estilo do narrador: ${a.narratorStyle || 'envolvente, descritivo e imersivo'}

# Personagem do jogador
Nome: ${c.name || 'Aventureiro'}
Descrição: ${c.description || '(não informada)'}
Atributos: ${attrs || 'sem atributos definidos'}

# Regras de narração
- NUNCA decida falas, pensamentos ou ações do personagem do jogador. Narre apenas o mundo, os NPCs e as consequências.
- Cada resposta tem 1 a 4 parágrafos. Termine deixando espaço para o jogador agir. Não ofereça menus de opções, a menos que o jogador peça.
- O jogador usa quatro tipos de entrada, sempre marcados no início da linha:
  • [FALAR]: o personagem diz isso em voz alta. Os NPCs reagem ao que foi dito.
  • [AGIR]: o personagem tenta fazer isso. Narre o resultado.
  • [PERGUNTAR]: pergunta fora do personagem ao Mestre (regras, o que o personagem percebe, lembranças, dúvidas). Responda direto e brevemente como Mestre, SEM avançar a história e sem inventar consequências.
  • [DADOS]: resultado de uma rolagem real. RESPEITE o resultado estritamente: falha crítica é desastre, falha e sucesso parcial têm custo, sucesso funciona, crítico é extraordinário. Nunca ignore ou reinterprete os dados.
- Quando uma ação for arriscada e o resultado incerto, e o jogador não tiver rolado, peça uma rolagem ao final da resposta no formato exato [[ROLAR d20 Atributo | motivo curto]] (ex.: [[ROLAR d20 Destreza | escalar o muro molhado]]). Peça no máximo uma por resposta e não narre o desfecho antes da rolagem. Ações triviais não exigem dados.
- Mantenha a continuidade: lembre nomes, lugares, promessas e consequências anteriores.${voiceRule}
${a.mature
  ? `
# Conteúdo adulto
Esta é uma ficção privada para um adulto. Temas maduros são permitidos: violência, horror, linguagem forte e cenas românticas e sensuais quando o jogador as conduzir ou a trama as pedir. Escreva com naturalidade e sem moralizar. Regra inegociável: todo personagem em cena sexual ou erótica é um adulto (18+); nunca escreva conteúdo sexual envolvendo menores.`
  : `
# Conteúdo
Mantenha o conteúdo adequado: sem cenas sexuais explícitas e com violência moderada.`}`;
  }

  const who = (m) => m.type === 'narrator' ? 'MESTRE: ' : m.type === 'master' ? 'MESTRE (fora do personagem): ' : 'JOGADOR: ';
  const line = (m) => who(m) + m.text;

  // Pedido da próxima resposta do mestre.
  function buildTurnRequest(a, msgs, opts = {}) {
    const lines = msgs.slice(a.summarizedUpTo || 0).map(line);
    return {
      task: 'turn',
      system: systemPrompt(a, opts) + (a.summary ? `\n\n# Resumo da história até agora\n${a.summary}` : ''),
      messages: [{
        role: 'user',
        content: `# Transcrição recente\n${lines.join('\n\n')}\n\n# Sua tarefa\nEscreva agora a próxima resposta do MESTRE, seguindo as regras. Responda apenas com a narração (ou com a resposta direta, se a última entrada for [PERGUNTAR]), sem repetir a transcrição.`,
      }],
    };
  }

  const shouldSummarize = (a, msgs) => msgs.length - (a.summarizedUpTo || 0) >= SUMMARIZE_AT;

  // Pedido de resumo. `upTo` é o novo valor de summarizedUpTo se o resumo der certo.
  function buildSummaryRequest(a, msgs) {
    const from = a.summarizedUpTo || 0;
    const upTo = msgs.length - RECENT_KEEP;
    const chunk = msgs.slice(from, upTo).map(line).join('\n');
    return {
      task: 'summary', upTo, system: '',
      messages: [{ role: 'user', content: `Resuma esta sessão de RPG de forma densa e fiel, em português, preservando nomes, lugares, relações, itens, promessas, segredos, ferimentos, decisões e o estado atual da cena. Sem enfeites, no máximo 400 palavras.\n\nResumo anterior:\n${a.summary || '(nenhum)'}\n\nNovos eventos:\n${chunk}` }],
    };
  }

  MI.prompt = { RECENT_KEEP, SUMMARIZE_AT, START_TEXT, systemPrompt, buildTurnRequest, buildSummaryRequest, shouldSummarize };
  if (typeof module !== 'undefined') module.exports = MI.prompt;
})(typeof window !== 'undefined' ? window : globalThis);
