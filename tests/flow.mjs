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

  // personagens vívidos: fala nomeada colorida, diretor de cena cria o elenco
  await page.waitForFunction(() => /Elenco \(1\)/.test(document.querySelector('#castBtn').textContent), null, { timeout: 15000 });
  assert.ok((await count(page, '.narr .fala .who')) >= 1);
  assert.equal(await page.locator('.narr .fala .who').first().textContent(), 'Lumi');
  assert.ok(!(await page.locator('#colx').textContent()).includes('<fala'), 'tags não aparecem na tela');
  await page.click('#castBtn');
  await page.waitForSelector('#cast .card');
  const cardTxt = await page.locator('#cast .card').first().textContent();
  assert.ok(cardTxt.includes('Lumi') && cardTxt.includes('cabelo vermelho'));
  await page.click('#cast .card >> text=Editar');
  await page.fill('#cast .edit input[data-k=speech]', 'sussurra e provoca');
  await page.click('#cast .edit .btn');
  await page.waitForFunction(() => document.querySelector('#cast .card')?.textContent.includes('sussurra e provoca'));
  await page.click('#cast-close');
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

  // perguntar ao mestre: não gera narração nova
  const narrBefore = await count(page, '.narr');
  await page.click('.tab[data-m=ask]');
  await page.fill('#inp', 'Quantas pessoas há na sala?');
  await page.click('#send');
  await page.waitForSelector('.master');
  await idle(page);
  assert.equal(await count(page, '.narr'), narrBefore);
  ok('perguntar ao mestre');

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
  ok(`Glendor abre em ${ms} ms (${await count(page, '.msg')} mensagens na tela)`);
  await page.click('.tab[data-m=ask]');
  await page.fill('#inp', 'Onde estamos?');
  await page.click('#send');
  await page.waitForSelector('.master');
  await idle(page);
  const size = await lastRequestSize();
  assert.ok(size < 200 * 1024, 'prompt ' + size + ' bytes');
  ok(`prompt do Glendor: ${(size / 1024).toFixed(1)} KB (< 200 KB)`);
}
