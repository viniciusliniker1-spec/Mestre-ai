// Dados e atributos. Lógica pura: roda no navegador e no Node (testes).
(function (root) {
  const MI = (root.MI = root.MI || {});
  const ATTRS = ['Força', 'Destreza', 'Inteligência', 'Sabedoria', 'Carisma'];
  const SIDES = [4, 6, 8, 10, 12, 20, 100];
  const fmt = (n) => (n >= 0 ? '+' : '') + n;

  function defaultRng(min, max) {
    const r = new Uint32Array(1);
    root.crypto.getRandomValues(r);
    return min + (r[0] % (max - min + 1));
  }

  // Faixas do d20 (um dado só): 20 crítico, 1 falha crítica. Sem CD: >=15 sucesso, >=10 parcial, resto falha.
  // Com CD: >=CD sucesso, até 5 abaixo parcial, resto falha (a tabela padrão é a CD 15).
  function tierFor(sides, count, rolls, total, dc) {
    if (sides !== 20 || count !== 1) return null;
    const r = rolls[0], cd = dc || 15;
    return r === 20 ? 'crítico' : r === 1 ? 'falha crítica' : total >= cd ? 'sucesso' : total >= cd - 5 ? 'sucesso parcial' : 'falha';
  }

  // extra.adv: 'vantagem' | 'desvantagem' (só d20 simples: rola dois e fica o maior ou o menor). extra.dc: dificuldade.
  function rollDice(sides = 20, count = 1, modifier = 0, rng = defaultRng, extra = {}) {
    const single = sides === 20 && count === 1;
    const adv = single && (extra.adv === 'vantagem' || extra.adv === 'desvantagem') ? extra.adv : '';
    const dc = single && extra.dc > 0 ? Math.round(extra.dc) : 0;
    let rolls, all;
    if (adv) {
      all = [rng(1, 20), rng(1, 20)];
      rolls = [adv === 'vantagem' ? Math.max(...all) : Math.min(...all)];
    } else rolls = Array.from({ length: count }, () => rng(1, sides));
    const total = rolls.reduce((a, b) => a + b, 0) + modifier;
    const d = { sides, count, rolls, modifier, total, tier: tierFor(sides, count, rolls, total, dc) };
    if (adv) { d.adv = adv; d.all = all; }
    if (dc) d.dc = dc;
    return d;
  }

  const diceText = (d, reason) =>
    `🎲 ${d.count}d${d.sides}${d.modifier ? fmt(d.modifier) : ''}${d.adv ? ' com ' + d.adv : ''}${reason ? ` (${reason})` : ''}: [${d.adv ? d.all.join(', ') + ' → ' + d.rolls[0] : d.rolls.join(', ')}]${d.modifier ? ` ${d.modifier > 0 ? '+' : '-'} ${Math.abs(d.modifier)}` : ''} = ${d.total}${d.dc ? ` vs CD ${d.dc}` : ''}${d.tier ? ' — ' + d.tier.toUpperCase() : ''}`;

  // Efeito visual do resultado: brilho no crítico, tremor na falha crítica.
  const diceClass = (d) => (d && d.tier === 'crítico' ? 'crit' : d && d.tier === 'falha crítica' ? 'fumble' : '');

  const modifierFor = (character, attribute) => Number(character?.attributes?.[attribute] ?? 0);
  const clampSides = (s) => (SIDES.includes(s) ? s : 20);
  const clampCount = (c) => Math.min(Math.max(c || 1, 1), 10);

  MI.dice = { ATTRS, SIDES, fmt, rollDice, diceText, diceClass, tierFor, modifierFor, clampSides, clampCount };
  if (typeof module !== 'undefined') module.exports = MI.dice;
})(typeof window !== 'undefined' ? window : globalThis);
