// Testes da lógica pura. Rodar: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../src/core/dice.js');
const T = require('../src/core/tags.js');
const S = require('../src/core/speech.js');
const P = require('../src/core/prompt.js');
const U = require('../src/core/turn.js');
const St = require('../src/core/state.js');
const B = require('../src/core/backup.js');

const ROOT = path.join(__dirname, '..');
const adv = (extra = {}) => ({
  id: 'a1', title: 'Glendor', genre: 'Fantasia medieval', premise: 'Um camponês sonha com a glória.',
  narratorStyle: 'Sarcástico', mature: true, summary: '', summarizedUpTo: 0,
  character: { name: 'Adam', description: 'Loiro e esperto', attributes: { Força: 3, Destreza: 5, Inteligência: 5, Sabedoria: 1, Carisma: 5 } },
  ...extra,
});
const fixed = (...vals) => { let i = 0; return () => vals[i++ % vals.length]; };

test('d20: faixas de resultado', () => {
  const r = (roll, mod = 0) => D.rollDice(20, 1, mod, fixed(roll)).tier;
  assert.equal(r(20), 'crítico');
  assert.equal(r(1), 'falha crítica');
  assert.equal(r(15), 'sucesso');
  assert.equal(r(10), 'sucesso parcial');
  assert.equal(r(9), 'falha');
  assert.equal(r(12, 3), 'sucesso');          // 12 + 3 = 15
  assert.equal(r(1, 5), 'falha crítica');     // o 1 natural vale mais que o modificador
  assert.equal(D.rollDice(6, 2, 0, fixed(3, 4)).tier, null); // só d20 simples tem faixa
});

test('dados: soma, texto e limites', () => {
  const d = D.rollDice(6, 3, 2, fixed(1, 2, 3));
  assert.deepEqual(d.rolls, [1, 2, 3]);
  assert.equal(d.total, 8);
  assert.equal(D.diceText(d, 'chute'), '🎲 3d6+2 (chute): [1, 2, 3] + 2 = 8');
  assert.equal(D.diceText(D.rollDice(20, 1, -2, fixed(11)), 'Força'), '🎲 1d20-2 (Força): [11] - 2 = 9 — FALHA');
  assert.equal(D.diceText(D.rollDice(20, 1, 0, fixed(11)), 'Força'), '🎲 1d20 (Força): [11] = 11 — SUCESSO PARCIAL');
  assert.equal(D.clampSides(7), 20);
  assert.equal(D.clampSides(100), 100);
  assert.equal(D.clampCount(99), 10);
  assert.equal(D.clampCount(0), 1);
  for (let i = 0; i < 200; i++) { const v = D.rollDice(20).rolls[0]; assert.ok(v >= 1 && v <= 20); }
});

test('tags: pedido de rolagem', () => {
  const t = 'A parede é lisa.\n\n[[ROLAR d20 Destreza | escalar o muro molhado]]';
  assert.deepEqual(T.parseRoll(t, D.ATTRS), { sides: 20, attribute: 'Destreza', reason: 'escalar o muro molhado' });
  assert.equal(T.stripRoll(t), 'A parede é lisa.');
  assert.equal(T.parseRoll('sem pedido', D.ATTRS), null);
  assert.equal(T.parseRoll('[[ROLAR d12 | sorte]]', D.ATTRS).attribute, '');
  assert.equal(T.parseRoll('[[ROLAR d20 Inteligencia | decifrar]]', D.ATTRS).attribute, 'Inteligência');
});

test('tags: falas femininas e texto puro', () => {
  const parts = T.parse('Ela sorri.\n<f>— Você demorou.</f>\nO vento sopra.');
  assert.deepEqual(parts.map((p) => p.kind), ['text', 'fem', 'text']);
  assert.equal(parts[1].text, '— Você demorou.');
  assert.equal(T.plain('A <f>oi</f> B [[ROLAR d20 Força | x]]'), 'A oi B');
  assert.deepEqual(T.parse('só narração').map((p) => p.kind), ['text']);
});

test('tags: texto parcial durante o streaming', () => {
  assert.equal(T.liveClean('Olá <f>— oi</f> e [[ROLAR d20 Força | su'), 'Olá — oi e ');
  assert.equal(T.liveClean('Olá <'), 'Olá ');
  assert.equal(T.liveClean('Olá </f'), 'Olá ');
  assert.equal(T.liveClean('a < b'), 'a < b');
});

test('voz: trechos por voz, divisão e junção', () => {
  const segs = S.segments('Narração um.\n\nNarração dois.\n<f>— Fala dela.</f>\nVolta o narrador.');
  assert.deepEqual(segs.map((s) => s.voice), ['narrator', 'narrator', 'female', 'narrator']);
  const merged = S.segments('Um.\n\nDois.\n<f>Ela.</f>\nTrês.', { merge: true });
  assert.deepEqual(merged.map((s) => [s.voice, s.text]), [['narrator', 'Um.\n\nDois.'], ['female', 'Ela.'], ['narrator', 'Três.']]);
  const big = S.segments(('Frase longa de teste. ').repeat(300), { maxChars: 500 });
  assert.ok(big.length > 5 && big.every((s) => s.text.length <= 500));
  assert.equal(S.segments('x\n'.repeat(300), { limit: 100 }).length, 100);
  assert.equal(S.segments('[[ROLAR d20 Força | x]]').length, 0);
});

// Paridade com a v3: o prompt antigo é extraído do próprio artefato v3 e comparado.
function legacyPrompt() {
  const src = fs.readFileSync(path.join(ROOT, 'backup/artifact-v3.html'), 'utf8');
  const start = src.indexOf('function systemPrompt(a) {');
  const end = src.indexOf('async function maybeSummarize');
  assert.ok(start > 0 && end > start);
  return new Function('fmt', `${src.slice(start, end)}; return { systemPrompt, buildPrompt };`)((n) => (n >= 0 ? '+' : '') + n);
}
const join = (req) => [req.system, ...req.messages.map((m) => m.content)].filter(Boolean).join('\n\n');

test('prompt: idêntico ao da v3 (com e sem resumo, adulto e livre)', { skip: !fs.existsSync(path.join(ROOT, 'backup/artifact-v3.html')) }, () => {
  const L = legacyPrompt();
  const msgs = [
    { type: 'player', text: '[INÍCIO] x', hidden: true }, { type: 'narrator', text: 'Cena.' },
    { type: 'player', text: '[FALAR] Adam: "oi"' }, { type: 'dice', text: '[DADOS] 🎲 1d20: [12] = 12 — SUCESSO PARCIAL' },
    { type: 'master', text: 'Resposta fora do personagem.' },
  ];
  for (const a of [adv(), adv({ mature: false }), adv({ summary: 'Resumo longo.', summarizedUpTo: 2 })]) {
    assert.equal(join(P.buildTurnRequest(a, msgs)), L.buildPrompt(a, msgs));
  }
});

test('prompt: regra de voz só quando pedida; regra de idade sempre presente nas aventuras adultas', () => {
  assert.ok(!P.systemPrompt(adv()).includes('<f>'));
  assert.ok(P.systemPrompt(adv(), { voiceTags: true }).includes('<f>'));
  assert.ok(P.systemPrompt(adv()).includes('nunca escreva conteúdo sexual envolvendo menores'));
  assert.ok(!P.systemPrompt(adv({ mature: false })).includes('Conteúdo adulto'));
});

test('resumo: quando acionar e o que pedir', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ i, type: i % 2 ? 'narrator' : 'player', text: `m${i}` }));
  assert.equal(P.shouldSummarize(adv(), mk(35)), false);
  assert.equal(P.shouldSummarize(adv(), mk(36)), true);
  assert.equal(P.shouldSummarize(adv({ summarizedUpTo: 40 }), mk(60)), false);
  const req = P.buildSummaryRequest(adv({ summary: 'antes' }), mk(40));
  assert.equal(req.upTo, 20);
  assert.ok(req.messages[0].content.includes('Resumo anterior:\nantes'));
  assert.ok(req.messages[0].content.includes('JOGADOR: m0') && req.messages[0].content.includes('MESTRE: m19') && !req.messages[0].content.includes('m20'));
});

test('turno: mensagens geradas por cada modo', () => {
  const a = adv();
  const say = U.entriesFor(a, { mode: 'say', text: 'olá' });
  assert.deepEqual(say.map((m) => m.text), ['[FALAR] Adam: "olá"']);
  const act = U.entriesFor(a, { mode: 'act', text: 'pulo', attribute: 'Destreza' }, fixed(10));
  assert.equal(act.length, 2);
  assert.equal(act[1].type, 'dice');
  assert.equal(act[1].dice.total, 15);           // 10 + Destreza 5
  assert.ok(act[1].text.startsWith('[DADOS] 🎲 1d20+5 (Destreza)'));
  assert.equal(U.entriesFor(a, { mode: 'act', text: 'pulo' }).length, 1);
  assert.equal(U.entriesFor(a, { mode: 'ask', text: 'o que vejo?' })[0].text, '[PERGUNTAR] o que vejo?');
  const roll = U.entriesFor(a, { mode: 'roll', sides: 6, count: 2, modifier: 1, attribute: 'Força', reason: 'teste' }, fixed(2, 3));
  assert.equal(roll[0].dice.total, 2 + 3 + 1 + 3);  // dados + modificador + Força 3
  assert.equal(U.entriesFor(a, { autoStart: true })[0].hidden, true);
});

test('desfazer: volta até antes da última jogada', () => {
  const m = (type) => ({ type });
  const msgs = [m('player'), m('narrator'), m('player'), m('dice'), m('narrator'), m('player'), m('master')];
  assert.equal(U.undoKeep(msgs, 0), 5);
  assert.equal(U.undoKeep(msgs.slice(0, 5), 0), 2);
  assert.equal(U.undoKeep(msgs.slice(0, 2), 0), 0);
  assert.equal(U.undoKeep(msgs.slice(0, 5), 4), 4);  // nunca desfaz o que já virou resumo
  assert.ok(U.errorCopy('refused').includes('recusou'));
  assert.ok(U.errorCopy('xyz').includes('Falha'));
});

test('estado: valores padrão e criação', () => {
  const a = St.withDefaults({ id: 'x', title: 't', premise: 'p', character: { name: 'N' } });
  assert.equal(a.summary, '');
  assert.equal(a.summarizedUpTo, 0);
  assert.deepEqual(a.character.attributes, {});
  assert.equal(St.withDefaults({ ...adv(), mature: undefined }).mature, false);
  const n = St.newAdventure({ title: ' T ', premise: 'P', charName: 'Kai', attrs: { Força: 99, Destreza: -9, Carisma: 2 }, mature: true }, 'id1', 123);
  assert.equal(n.title, 'T');
  assert.deepEqual(n.character.attributes, { Força: 5, Destreza: -2, Inteligência: 0, Sabedoria: 0, Carisma: 2 });
  assert.equal(n.createdAt, 123);
});

test('backup: ida e volta e validação', () => {
  const items = [{ adv: adv(), messages: [{ i: 1, type: 'narrator', text: 'b' }, { i: 0, type: 'player', text: 'a' }] }];
  const text = B.serialize(B.toDocument(items, new Date('2026-12-08T12:00:00Z')));
  const back = B.parse(text);
  assert.equal(back.length, 1);
  assert.deepEqual(back[0].messages.map((m) => m.i), [0, 1]);
  assert.equal(back[0].adv.title, 'Glendor');
  assert.equal(B.filename(new Date('2026-12-08T12:00:00Z')), 'mestre-ia-backup-2026-12-08.json');
  assert.throws(() => B.parse('{"app":"outro"}'), /formato/);
  assert.throws(() => B.parse('não é json'));
  assert.equal(B.parse(JSON.stringify({ app: 'mestre-ia', adventures: [{ title: 'sem id' }] })).length, 0);
});

// Dados reais do usuário (só roda se o backup estiver presente neste ambiente)
const real = path.join(ROOT, 'backup/mestre-ia-backup-2026-12-08.json');
test('dados reais: Glendor e Fiore abrem e geram prompt dentro do limite', { skip: !fs.existsSync(real) }, () => {
  const items = B.parse(fs.readFileSync(real, 'utf8'));
  assert.equal(items.length, 2);
  const glendor = items.find((x) => x.adv.title === 'Glendor');
  const fiore = items.find((x) => x.adv.title === 'Cidade de Fiore');
  assert.equal(glendor.messages.length, 367);
  assert.equal(fiore.messages.length, 38);
  for (const { adv: a0, messages } of items) {
    const a = St.withDefaults(a0);
    messages.forEach((m, i) => assert.equal(m.i, i));
    const req = P.buildTurnRequest(a, messages, { voiceTags: true });
    const size = Buffer.byteLength(join(req));
    assert.ok(size < 200 * 1024, `${a.title}: prompt de ${size} bytes`);
    assert.ok(req.messages[0].content.includes(messages[messages.length - 1].text.slice(0, 40)));
    assert.ok(!req.messages[0].content.includes(messages[0].text) || a.summarizedUpTo === 0);
  }
  assert.equal(fiore.adv.character.name, 'Adam');
});
