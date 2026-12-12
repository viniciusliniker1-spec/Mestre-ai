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

test('tags: fala com nome, legado <f> e texto puro', () => {
  const parts = T.parse('Ela sorri.\n<fala de="Lumi" g="f">— Você demorou.</fala>\nO vento sopra. <f>Oi.</f>');
  assert.deepEqual(parts.map((p) => p.kind), ['text', 'speech', 'text', 'speech']);
  assert.deepEqual([parts[1].who, parts[1].g, parts[1].text], ['Lumi', 'f', '— Você demorou.']);
  assert.deepEqual([parts[3].who, parts[3].g], ['', 'f']);   // legado: feminina sem nome
  assert.equal(T.parse('<fala de="Brom" g="m">Hm.</fala>')[0].g, 'm');
  assert.equal(T.parse('<fala de="Coisa">Grr.</fala>')[0].g, 'n');
  assert.equal(T.plain('A <fala de="X" g="f">oi</fala> B <f>c</f> [[ROLAR d20 Força | x]]'), 'A oi B c');
  assert.deepEqual(T.parse('só narração').map((p) => p.kind), ['text']);
});

test('tags: texto parcial durante o streaming', () => {
  assert.equal(T.liveClean('Olá <fala de="Lumi" g="f">— oi</fala> e [[ROLAR d20 Força | su'), 'Olá — oi e ');
  assert.equal(T.liveClean('Olá <'), 'Olá ');
  assert.equal(T.liveClean('Olá </fa'), 'Olá ');
  assert.equal(T.liveClean('Olá <fala de="Lu'), 'Olá ');
  assert.equal(T.liveClean('Olá <f>— oi</f'), 'Olá — oi');
  assert.equal(T.liveClean('a < b'), 'a < b');
});

test('voz: trechos por voz, quem fala, divisão e junção', () => {
  const segs = S.segments('Narração um.\n\nNarração dois.\n<fala de="Lumi" g="f">— Fala dela.</fala>\n<fala de="Brom" g="m">Fala dele.</fala>\nVolta o narrador.');
  assert.deepEqual(segs.map((s) => s.voice), ['narrator', 'narrator', 'female', 'narrator', 'narrator']);
  assert.deepEqual(segs.map((s) => s.who), ['', '', 'Lumi', 'Brom', '']);
  assert.equal(S.segments('<f>Oi.</f>')[0].voice, 'female');
  // o elenco manda no gênero de quem é conhecido
  assert.equal(S.segments('<fala de="Kai" g="n">Oi.</fala>', { genderFor: (w) => (w === 'Kai' ? 'm' : undefined) })[0].voice, 'narrator');
  {
    const t = 'Isabela cruza os braços. "Escuta o que eu digo, Adam." Ele baixa os olhos. "Entendi bem."';
    const r = S.segments(t, { femaleNames: ['Isabela'] });
    assert.deepEqual(r.map((x) => x.voice), ['narrator', 'female', 'narrator']);
    assert.ok(r[1].text.startsWith('Escuta'));
    assert.ok(S.segments(t).every((x) => x.voice === 'narrator'));
    assert.ok(S.segments(t, { femaleNames: ['Isabela'], single: true }).every((x) => x.voice === 'narrator' && !x.who));
    assert.ok(S.segments('<fala de="Lumi" g="f">Oi.</fala>', { single: true }).every((x) => x.voice === 'narrator' && !x.who));
  }
  const merged = S.segments('Um.\n\nDois.\n<fala de="Lumi" g="f">Ela.</fala>\n<fala de="Mara" g="f">Outra.</fala>\nTrês.', { merge: true });
  assert.deepEqual(merged.map((s) => [s.voice, s.text]), [['narrator', 'Um.\n\nDois.'], ['female', 'Ela.'], ['female', 'Outra.'], ['narrator', 'Três.']]);
  const big = S.segments(('Frase longa de teste. ').repeat(300), { maxChars: 500 });
  assert.ok(big.length > 5 && big.every((s) => s.text.length <= 500));
  assert.equal(S.segments('x\n'.repeat(300), { limit: 100 }).length, 100);
  assert.equal(S.segments('[[ROLAR d20 Força | x]]').length, 0);
});

test('voz do navegador: escolhe vozes em português para narrador, mulheres e homens', () => {
  const v = (id, name, lang) => ({ id, name, lang });
  const full = S.pickVoices([v('en', 'Google US English', 'en-US'), v('g', 'Google português do Brasil', 'pt-BR'), v('a', 'Microsoft Antonio Online (Natural) - Portuguese (Brazil)', 'pt-BR'), v('f', 'Microsoft Francisca Online (Natural)', 'pt-BR')]);
  assert.equal(full.female.id, 'g'); assert.equal(full.male.id, 'a'); assert.equal(full.narrator.id, 'a');
  assert.equal(full.male.pitch, 1);
  const only = S.pickVoices([v('en', 'English', 'en-US'), v('g', 'Google português do Brasil', 'pt-BR')]);   // só a voz do Google
  assert.deepEqual([only.female.id, only.male.id, only.narrator.id], ['g', 'g', 'g']);
  assert.ok(only.male.pitch < 1 && only.narrator.pitch < 1 && only.female.pitch === 1);   // a voz do Google é feminina: homens ficam mais graves
  assert.equal(S.pickVoices([v('en', 'English', 'en-US')]).female.id, null);
  assert.equal(S.pickVoices(null).narrator.id, null);
});

const join = (req) => [req.system, ...req.messages.map((m) => m.content)].filter(Boolean).join('\n\n');

test('prompt: conteúdo do turno (resumo, adulto/livre, transcrição)', () => {
  const msgs = [
    { type: 'player', text: '[INÍCIO] x', hidden: true }, { type: 'narrator', text: 'Cena.' },
    { type: 'player', text: '[FALAR] Adam: "oi"' }, { type: 'dice', text: '[DADOS] 🎲 1d20: [12] = 12 — SUCESSO PARCIAL' },
    { type: 'master', text: 'Resposta fora do personagem.' },
  ];
  const full = join(P.buildTurnRequest(adv({ summary: 'Resumo longo.', summarizedUpTo: 2 }), msgs));
  assert.ok(full.includes('# Resumo da história até agora\nResumo longo.'));
  assert.ok(full.includes('JOGADOR: [FALAR] Adam: "oi"') && !full.includes('MESTRE: Cena.'));   // o que virou resumo sai da transcrição
  assert.ok(full.includes('MESTRE (fora do personagem): Resposta fora do personagem.'));
  assert.ok(P.buildTurnRequest(adv(), msgs).messages[0].content.includes('MESTRE: Cena.'));
  assert.ok(!join(P.buildTurnRequest(adv({ mature: false }), msgs)).includes('Conteúdo adulto'));
});

test('prompt: regras de voz, idade e vivacidade', () => {
  assert.ok(P.systemPrompt(adv()).includes('<fala de="Nome"'));
  assert.ok(!P.systemPrompt(adv(), { voiceTags: false }).includes('<fala'));
  const adult = P.systemPrompt(adv());
  assert.ok(adult.includes('nunca escreva conteúdo sexual envolvendo menores'.replace('nunca', 'Nunca')));
  assert.ok(adult.includes('nunca "envelheça" um personagem já estabelecido como menor'));
  assert.ok(P.systemPrompt(adv()).includes('Dois NPCs nunca falam igual'));
  assert.ok(!P.systemPrompt(adv({ mature: false })).includes('Conteúdo adulto'));
  assert.ok(P.systemPrompt(adv({ character: { ...adv().character, age: 19 } })).includes('Idade: 19 anos'));
});

test('prompt: elenco, estado, fatos, preferências e anti-repetição entram só quando existem', () => {
  const base = P.systemPrompt(St.withDefaults(adv()));
  for (const h of ['# Elenco', '# Estado atual', '# Fatos', '# Preferências']) assert.ok(!base.includes(h), h);
  let a = St.withDefaults(adv());
  a.cast = St.castUpsert({}, { name: 'Lumi', gender: 'f', look: 'cabelo vermelho', speech: 'fala baixo e ri no fim', secret: 'é espiã', relation_delta: { afeto: 20 } }, 3);
  a.state = { ...a.state, location: 'Taverna', hp: 8, hpMax: 10, inventory: [{ name: 'Adaga', qty: 2 }] };
  a.facts = [{ text: 'Lumi deve um favor ao Adam', i: 4 }];
  a.prefs = { ...a.prefs, lines: ['tortura'], veils: ['cenas de sexo'], length: 'curta' };
  const sys = P.systemPrompt(a, { msgs: [{ text: 'Lumi chega' }], openings: ['A chuva caía.'] });
  for (const t of ['# Elenco', 'Lumi (feminino', 'jeito de falar: fala baixo', 'segredo (só você sabe', 'afeto +20', 'Local: Taverna', 'Vida do jogador: 8/10', 'Adaga x2', 'Lumi deve um favor', 'tortura', 'fora de cena', 'mais curtas', '"A chuva caía."']) assert.ok(sys.includes(t), t);
  const req = P.buildTurnRequest(a, [{ type: 'narrator', text: 'A chuva caía sobre a vila. Depois parou.' }]);
  assert.ok(req.system.includes('"A chuva caía sobre a vila."'));
});

test('resumo: quando acionar, o que pedir e como ler', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ i, type: i % 2 ? 'narrator' : 'player', text: `m${i}` }));
  assert.equal(P.shouldSummarize(adv(), mk(35)), false);
  assert.equal(P.shouldSummarize(adv(), mk(36)), true);
  assert.equal(P.shouldSummarize(adv({ summarizedUpTo: 40 }), mk(60)), false);
  const req = P.buildSummaryRequest(adv({ summary: 'antes' }), mk(40));
  assert.equal(req.upTo, 20);
  const c = req.messages[0].content;
  assert.ok(c.includes('Resumo anterior:\nantes') && c.includes('2500 caracteres') && c.includes('"recap"'));
  assert.ok(c.includes('JOGADOR: m0') && c.includes('MESTRE: m19') && !c.includes('m20'));
  assert.deepEqual(P.parseSummary('```json\n{"summary":"Situação: x","recap":"Antes..."}\n```'), { summary: 'Situação: x', recap: 'Antes...' });
  assert.equal(P.parseSummary('{"summary":""}'), null);
  assert.equal(P.parseSummary('lixo'), null);
  assert.equal(P.parseSummary({ summary: 'a'.repeat(5000) }).summary.length, 2500);
});

test('diretor: pedido leva a regra de idade e as últimas 4 mensagens; JSON solto é lido', () => {
  const msgs = Array.from({ length: 8 }, (_, i) => ({ i, type: 'narrator', text: `texto${i}` }));
  const req = P.buildDirectorRequest(St.withDefaults(adv()), msgs);
  assert.equal(req.task, 'director');
  assert.ok(req.system.includes('REGRA DE IDADE') && req.system.includes('nunca altere para cima a idade'));
  assert.ok(req.messages[0].content.includes('texto7') && req.messages[0].content.includes('texto4') && !req.messages[0].content.includes('texto3'));
  assert.deepEqual(P.extractJson('Claro!\n```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(P.extractJson('sem json'), null);
  assert.equal(P.extractJson('[1,2]'), null);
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

test('elenco: criar, fundir, limites e relevância', () => {
  let c = St.castUpsert({}, { name: 'Lumi Ávila', gender: 'f', look: 'cabelo vermelho', relation_delta: { afeto: 500, confianca: -500 } }, 2);
  assert.deepEqual(Object.keys(c), ['lumi-avila']);
  assert.deepEqual(c['lumi-avila'].relation, { afeto: 100, confianca: -100 });   // limites -100..100
  c = St.castUpsert(c, { id: 'lumi-avila', speech: 'ri no fim', status: 'ausente', voice: { eleven: 'abc' } }, 9);
  assert.equal(c['lumi-avila'].look, 'cabelo vermelho');
  assert.equal(c['lumi-avila'].speech, 'ri no fim');
  assert.equal(c['lumi-avila'].lastSeen, 9);
  assert.equal(c['lumi-avila'].firstSeen, 2);
  assert.equal(c['lumi-avila'].gender, 'f');
  assert.equal(St.findInCast(c, 'Lumi').id, 'lumi-avila');
  // edição manual trava o campo: o diretor não sobrescreve mais
  c = St.castUpsert(c, { id: 'lumi-avila', speech: 'fala seca' }, 10, true);
  c = St.castUpsert(c, { id: 'lumi-avila', speech: 'volta a rir', look: 'olhos verdes' }, 11);
  assert.equal(c['lumi-avila'].speech, 'fala seca');
  assert.equal(c['lumi-avila'].look, 'olhos verdes');       // campo não travado: o diretor pode atualizar
  assert.equal(c['lumi-avila'].locked.join(), 'speech');
  let a = St.withDefaults(adv());
  for (let i = 0; i < 12; i++) a.cast = St.castUpsert(a.cast, { name: 'Npc ' + i, status: i === 3 ? 'presente' : 'ausente', relation_delta: { afeto: i } }, i);
  const rel = St.relevantCast(a, [{ text: 'Npc 7 apareceu' }]);
  assert.equal(rel.length, 8);
  assert.equal(rel[0].name, 'Npc 3');            // presente vem primeiro
  assert.ok(rel.some((x) => x.name === 'Npc 7')); // citado entra
});

test('diretor: aplica patch com limites e ignora lixo', () => {
  let a = St.withDefaults(adv());
  a.state = { ...a.state, hp: 8, hpMax: 10, coins: 5, inventory: [{ name: 'Adaga', qty: 1 }] };
  const r = St.applyDirector(a, {
    cast: [{ name: 'Lumi', gender: 'f', speech: 'ri no fim', relation_delta: { afeto: 5 } }, 'lixo', null],
    state: { location: 'Taverna', hp_delta: -50, coins_delta: -99, inventory_add: [{ name: 'adaga', qty: 2 }, 'Corda'], inventory_remove: ['Nada'],
      conditions_add: ['Sangrando', 'sangrando'], quests_upsert: [{ title: 'Achar a espiã' }], ambience: 'taverna', hpMax: -4 },
    facts_add: ['Lumi deve um favor', 'lumi deve um favor', ''],
  }, 12);
  assert.equal(r.cast.lumi.relation.afeto, 5);
  assert.equal(r.state.location, 'Taverna');
  assert.equal(r.state.hp, 0);                     // nunca abaixo de 0
  assert.equal(r.state.coins, 0);                  // nunca negativo
  assert.deepEqual(r.state.inventory.map((i) => [i.name, i.qty]), [['Adaga', 3], ['Corda', 1]]);
  assert.deepEqual(r.state.conditions, ['Sangrando']);
  assert.deepEqual(r.state.quests, [{ title: 'Achar a espiã', status: 'ativa', note: '' }]);
  assert.equal(r.state.ambience, 'taverna');
  assert.equal(r.state.hpMax, 10);                 // hpMax inválido ignorado
  assert.deepEqual(r.facts, [{ text: 'Lumi deve um favor', i: 12 }]);
  // patch inválido não muda nada, e o original não é alterado
  assert.equal(St.applyDirector(a, 'lixo').cast, a.cast);
  assert.equal(a.state.hp, 8);
  const hpCap = St.applyDirector(a, { state: { hp_delta: 99 } });
  assert.equal(hpCap.state.hp, 10);                // nunca acima do máximo
  assert.equal(St.applyDirector(a, { state: { ambience: 'lava' } }).state.ambience, '');
  // fatos: teto de 40, fixados ficam
  let b = St.withDefaults(adv());
  b.facts = [{ text: 'fixo', i: 0, pinned: true }, ...Array.from({ length: 45 }, (_, i) => ({ text: 'f' + i, i: i + 1 }))];
  const f = St.applyDirector(b, { facts_add: ['novo'] }, 99).facts;
  assert.equal(f.length, 40);
  assert.ok(f.some((x) => x.text === 'fixo') && f.some((x) => x.text === 'novo'));
  // elenco acima de 60 vai para o arquivo
  let c = St.withDefaults(adv());
  for (let i = 0; i < 61; i++) c.cast = St.castUpsert(c.cast, { name: 'N' + i, status: 'ausente' }, i);
  const big = St.applyDirector(c, { cast: [{ name: 'Chegou', status: 'presente' }] }, 100);
  assert.equal(Object.keys(big.cast).length, 60);
  assert.ok(big.castArchive['n0'] && big.cast.chegou);
});

test('estado: aventura antiga ganha os campos novos sem migração', () => {
  const a = St.withDefaults(adv());
  assert.deepEqual([a.cast, a.facts, a.recap, a.state.inventory, a.prefs.lines], [{}, [], '', [], []]);
  assert.equal(a.prefs.autoSheet, true);
  assert.equal(St.newAdventure({ title: 't', premise: 'p', charName: 'N', charAge: '19' }, 'i').character.age, 19);
  assert.equal(St.newAdventure({ title: 't', premise: 'p', charName: 'N' }, 'i').character.age, undefined);
});

test('dados: vantagem, desvantagem e CD', () => {
  const adv1 = D.rollDice(20, 1, 3, fixed(7, 16), { adv: 'vantagem' });
  assert.deepEqual([adv1.rolls, adv1.all, adv1.total, adv1.adv], [[16], [7, 16], 19, 'vantagem']);
  assert.equal(D.rollDice(20, 1, 0, fixed(7, 16), { adv: 'desvantagem' }).rolls[0], 7);
  assert.equal(D.rollDice(6, 2, 0, fixed(3, 4), { adv: 'vantagem' }).adv, undefined);   // só d20 simples
  const dc = (roll, mod, cd) => D.rollDice(20, 1, mod, fixed(roll), { dc: cd });
  assert.equal(dc(12, 5, 17).tier, 'sucesso');            // 17 vs CD 17
  assert.equal(dc(12, 3, 17).tier, 'sucesso parcial');    // 15, até 5 abaixo
  assert.equal(dc(5, 3, 17).tier, 'falha');
  assert.equal(dc(20, 0, 30).tier, 'crítico');
  assert.equal(dc(1, 9, 5).tier, 'falha crítica');
  assert.equal(dc(10, 0, 0).tier, 'sucesso parcial');     // sem CD vale a tabela padrão
  const t = D.diceText(D.rollDice(20, 1, 2, fixed(15), { dc: 15 }), 'Força');
  assert.equal(t, '🎲 1d20+2 (Força): [15] + 2 = 17 vs CD 15 — SUCESSO');
  assert.equal(D.diceText(D.rollDice(20, 1, 0, fixed(4, 18), { adv: 'vantagem' }), 'x'), '🎲 1d20 com vantagem (x): [4, 18 → 18] = 18 — SUCESSO');
  assert.deepEqual([D.diceClass({ tier: 'crítico' }), D.diceClass({ tier: 'falha crítica' }), D.diceClass({ tier: 'falha' }), D.diceClass(null)], ['crit', 'fumble', '', '']);
  const act = U.entriesFor(adv(), { mode: 'act', text: 'x', attribute: 'Destreza', dc: 15, adv: 'vantagem' }, fixed(3, 9));
  assert.equal(act[1].dice.dc, 15); assert.equal(act[1].dice.adv, 'vantagem');
});

test('tags: pedido de rolagem com CD e vantagem', () => {
  assert.deepEqual(T.parseRoll('[[ROLAR d20 Destreza CD 15 | escalar]]', D.ATTRS), { sides: 20, attribute: 'Destreza', reason: 'escalar', dc: 15 });
  assert.deepEqual(T.parseRoll('[[ROLAR d20 Força cd 12 desvantagem | empurrar]]', D.ATTRS), { sides: 20, attribute: 'Força', reason: 'empurrar', dc: 12, adv: 'desvantagem' });
  assert.equal(T.parseRoll('[[ROLAR d20 Sabedoria vantagem | ouvir]]', D.ATTRS).adv, 'vantagem');
});

test('idade: menor nunca tem conteúdo adulto e ninguém "envelhece" um menor', () => {
  const kid = adv({ character: { name: 'Kai', description: 'Garoto de 16 anos', attributes: {} } });
  assert.equal(St.inferAge(kid), 16);
  assert.equal(St.isAdultContent(kid), false);                       // mesmo com mature: true
  assert.ok(!P.systemPrompt(kid).includes('Conteúdo adulto'));
  assert.equal(St.isAdultContent(adv({ character: { name: 'A', description: 'sem idade', age: 25 } })), true);
  assert.equal(St.isAdultContent(adv({ character: { name: 'A', description: 'Jovem de 17 anos', age: 17 } })), false);
  assert.equal(St.checkAge(kid, 19).ok, false);
  assert.match(St.checkAge(kid, 19).error, /não é possível mudar a idade de um menor/i);
  assert.equal(St.checkAge(kid, 16).ok, true);
  assert.equal(St.checkAge(adv({ character: { name: 'A', description: 'sem idade' } }), 30).age, 30);
  assert.equal(St.checkAge(adv(), 5).ok, false);
  const n = St.newAdventure({ title: 't', premise: 'p', charName: 'N', charAge: 15, mature: true }, 'i');
  assert.equal(n.mature, false);
  assert.equal(St.newAdventure({ title: 't', premise: 'p', charName: 'N', charAge: 30, mature: true }, 'i').mature, true);
  const init = St.newAdventure({ title: 't', premise: 'p', charName: 'N', charAge: 30, init: { hp: 14, inventory: [{ name: 'Tocha', qty: 2 }, { name: '' }] } }, 'i');
  assert.deepEqual([init.state.hp, init.state.hpMax, init.state.inventory.length], [14, 14, 1]);
});

test('cena: hora e clima viram tom visual', () => {
  assert.deepEqual(St.sceneTone({ time: 'Noite fechada', weather: 'chuva fina' }), { time: 'noite', weather: 'chuva' });
  assert.deepEqual(St.sceneTone({ time: 'madrugada', weather: 'Névoa densa' }), { time: 'madrugada', weather: 'neblina' });
  assert.deepEqual(St.sceneTone({ time: 'fim de tarde', weather: 'tempestade' }), { time: 'tarde', weather: 'tempestade' });
  assert.deepEqual(St.sceneTone({}), { time: '', weather: '' });
});

test('persona, inspiração e completar com IA', () => {
  const a = St.withDefaults(adv());
  a.prefs.persona = 'cronista-sombrio';
  assert.ok(P.systemPrompt(a).includes('cronista sombrio: tom grave'));
  a.prefs.persona = 'um narrador debochado';
  assert.ok(P.systemPrompt(a).includes('Persona do narrador: um narrador debochado.'));
  assert.deepEqual(P.parseIdeas('{"ideas":["a","b","c","d"]}'), ['a', 'b', 'c']);
  assert.deepEqual(P.parseIdeas('lixo'), []);
  assert.ok(P.buildInspirationRequest(a, [{ type: 'narrator', text: 'cena' }]).messages[0].content.includes('menores'));
  const c = P.parseComplete('{"description":"Alto e calmo.","inventory":[{"name":"Corda","qty":2},{"x":1}],"hp":999}');
  assert.deepEqual([c.description, c.inventory, c.hp], ['Alto e calmo.', [{ name: 'Corda', qty: 2 }], 40]);
  assert.equal(P.parseComplete('{}'), null);
  assert.ok(P.buildCompleteRequest({ charName: 'Ana', charAge: 22 }).messages[0].content.includes('22 anos'));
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
  // idade: Fiore descreve 17 anos (nunca vira 19) e perde o modo adulto; Glendor, 19, mantém
  assert.equal(St.effectiveAge(fiore.adv), 17);
  assert.equal(St.isAdultContent(fiore.adv), false);
  assert.ok(!P.systemPrompt(St.withDefaults(fiore.adv)).includes('Conteúdo adulto'));
  assert.equal(St.checkAge(fiore.adv, 19).ok, false);
  assert.equal(St.checkAge(fiore.adv, 17).ok, true);
  assert.equal(St.effectiveAge(glendor.adv), 19);
  assert.equal(St.isAdultContent(glendor.adv), true);
  assert.equal(St.checkAge(glendor.adv, 19).ok, true);
});

/* ---------- Imagens das cenas ---------- */
const IMG = require('../src/core/images.js');
test('imagens: só cenas importantes, com intervalo e teto', () => {
  const narr = (i, extra = {}) => ({ type: 'narrator', i, text: 'x', ...extra });
  const base = { cue: { important: true, image: 'Um dragão sobre a ponte' }, msgs: [narr(1), narr(3), narr(5), narr(7), narr(9), narr(11)] };
  assert.equal(IMG.decide(base).go, true);
  assert.equal(IMG.decide({ ...base, cue: { important: false } }).go, false);          // cena comum
  assert.equal(IMG.decide({ ...base, cue: null }).go, false);
  assert.equal(IMG.decide({ ...base, doneThisSession: 3 }).go, false);                 // teto da sessão
  assert.equal(IMG.decide({ ...base, msgs: [narr(1, { img: 'a' }), narr(3), narr(5)] }).go, false);   // imagem recente
  assert.equal(IMG.decide({ ...base, msgs: [narr(1, { img: 'a' }), ...base.msgs.slice(0, 6)] }).go, true);
  assert.equal(IMG.decide({ ...base, cue: null, manual: true, doneThisSession: 9 }).go, true);          // botão manual ignora tudo
  const crit = { ...base, cue: { important: false }, msgs: [...base.msgs, { type: 'dice', i: 12, dice: { tier: 'crítico' } }] };
  assert.equal(IMG.decide(crit).go, true);                                              // crítico no dado conta como importante
  assert.equal(IMG.cueFrom({ scene: { important: true, image: 'Ponte' } }).important, true);
  assert.equal(IMG.cueFrom({ scene: { important: 'sim' } }).important, false);          // só true de verdade
  assert.equal(IMG.cueFrom({}), null);
});
test('imagens: só com personagens, aparência fixa, referências e sem cena sensível', () => {
  const adv = { genre: 'Fantasia', state: { location: 'Estalagem', time: 'noite', weather: '' }, character: { name: 'Adam', description: 'jovem loiro de olhos claros' }, cast: { i: { name: 'Isabela', status: 'presente', look: 'cabelo escuro e cacheado' } } };
  const ok = IMG.buildPrompt(adv, { image: 'Adam e Isabela diante da ponte em chamas', characters: ['Adam', 'Isabela'] }, '');
  assert.deepEqual(ok.names, ['Adam', 'Isabela']);
  assert.match(ok.prompt, /Adam: jovem loiro de olhos claros/); assert.match(ok.prompt, /Isabela: cabelo escuro e cacheado/);
  assert.match(ok.prompt, /SEMPRE o mesmo rosto/); assert.match(ok.prompt, /Sem nudez e sem conteúdo sexual/);
  assert.doesNotMatch(ok.prompt, /imagem\(ns\) de referência/);
  assert.match(IMG.buildPrompt(adv, { image: 'cena', characters: ['Adam'] }, '', 2).prompt, /2 imagem\(ns\) de referência anexa/);
  // sem nomes do diretor: herói e elenco presente
  assert.deepEqual(IMG.buildPrompt(adv, { image: 'cena' }, '').names, ['Adam', 'Isabela']);
  // sem personagens, não há imagem (nem só de cenário)
  assert.equal(IMG.buildPrompt({ ...adv, character: {}, cast: {} }, { image: 'uma ponte ao amanhecer' }, '').skip, 'sem personagens');
  // cena íntima: não gera
  for (const txt of ['banho na tina, os dois sem roupa', 'cena de sexo', 'ela está nua', 'um beijo apaixonado']) assert.equal(IMG.buildPrompt(adv, { image: txt, characters: ['Adam'] }, '').skip, 'sensível', txt);
  assert.equal(IMG.sensitive('Ele destinava a espada à guerra'), false);                // "tina" dentro de outra palavra não conta
  // referências: imagens anteriores com os mesmos personagens, as mais recentes primeiro
  const msgs = [{ img: 'a', imgChars: ['Adam'] }, { img: 'b', imgChars: ['Lumi'] }, { img: 'c', imgChars: ['adam', 'Isabela'] }, { img: 'd', imgChars: ['Adam'] }];
  assert.deepEqual(IMG.refsFor(msgs, ['Adam']), ['d', 'c']);
  assert.deepEqual(IMG.refsFor(msgs, ['Lumi']), ['b']);
  assert.deepEqual(IMG.refsFor(msgs, ['Zé']), []);
});

test('prompt de imagem: pedido leva fichas fixas e resposta é validada', () => {
  const adv = { genre: 'Fantasia', state: { location: 'Taverna' }, character: { name: 'Adam', age: 19, description: 'loiro' }, cast: {}, looks: { Adam: 'blond, tall' }, imgStyle: 'Oil painting' };
  const rq = IMG.buildPromptRequest(adv, [{ type: 'narrator', text: 'A chuva cai.' }, { type: 'master', text: 'fora' }]);
  const txt = rq.messages[0].content;
  assert.match(txt, /Fichas fixas/); assert.match(txt, /blond, tall/); assert.match(txt, /Oil painting/); assert.doesNotMatch(txt, /fora/);
  assert.match(rq.system, /nunca nudez/i);
  const ok = IMG.parsePromptReply(JSON.stringify({ titulo: 'x', estilo: 's', prompt: 'p'.repeat(60), fichas: { Lumi: 'red hair' } }));
  assert.equal(ok.looks.Lumi, 'red hair'); assert.equal(IMG.parsePromptReply('{"prompt":"curto"}'), null);
  assert.deepEqual(IMG.mergeLooks({ Adam: 'a' }, { adam: 'novo', Lumi: 'l' }), { Adam: 'a', Lumi: 'l' });   // a primeira ficha vale
});
