// Marcas que o mestre escreve no texto: pedido de rolagem e falas femininas (voz).
//   [[ROLAR d20 Destreza | escalar o muro]]   -> botão de rolagem
//   <f>— Quem é você?</f>                     -> fala de personagem feminina
(function (root) {
  const MI = (root.MI = root.MI || {});
  const ROLL_SRC = '\\[\\[ROLAR\\s+d(\\d+)\\s*([^|\\]]*)\\|?\\s*([^\\]]*)\\]\\]';
  const ROLL_RE = new RegExp(ROLL_SRC, 'i');
  const ROLL_RE_G = new RegExp(ROLL_SRC, 'gi');

  // Pedido de rolagem no texto, ou null. `attrs` é a lista de atributos válidos.
  function parseRoll(text, attrs) {
    const m = text.match(ROLL_RE);
    if (!m) return null;
    const hint = m[2].toLowerCase();
    const attribute = (attrs || []).find((a) => hint.includes(a.toLowerCase().slice(0, 4))) || '';
    return { sides: +m[1], attribute, reason: m[3].trim() };
  }

  const stripRoll = (text) => text.replace(ROLL_RE, '').trimEnd();

  // Quebra o texto em pedaços: narração e falas femininas (<f>…</f>), já sem o pedido de rolagem.
  function parse(text) {
    const clean = stripRoll(text);
    const out = [];
    const re = /<f>([\s\S]*?)<\/f>/gi;
    let last = 0, m;
    while ((m = re.exec(clean))) {
      if (m.index > last) out.push({ kind: 'text', text: clean.slice(last, m.index) });
      out.push({ kind: 'fem', text: m[1] });
      last = re.lastIndex;
    }
    if (last < clean.length) out.push({ kind: 'text', text: clean.slice(last).replace(/<\/?f>/gi, '') });
    return out;
  }

  // Texto puro, sem nenhuma marca.
  const plain = (text) => stripRoll(text).replace(/<\/?f>/gi, '');

  // Texto parcial durante o streaming: esconde marcas completas e o começo de uma marca ainda incompleta.
  function liveClean(acc) {
    return acc
      .replace(ROLL_RE_G, '')
      .replace(/\[\[ROLAR[^\]]*$/i, '')
      .replace(/<\/?f>/gi, '')
      .replace(/<\/?f?$/i, '');
  }

  MI.tags = { parseRoll, stripRoll, parse, plain, liveClean };
  if (typeof module !== 'undefined') module.exports = MI.tags;
})(typeof window !== 'undefined' ? window : globalThis);
