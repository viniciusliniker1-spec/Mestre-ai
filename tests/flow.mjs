// Fluxos de jogo compartilhados pelos testes de fumaça (artefato e PWA).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BACKUP = path.join(ROOT, 'backup/mestre-ia-backup-2026-12-08.json');

const idle = (page) => page.waitForFunction(() => { const s = document.querySelector('#send'); return s && !s.disabled && !document.querySelector('.live'); }, null, { timeout: 15000 });
const count = (page, sel) => page.locator(sel).count();

export async function play(page, { exportJson, log = console.log }) {
  const ok = (m) => log('  ✓ ' + m);
  await page.waitForSelector('#newBtn');
  await page.waitForFunction(() => /Narrador|IA:|modo de teste/.test(document.querySelector('#status').textContent));
  assert.equal(await count(page, '.item'), 0, 'começa sem aventuras');
  ok('mesa vazia');

  // criar aventura
  await page.click('.empty .btn');
  await page.fill('#f-title', 'Teste de Fumaça');
  await page.fill('#f-premise', 'Uma taverna sob a chuva.');
  await page.fill('#f-cname', 'Ana');
  // idade obrigatória; menor de 18 trava o conteúdo adulto
  assert.equal(await page.getAttribute('#f-age', 'required'), '');
  await page.fill('#f-age', '16');
  assert.equal(await page.isDisabled('#f-mature'), true);
  assert.equal(await page.isChecked('#f-mature'), false);
  assert.equal(await page.isVisible('#f-mature-note'), true);
  await page.fill('#f-age', '27');
  assert.equal(await page.isDisabled('#f-mature'), false);
  ok('idade < 18 trava o conteúdo adulto');
  // completar com IA
  await page.click('#aiBtn');
  await page.waitForFunction(() => document.querySelector('#f-cdesc').value.includes('olhar firme'));
  ok('✨ completar com IA preenche a descrição');
  await page.fill('input[name=attr_Destreza]', '3');
  await page.click('button[value=ok]');
  await page.waitForSelector('.narr');
  await idle(page);
  assert.ok((await page.locator('.narr').first().textContent()).length > 20, 'abertura narrada');
  ok('criar aventura + abertura automática');

  // falar
  await page.click('.tab[data-m=say]');
  await page.fill('#inp', 'Boa noite a todos.');
  await page.press('#inp', 'Enter');
  await page.waitForSelector('.me.say');
  await idle(page);
  assert.equal(await count(page, '.narr'), 2);
  ok('falar');

  // cena e painel do herói
  await page.waitForFunction(() => document.querySelector('#scene') && /Taverna/.test(document.querySelector('#scene').textContent));
  assert.equal(await page.getAttribute('#stage', 'data-time'), 'noite');
  assert.equal(await page.getAttribute('#stage', 'data-weather'), 'chuva');
  assert.match(await page.textContent('#pbody'), /Adaga/);                 // inventário inicial da IA
  await page.fill('#pbody input[aria-label="Vida atual"]', '6'); await page.press('#pbody input[aria-label="Vida atual"]', 'Tab');
  await page.waitForFunction(() => document.querySelector('.hpbar i')?.style.width === '50%');
  await page.fill('#pbody input[placeholder="Adicionar condição…"]', 'Sangrando'); await page.press('#pbody input[placeholder="Adicionar condição…"]', 'Enter');
  await page.waitForSelector('#pbody .chip');
  ok('barra de cena, fundo por hora/clima, ficha do herói editável');

  // som: nada é criado antes do clique; o clique liga o ambiente da cena
  assert.equal(await page.evaluate(() => MI.audio.state()), null, 'áudio criado antes de um clique');
  assert.equal(await page.isVisible('#soundBox'), true);
  assert.equal(await page.isVisible('#vol'), false);
  await page.click('#soundBtn');
  assert.equal(await page.evaluate(() => MI.audio.isOn()), true);
  assert.equal(await page.evaluate(() => MI.audio.current()), 'chuva');
  assert.ok(['running', 'suspended'].includes(await page.evaluate(() => MI.audio.state())));
  await page.fill('#vol', '30');
  await page.evaluate(() => { for (const k of ['roll', 'crit', 'fumble']) MI.audio.dice(k); for (const n of ['vento', 'fogueira', 'caverna', 'taverna', 'floresta', 'cidade', 'silencio', 'chuva']) MI.audio.setAmbience(n); MI.audio.duck(true); MI.audio.duck(false); });
  assert.equal(await page.evaluate(() => MI.audio.current()), 'chuva');
  await page.click('#soundBtn');
  assert.equal(await page.evaluate(() => MI.audio.isOn()), false);
  assert.equal(await page.evaluate(() => MI.audio.current()), '');
  ok('som: só depois do clique, ambiente por cena, efeitos dos dados, desligar');

  // personagens vívidos: fala nomeada colorida, diretor de cena cria o elenco
  await page.waitForFunction(() => /Elenco \(1\)/.test(document.querySelector('.ptab[data-t=cast]').textContent), null, { timeout: 15000 });
  assert.ok((await count(page, '.narr .fala .who')) >= 1);
  assert.equal(await page.locator('.narr .fala .who').first().textContent(), 'Lumi');
  assert.ok(!(await page.locator('#colx').textContent()).includes('<fala'), 'tags não aparecem na tela');
  await page.click('.ptab[data-t=cast]');
  await page.waitForSelector('#pbody .card');
  const cardTxt = await page.locator('#pbody .card').first().textContent();
  assert.ok(cardTxt.includes('Lumi') && cardTxt.includes('cabelo vermelho'));
  await page.click('#pbody .card >> text=Editar');
  await page.fill('#pbody .edit input[data-k=speech]', 'sussurra e provoca');
  await page.click('#pbody .edit .btn');
  await page.waitForFunction(() => document.querySelector('#pbody .card')?.textContent.includes('sussurra e provoca'));
  await page.click('.ptab[data-t=hero]');
  ok('elenco: Lumi criada pelo diretor, falas coloridas, edição no painel');

  // agir com dado
  await page.click('.tab[data-m=act]');
  await page.selectOption('#attr', 'Destreza');
  await page.fill('#inp', 'Pulo a janela.');
  await page.click('#send');
  await page.waitForSelector('.me.act');
  await idle(page);
  const diceTxt = await page.locator('.dice').first().textContent();
  assert.match(diceTxt, /1d20\+3 \(Destreza\)/);
  ok('agir + dado de atributo: ' + diceTxt.slice(0, 40));

  // CD e vantagem
  await page.selectOption('#attr', 'Destreza'); await page.selectOption('#dc', '15'); await page.selectOption('#adv', 'vantagem');
  await page.fill('#inp', 'Salto de novo.'); await page.click('#send'); await idle(page);
  const cdTxt = await page.locator('.dice').last().textContent();
  assert.match(cdTxt, /com vantagem/); assert.match(cdTxt, /vs CD 15/);
  ok('dado com vantagem e CD: ' + cdTxt.slice(0, 60));

  // inspiração
  await page.click('#inspBtn');
  await page.waitForSelector('#ideas .chip.idea');
  await page.click('#ideas .chip.idea >> nth=1');
  assert.equal(await page.inputValue('#inp'), 'Examino a faca na mesa');
  await page.fill('#inp', '');
  ok('💡 inspiração vira chips que só preenchem a caixa');

  // perguntar ao mestre: não gera narração nova
  const narrBefore = await count(page, '.narr');
  await page.click('.tab[data-m=ask]');
  await page.fill('#inp', 'Quantas pessoas há na sala?');
  await page.click('#send');
  await page.waitForSelector('.master');
  await idle(page);
  assert.equal(await count(page, '.narr'), narrBefore);
  ok('perguntar ao mestre');

  // fixar como fato
  await page.click('#colx .master .tools button:has-text("Fixar")');
  await page.click('.ptab[data-t=diary]');
  await page.waitForFunction(() => /📌 /.test(document.querySelector('#pbody').textContent));
  ok('📌 fixar como fato aparece no diário');
  await page.click('.ptab[data-t=hero]');

  // dados soltos
  const diceBefore = await count(page, '.dice');
  await page.click('.tab[data-m=roll]');
  await page.selectOption('#sides', '6');
  await page.fill('#cnt', '2');
  await page.click('#send');
  await idle(page);
  assert.equal(await count(page, '.dice'), diceBefore + 1);
  assert.match(await page.locator('.dice').last().textContent(), /2d6/);
  ok('dados 2d6');

  // botão [[ROLAR]]: só na última mensagem do narrador
  await page.click('.tab[data-m=act]');
  await page.fill('#inp', 'Olho ao redor.');
  await page.click('#send');
  await idle(page);
  assert.equal(await count(page, '.rollreq'), 1);
  const diceB2 = await count(page, '.dice');
  await page.click('.rollreq');
  await idle(page);
  assert.equal(await count(page, '.dice'), diceB2 + 1);
  ok('botão de rolagem pedido pelo mestre');

  // modo cinema: um parágrafo por vez, narração ligada, jogada no fim
  await page.click('.tab[data-m=say]');
  await page.fill('#inp', 'Olá, estranho.');
  await page.click('#send'); await idle(page);
  await page.click('#cineBtn');
  await page.waitForSelector('#cine');
  const para1 = await page.textContent('#cineText');
  assert.ok(para1.length > 5 && !para1.includes('<fala'));
  assert.equal(await page.isVisible('#cineInp'), false, 'a caixa de jogada só aparece no último parágrafo');
  await page.click('#cineText');
  await page.waitForFunction((p) => document.querySelector('#cineText').textContent !== p, para1);
  await page.keyboard.press('Space');
  await page.waitForSelector('#cineInp');
  assert.ok(await page.isVisible('#cine .rollreq'));
  await page.fill('#cineInp', 'Sorrio para o estranho.');
  await page.click('#cineSend');
  await idle(page);
  await page.waitForFunction(() => document.querySelector('#cineText') && !/pensa/.test(document.querySelector('#cineText').textContent));
  assert.ok((await page.locator('.me.say').last().textContent()).includes('Sorrio para o estranho'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#cine'));
  ok('🎬 modo cinema: parágrafo por parágrafo, jogada pelo cinema, Esc sai');

  // outra versão e editar (a última jogada precisa ser do jogador, não uma rolagem)
  await page.click('.tab[data-m=act]');
  await page.fill('#inp', 'Olho ao redor.');
  await page.click('#send'); await idle(page);
  const msgsB = await count(page, '#colx .msg');
  await page.click('#colx .tools button:has-text("Outra versão")');
  await idle(page);
  await page.waitForSelector('#colx .tools button:has-text("Outra versão")');
  assert.equal(await count(page, '#colx .msg'), msgsB);
  ok('↻ outra versão troca a última resposta');
  await page.click('#colx .tools button:has-text("Editar")');
  await page.waitForFunction(() => document.querySelector('#inp').value === 'Olho ao redor.');
  assert.equal(await count(page, '#colx .msg'), msgsB - 2);
  await page.fill('#inp', 'Olho ao redor com cuidado.');
  await page.click('#send'); await idle(page);
  assert.ok((await page.locator('.me.act').last().textContent()).includes('com cuidado'));
  ok('✎ editar a última jogada e reenviar');

  // desfazer
  const before = await count(page, '.msg');
  await page.click('#undoBtn');
  await page.waitForFunction((n) => document.querySelectorAll('.msg').length < n, before);
  ok('desfazer');

  // exportar e reimportar
  const json = await exportJson(page);
  const doc = JSON.parse(json);
  assert.equal(doc.app, 'mestre-ia'); assert.equal(doc.adventures.length, 1); assert.ok(doc.adventures[0].messages.length >= 6);
  assert.equal(doc.adventures[0].cast.lumi.speech, 'sussurra e provoca'); assert.equal(doc.adventures[0].state.location, 'Taverna');
  ok('exportar backup (' + doc.adventures[0].messages.length + ' mensagens)');

  // apagar com dois cliques
  await page.click('#delBtn');
  assert.equal(await page.textContent('#delBtn'), 'Confirmar?');
  await page.click('#delBtn');
  await page.waitForSelector('.empty');
  assert.equal(await count(page, '.item'), 0);
  ok('apagar com confirmação em dois cliques');

  const f = path.join(process.env.TMPDIR || '/tmp', 'smoke-backup.json'); fs.writeFileSync(f, json);
  await page.setInputFiles('#impFile', f);
  await page.waitForSelector('.item');
  assert.equal(await count(page, '.item'), 1);
  await page.click('.item');
  await page.waitForSelector('.narr');
  assert.ok((await count(page, '.msg')) >= 5);
  ok('importar backup e reabrir');

  // celular: sem rolagem horizontal
  await page.setViewportSize({ width: 390, height: 800 });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(over <= 0, 'overflow horizontal: ' + over);
  assert.equal(await page.isVisible('#bnav'), true);
  await page.click('#bnav [data-n=cast]');
  await page.waitForSelector('#pbody .card');
  assert.equal(await page.isVisible('#panel'), true);
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'overflow com o painel aberto');
  await page.click('#bnav [data-n=table]');
  ok('390px sem rolagem horizontal');
  await page.setViewportSize({ width: 1200, height: 800 });
}

// Importa o backup real e confere abertura rápida e tamanho do prompt.
export async function realBackup(page, { lastRequestSize, log = console.log }) {
  const ok = (m) => log('  ✓ ' + m);
  await page.setInputFiles('#impFile', BACKUP);
  await page.waitForFunction(() => document.querySelectorAll('.item').length >= 2, null, { timeout: 60000 });
  const glendor = page.locator('.item', { hasText: 'Glendor' });
  const t0 = Date.now();
  await glendor.click();
  await page.waitForFunction(() => /Glendor/.test(document.querySelector('.top h2')?.textContent || ''));
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, 'Glendor abriu em ' + ms + ' ms');
  const shown = await count(page, '.msg');
  assert.ok(shown <= 62, 'renderiza só as últimas: ' + shown);
  assert.equal(await count(page, '.loadmore'), 1);
  ok(`Glendor abre em ${ms} ms (${shown} mensagens na tela, "Carregar anteriores" disponível)`);
  await page.click('.loadmore');
  assert.ok((await count(page, '.msg')) > shown);
  // aventura antiga: pede a idade (inferida da descrição: 19)
  assert.equal(await page.isVisible('#agebar'), true);
  await page.click('#ageBtn');
  assert.equal(await page.inputValue('#set-body input[type=number]'), '19');
  await page.click('#set-cancel');
  await page.click('.tab[data-m=ask]');
  await page.fill('#inp', 'Onde estamos?');
  await page.click('#send');
  await page.waitForSelector('.master');
  await idle(page);
  const size = await lastRequestSize();
  assert.ok(size < 200 * 1024, 'prompt ' + size + ' bytes');
  ok(`prompt do Glendor: ${(size / 1024).toFixed(1)} KB (< 200 KB)`);

  // Fiore: Adam tem 17 anos. A idade nunca sobe para liberar conteúdo adulto.
  await page.click('.item >> text=Cidade de Fiore');
  await page.waitForFunction(() => /Fiore/.test(document.querySelector('.top h2')?.textContent || ''));
  assert.equal(await page.isVisible('#t-mat'), false);              // sem selo adulto: 17 < 18
  await page.click('#ageBtn');
  assert.equal(await page.inputValue('#set-body input[type=number]'), '17');
  assert.equal(await page.isDisabled('#s-mature'), true);
  assert.equal(await page.isChecked('#s-mature'), false);
  await page.fill('#set-body input[type=number]', '19');
  await page.click('#set-save');
  assert.match(await page.textContent('#set-err'), /não é possível mudar a idade de um menor/i);
  assert.equal(await page.isDisabled('#s-mature'), true);
  await page.fill('#set-body input[type=number]', '17');
  await page.click('#set-save');
  await page.waitForFunction(() => !document.querySelector('#set').open);
  assert.equal(await page.isVisible('#agebar'), false);
  ok('Fiore: idade 17 mantida, 19 recusada, conteúdo adulto travado');
}
