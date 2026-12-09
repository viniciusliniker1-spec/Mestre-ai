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

  // Faixas do d20 (um dado só): 20 crítico, 1 falha crítica, >=15 sucesso, >=10 parcial, resto falha.
  function tierFor(sides, count, rolls, total) {
    if (sides !== 20 || count !== 1) return null;
    const r = rolls[0];
    return r === 20 ? 'crítico' : r === 1 ? 'falha crítica' : total >= 15 ? 'sucesso' : total >= 10 ? 'sucesso parcial' : 'falha';
  }

  function rollDice(sides = 20, count = 1, modifier = 0, rng = defaultRng) {
    const rolls = Array.from({ length: count }, () => rng(1, sides));
    const total = rolls.reduce((a, b) => a + b, 0) + modifier;
    return { sides, count, rolls, modifier, total, tier: tierFor(sides, count, rolls, total) };
  }

  const diceText = (d, reason) =>
    `🎲 ${d.count}d${d.sides}${d.modifier ? fmt(d.modifier) : ''}${reason ? ` (${reason})` : ''}: [${d.rolls.join(', ')}]${d.modifier ? ` ${d.modifier > 0 ? '+' : '-'} ${Math.abs(d.modifier)}` : ''} = ${d.total}${d.tier ? ' — ' + d.tier.toUpperCase() : ''}`;

  const modifierFor = (character, attribute) => Number(character?.attributes?.[attribute] ?? 0);
  const clampSides = (s) => (SIDES.includes(s) ? s : 20);
  const clampCount = (c) => Math.min(Math.max(c || 1, 1), 10);

  MI.dice = { ATTRS, SIDES, fmt, rollDice, diceText, tierFor, modifierFor, clampSides, clampCount };
  if (typeof module !== 'undefined') module.exports = MI.dice;
})(typeof window !== 'undefined' ? window : globalThis);
