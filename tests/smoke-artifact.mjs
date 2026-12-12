// Abre dist/artifact.html com um window.claude falso (banco em memória, narrador de mentira).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, play, realBackup } from './flow.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const fake = () => {
  const docs = new Map(); // caminho -> dados
  const W = window;
  W.__calls = []; W.__saved = [];
  const kids = (p) => [...docs.keys()].filter((k) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
  const snap = (keys) => ({ docs: keys.map((k) => ({ id: k.split('/').pop(), data: () => JSON.parse(JSON.stringify(docs.get(k))) })) });
  const query = (p, flt = [], ord = null) => ({
    where: (f, op, v) => query(p, [...flt, [f, op, v]], ord),
    orderBy: (f) => query(p, flt, f),
    get: async () => {
      let ks = kids(p).filter((k) => flt.every(([f, op, v]) => op === '>=' ? docs.get(k)[f] >= v : true));
      if (ord) ks.sort((a, b) => docs.get(a)[ord] - docs.get(b)[ord]);
      return snap(ks);
    },
  });
  const db = {
    collection: (p) => query(p),
    doc: (p) => ({
      set: async (d) => { if (JSON.stringify(d).length > 256 * 1024) throw new Error('doc grande'); docs.set(p, JSON.parse(JSON.stringify(d))); },
      update: async (d) => { docs.set(p, { ...docs.get(p), ...JSON.parse(JSON.stringify(d)) }); },
      delete: async () => { docs.delete(p); },
      get: async () => ({ exists: docs.has(p), data: () => docs.get(p) }),
    }),
  };
  const DIRECTOR = { cast: [{ name: 'Lumi', gender: 'f', ageBand: 'jovem adulta', look: 'cabelo vermelho', speech: 'fala baixo e ri no fim', want: 'achar o irmão', relation_delta: { afeto: 5 } }], state: { location: 'Taverna', time: 'noite', weather: 'chuva fina', ambience: 'chuva' } };
  const reply = (input) => {
    if (input.includes('DIRETOR DE CENA')) return JSON.stringify(DIRECTOR);
    if (input.includes('DIRETOR DE ARTE')) return JSON.stringify({ titulo: 'Taverna na chuva', estilo: 'Cinematic digital painting, 16:9.', prompt: 'STYLE: Cinematic digital painting, 16:9. SCENE: rain on the tavern windows. CHARACTERS: Ana — tall woman, grey eyes, short black hair, brown leather coat. CONSISTENCY: keep every trait identical. NEGATIVES: no text.', fichas: { Ana: 'Tall woman, grey eyes, short black hair, brown leather coat' } });
    if (input.includes('Sugira 3 ideias')) return JSON.stringify({ ideas: ['Pergunto o nome dela', 'Examino a faca na mesa', 'Peço uma bebida'] });
    if (input.includes('Complete a ficha de um personagem')) return JSON.stringify({ description: 'Ana é alta, de olhar firme e passos silenciosos.', inventory: [{ name: 'Adaga', qty: 1 }, { name: 'Corda', qty: 2 }], hp: 12 });
    if (input.includes('Reescreva o resumo desta sessão')) return JSON.stringify({ summary: 'Situação: x. Relações: y. Pendências: z.', recap: 'Anteriormente, na taverna...' });
    const t = input.split('# Sua tarefa')[0];
    const last = [...t.matchAll(/\[(PERGUNTAR|DADOS|FALAR|AGIR|INÍCIO)\]/g)].pop();
    const k = last ? last[1] : '';
    if (k === 'PERGUNTAR') return 'Como Mestre: há cinco pessoas na sala.';
    if (k === 'DADOS') return 'Os dados decidem a cena e a chuva aperta.';
    return 'A chuva bate nas janelas da taverna.\n\n<fala de="Lumi" g="f">— Você demorou.</fala>\n\nUm estranho levanta o olhar.\n\n[[ROLAR d20 Percepção | notar a faca na mesa]]';
  };
  const sample = async (input, o = {}) => {
    W.__calls.push(input);
    if (typeof input !== 'string') throw { code: 'invalid' };
    const text = reply(input);
    for (let n = 6; n < text.length + 6; n += 6) {
      if (o.signal && o.signal.aborted) throw { code: 'cancelled' };
      o.onText && o.onText({ text: text.slice(0, n) });
      await new Promise((r) => setTimeout(r, 4));
    }
    return { text, truncated: false };
  };
  sample.json = async (input) => { W.__calls.push(input); return JSON.parse(reply(input)); };
  const dictation = { start: async () => {}, stop: async () => {}, onPartial() {}, onFinal() {}, onState() {} };
  const tts = { speak: async (lines, o) => { W.__spoken = (W.__spoken || []).concat([{ lines, o }]); }, stop: async () => {}, onState() {}, setRate() {} };
  const downloads = { save: async ({ filename, data }) => { W.__saved.push({ filename, data }); return { status: 'saved' }; } };
  W.claude = { use: async (n) => ({ db, sample, downloads, dictation, tts })[n] || null };
};

const html = fs.readFileSync(path.join(ROOT, 'dist/artifact.html'), 'utf8');
const page_html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${html}</body></html>`;

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); if (process.env.DBG) console.log('PAGEERR', e.message); });
  page.on('console', (m) => m.type() === 'error' && !/fonts|ERR_FAILED/.test(m.text()) && errors.push(m.text()));
  await page.addInitScript(fake);
  await ctx.route('https://artifact.test/', (r) => r.fulfill({ contentType: 'text/html', body: page_html }));
  await page.goto('https://artifact.test/');
  console.log('artefato: fluxos de jogo');
  await play(page, { exportJson: async (p) => {
    await p.click('#expBtn');
    await p.waitForFunction(() => window.__saved.length > 0);
    return p.evaluate(() => window.__saved.at(-1).data);
  } });
  const voices = await page.evaluate(() => [...new Set((window.__spoken || []).flatMap((x) => x.lines.map((l) => l.voice)))]);
  if (!(voices.includes('buttery') && voices.length >= 1)) throw new Error('vozes por personagem não chegaram ao tts: ' + voices);
  console.log('  ✓ narração com vozes diferentes por personagem:', voices.join(', '));
  console.log('artefato: prompt de imagem');
  await page.click('#ipBtn');
  await page.waitForSelector('#ipBox textarea:not([hidden])');
  const ip = await page.inputValue('#ipBox textarea');
  if (!/CHARACTERS: Ana/.test(ip)) throw new Error('prompt de imagem não apareceu: ' + ip);
  await page.click('#ipBox .iprow .btn.ghost'); // gerar de novo: manda as fichas já fixadas
  await page.waitForTimeout(800);
  const got = await page.evaluate(() => window.__calls.filter((c) => c.includes('DIRETOR DE ARTE')).map((c) => c.slice(c.indexOf('Estilo fixo'), c.indexOf('Estilo fixo') + 400)));
  if (process.env.DBG) console.log(JSON.stringify(got));
  if (!(got.length >= 2 && /grey eyes/.test(got[1]))) throw new Error('fichas fixas não voltaram no pedido seguinte');
  await page.click('#ipBox .iprow .btn:last-child');
  console.log('  ✓ prompt detalhado gerado e fichas dos personagens guardadas');
  console.log('artefato: backup real');
  await page.evaluate(() => { window.__calls.length = 0; });
  await realBackup(page, { lastRequestSize: () => page.evaluate(() => new TextEncoder().encode(window.__calls.at(-1)).length) });
  // sem WebAudio: os controles de som somem e nada quebra
  console.log('artefato: sem WebAudio');
  const page2 = await ctx.newPage();
  const errors2 = [];
  page2.on('pageerror', (e) => errors2.push(e.message));
  page2.on('console', (m) => m.type() === 'error' && !/fonts|ERR_FAILED/.test(m.text()) && errors2.push(m.text()));
  await page2.addInitScript(() => { window.AudioContext = undefined; window.webkitAudioContext = undefined; });
  await page2.addInitScript(fake);
  await page2.goto('https://artifact.test/');
  await page2.waitForSelector('.empty .btn');
  await page2.click('.empty .btn');
  await page2.fill('#f-title', 'Sem som'); await page2.fill('#f-premise', 'Teste.'); await page2.fill('#f-cname', 'Ana'); await page2.fill('#f-age', '30');
  await page2.click('button[value=ok]');
  await page2.waitForSelector('.narr');
  await page2.waitForFunction(() => document.querySelector('#send') && !document.querySelector('#send').disabled);
  if (await page2.isVisible('#soundBox')) throw new Error('controle de som visível sem WebAudio');
  if (await page2.evaluate(() => MI.audio.supported)) throw new Error('supported deveria ser falso');
  await page2.evaluate(() => { MI.audio.dice('crit'); MI.audio.setAmbience('chuva'); MI.audio.enable(true); });
  console.log('  ✓ sem WebAudio: controles escondidos e nenhum erro');
  if (errors2.length) throw new Error('erros sem WebAudio: ' + errors2.join(' | '));
  if (errors.length) throw new Error('erros no console: ' + errors.join(' | '));
  console.log('OK artefato');
} finally { await browser.close(); }
