// Marcas que o mestre escreve no texto: pedido de rolagem e falas de personagens.
//   [[ROLAR d20 Destreza | escalar o muro]]            -> botão de rolagem
//   <fala de="Lumi" g="f">— Quem é você?</fala>       -> fala de NPC (g = f, m ou n)
//   <f>— Quem é você?</f>                              -> legado: fala feminina sem nome
(function (root) {
  const MI = (root.MI = root.MI || {});
  const ROLL_SRC = '\\[\\[ROLAR\\s+d(\\d+)\\s*([^|\\]]*)\\|?\\s*([^\\]]*)\\]\\]';
  const ROLL_RE = new RegExp(ROLL_SRC, 'i');
  const ROLL_RE_G = new RegExp(ROLL_SRC, 'gi');
  const TAG_RE_G = /<fala\b([^>]*)>([\s\S]*?)<\/fala>|<f>([\s\S]*?)<\/f>/gi;
  const ANY_TAG_G = /<\/?fala\b[^>]*>|<\/?f>/gi;
  const PARTIAL_TAG = /<\/?(?:f(?:a(?:l(?:a(?:\s[^>]*)?)?)?)?)?$/i;

  // Pedido de rolagem no texto, ou null. `attrs` é a lista de atributos válidos.
  function parseRoll(text, attrs) {
    const m = text.match(ROLL_RE);
    if (!m) return null;
    const hint = m[2].toLowerCase();
    const attribute = (attrs || []).find((a) => hint.includes(a.toLowerCase().slice(0, 4))) || '';
    const cd = hint.match(/\bcd\s*(\d{1,2})/);
    const adv = /desvantagem/.test(hint) ? 'desvantagem' : /vantagem/.test(hint) ? 'vantagem' : '';
    const out = { sides: +m[1], attribute, reason: m[3].trim() };
    if (cd) out.dc = +cd[1];
    if (adv) out.adv = adv;
    return out;
  }

  const stripRoll = (text) => text.replace(ROLL_RE, '').trimEnd();
  const attr = (s, name) => { const m = s.match(new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i')); return m ? m[1].trim() : ''; };
  const gender = (g) => { g = String(g || '').toLowerCase(); return g === 'f' || g === 'm' ? g : 'n'; };

  // Quebra o texto em pedaços já sem o pedido de rolagem:
  // { kind: 'text', text } ou { kind: 'speech', text, who, g }
  function parse(text) {
    const clean = stripRoll(text);
    const out = [];
    let last = 0, m;
    TAG_RE_G.lastIndex = 0;
    while ((m = TAG_RE_G.exec(clean))) {
      if (m.index > last) out.push({ kind: 'text', text: clean.slice(last, m.index) });
      if (m[2] !== undefined) out.push({ kind: 'speech', text: m[2], who: attr(m[1], 'de'), g: gender(attr(m[1], 'g')) });
      else out.push({ kind: 'speech', text: m[3], who: '', g: 'f' });
      last = TAG_RE_G.lastIndex;
    }
    if (last < clean.length) out.push({ kind: 'text', text: clean.slice(last).replace(ANY_TAG_G, '') });
    return out;
  }

  // Texto puro, sem nenhuma marca.
  const plain = (text) => stripRoll(text).replace(ANY_TAG_G, '');

  // Texto parcial durante o streaming: esconde marcas completas e o começo de uma marca incompleta.
  function liveClean(acc) {
    return acc.replace(ROLL_RE_G, '').replace(/\[\[ROLAR[^\]]*$/i, '').replace(ANY_TAG_G, '').replace(PARTIAL_TAG, '');
  }

  MI.tags = { parseRoll, stripRoll, parse, plain, liveClean };
  if (typeof module !== 'undefined') module.exports = MI.tags;
})(typeof window !== 'undefined' ? window : globalThis);
