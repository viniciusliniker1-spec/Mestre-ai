// Regras de um turno: que mensagens a jogada gera, onde desfazer e o texto dos erros.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const D = root.MI.dice || (typeof require !== 'undefined' ? require('./dice.js') : null);
  const P = root.MI.prompt || (typeof require !== 'undefined' ? require('./prompt.js') : null);

  // o = { mode: 'say'|'act'|'ask'|'roll', text, attribute, sides, count, modifier, reason, autoStart }
  // Devolve as mensagens do turno (sem i/t), na ordem. `rng` é opcional (testes).
  function entriesFor(adv, o, rng) {
    const name = adv.character.name;
    if (o.mode === 'regen') return [];
    if (o.autoStart) return [{ type: 'player', mode: 'start', hidden: true, text: P.START_TEXT }];
    if (o.mode === 'say') return [{ type: 'player', mode: 'say', text: `[FALAR] ${name}: "${o.text}"`, display: o.text }];
    if (o.mode === 'ask') return [{ type: 'player', mode: 'ask', text: `[PERGUNTAR] ${o.text}`, display: o.text }];
    const diceEntry = (d, label) => ({ type: 'dice', mode: 'roll', text: '[DADOS] ' + D.diceText(d, label), display: D.diceText(d, label), dice: d });
    if (o.mode === 'act') {
      const out = [{ type: 'player', mode: 'act', text: `[AGIR] ${o.text}`, display: o.text }];
      if (o.attribute) out.push(diceEntry(D.rollDice(20, 1, D.modifierFor(adv.character, o.attribute), rng, { adv: o.adv, dc: o.dc }), o.attribute));
      return out;
    }
    if (o.mode === 'roll') {
      const sides = D.clampSides(o.sides), count = D.clampCount(o.count);
      const mod = (o.modifier || 0) + (o.attribute ? D.modifierFor(adv.character, o.attribute) : 0);
      const label = [o.attribute, o.reason].filter(Boolean).join(' · ');
      return [diceEntry(D.rollDice(sides, count, mod, rng, { adv: o.adv, dc: o.dc }), label)];
    }
    return [];
  }

  // Quantas mensagens ficam depois de desfazer a última jogada.
  function undoKeep(msgs, summarizedUpTo) {
    const isMaster = (m) => m.type === 'narrator' || m.type === 'master';
    let i = msgs.length - 1;
    while (i >= 0 && isMaster(msgs[i])) i--;
    while (i >= 0 && !isMaster(msgs[i])) i--;
    return Math.max(i + 1, summarizedUpTo || 0);
  }

  const ERROR_COPY = {
    not_granted: 'Você não autorizou o uso do Claude nesta página. Recarregue e permita para jogar.',
    rate_limited: 'Limite de uso atingido. Espere um pouco e envie de novo.',
    refused: 'O narrador recusou essa entrada. Reescreva a jogada de outro jeito e tente de novo.',
    session_expired: 'Sua sessão expirou. Entre de novo e recarregue a página.',
    sampling_disabled: 'O Claude não está disponível nesta conta.',
    empty_completion: 'O narrador não respondeu. Tente reformular a jogada.',
  };
  const DEFAULT_ERROR = 'Falha ao falar com o narrador. Sua jogada foi devolvida; tente enviar de novo.';
  const errorCopy = (code) => ERROR_COPY[code] || DEFAULT_ERROR;

  MI.turn = { entriesFor, undoKeep, errorCopy };
  if (typeof module !== 'undefined') module.exports = MI.turn;
})(typeof window !== 'undefined' ? window : globalThis);
