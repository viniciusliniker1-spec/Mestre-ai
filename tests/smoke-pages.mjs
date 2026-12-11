// Versão "só navegador" (GitHub Pages): servida numa subpasta, sem servidor de app.
// A API da Anthropic é simulada: o navegador chama api.anthropic.com e o teste responde com o servidor de teste (PROVIDER=mock).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ROOT, play, realBackup } from './flow.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mestre-pages-'));
const mockPort = 4600 + Math.floor(Math.random() * 100), webPort = 4800 + Math.floor(Math.random() * 100);
const env = { ...process.env, PROVIDER: 'mock', PORT: String(mockPort), HOST: '127.0.0.1', DATA_DIR: dataDir, ELEVEN_API_KEY: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PASSWORD: '' };
const srv = spawn('node', [path.join(ROOT, 'server/server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = ''; srv.stdout.on('data', (d) => (out += d)); srv.stderr.on('data', (d) => (out += d));
for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${mockPort}/api/status`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }

// estático em /Mestre-ai/app/ (como no GitHub Pages)
const DIST = path.join(ROOT, 'docs');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const web = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (!p.startsWith('/Mestre-ai/')) { res.writeHead(404); return res.end(); }
  let f = path.join(DIST, p.slice('/Mestre-ai/'.length)); if (f.endsWith('/')) f += 'index.html';
  if (!f.startsWith(DIST) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
await new Promise((r) => web.listen(webPort, '127.0.0.1', r));
const base = `http://127.0.0.1:${webPort}/Mestre-ai/app/`;

const taskOf = (body) => {
  const c = String(body.messages?.at(-1)?.content || '');
  if (/Responda SOMENTE com o JSON das mudanças/.test(c)) return 'director';
  if (/Sugira 3 ideias/.test(c)) return 'inspiration';
  if (/Complete a ficha/.test(c)) return 'complete';
  if (/"summary"/.test(c) && /"recap"/.test(c)) return 'summary';
  return 'turn';
};
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [], sizes = [], seenKeys = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/fonts|ERR_FAILED|ERR_INTERNET|Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route('https://api.anthropic.com/v1/messages', async (route) => {
    const rq = route.request(), body = JSON.parse(rq.postData());
    sizes.push(Buffer.byteLength(rq.postData() || ''));
    seenKeys.push(rq.headers()['x-api-key']);
    const r = await fetch(`http://127.0.0.1:${mockPort}/api/llm/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, task: taskOf(body) }) });
    const events = (await r.text()).split('\n\n').filter((e) => e.startsWith('data:')).map((e) => JSON.parse(e.slice(5)));
    const sse = events.filter((e) => e.type === 'token').map((e) => `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: e.text } })}\n\n`).join('');
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: sse });
  });

  await page.goto(base);
  console.log('pages: sem IA conectada');
  await page.waitForFunction(() => /Nenhuma IA conectada/.test(document.querySelector('#status').textContent));
  await page.click('#connBtn');
  await page.selectOption('#connDlg select', 'gemini');
  assert.match(await page.inputValue('#connDlg label:has-text("Endereço da API") input'), /generativelanguage\.googleapis\.com\/v1beta\/openai/);
  assert.match(await page.inputValue('#connDlg label:has-text("Modelo do narrador") input'), /gemini/);
  await page.selectOption('#connDlg select', 'anthropic');
  await page.fill('#connDlg input[type=password]', 'sk-ant-teste-local');
  await page.click('#connDlg .btn:not(.ghost)');
  await page.waitForFunction(() => /Claude/.test(document.querySelector('#status').textContent));
  console.log('  ✓ conectar IA grava só no aparelho e atualiza o status');
  console.log('pages: fluxos de jogo');
  await play(page, { exportJson: async (p) => {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#expBtn')]);
    return fs.readFileSync(await dl.path(), 'utf8');
  } });
  console.log('pages: backup real');
  await realBackup(page, { lastRequestSize: async () => sizes.at(-1) });
  await page.reload(); await page.waitForSelector('.item');
  console.log('  ✓ aventuras persistem no IndexedDB após recarregar (' + await page.locator('.item').count() + ')');
  if (!seenKeys.length || seenKeys.some((k) => k !== 'sk-ant-teste-local')) throw new Error('chave não foi enviada à API');
  const stored = await page.evaluate(() => localStorage.getItem('mi-conn'));
  if (!stored.includes('sk-ant-teste-local')) throw new Error('conexão não ficou guardada');
  console.log('pages: imagens das cenas (Gemini)');
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const prompts = [], gparts = [];
  await page.route(/generativelanguage\.googleapis\.com/, async (route) => {
    const parts = JSON.parse(route.request().postData()).contents[0].parts; gparts.push(parts); prompts.push(parts.at(-1).text);
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG } }] } }] }) });
  });
  const open1 = page.locator('.item', { hasText: 'Teste de Fumaça' });
  await open1.first().click();
  assert(await page.isHidden('#imgBtn'), 'sem chave do Gemini o botão fica escondido');
  await page.click('#connBtn');
  await page.fill('#connDlg input[type=password] >> nth=1', 'gemini-teste-local');
  await page.click('#connDlg .btn:not(.ghost)');
  await page.waitForFunction(() => !document.querySelector('#imgBtn').hidden);
  await page.evaluate(() => { localStorage.setItem('mestre-ia:imgGap', '0'); });
  const before = await page.locator('.sceneimg').count();
  await page.click('#imgBtn');
  await page.waitForFunction((n) => document.querySelectorAll('.sceneimg img[src^="blob:"]').length > n, before);
  console.log('  ✓ botão 🖼 Ilustrar gera e mostra a imagem');
  // automático: o diretor marca a cena como importante
  const n1 = await page.locator('.sceneimg').count();
  await page.click('.tab[data-m=say]'); await page.fill('#inp', 'Olho ao redor.'); await page.press('#inp', 'Enter');
  await page.waitForFunction((n) => document.querySelectorAll('.sceneimg').length > n, n1, { timeout: 15000 });
  console.log('  ✓ cena importante marcada pelo diretor ganha imagem sozinha');
  if (prompts.some((t) => !/Sem nudez e sem conteúdo sexual/.test(t) || !/SEMPRE o mesmo rosto/.test(t))) throw new Error('pedido sem a regra de segurança ou de consistência');
  if (!gparts.slice(1).some((p) => p.length > 1 && p[0].inlineData)) throw new Error('a segunda imagem não levou a anterior como referência: ' + JSON.stringify(gparts.map((p) => p.length)) + ' ' + prompts.map((t) => (t.match(/- [^:\n]+:/g) || []).join(',')).join(' | '));
  console.log('  ✓ pedido com regra de aparência fixa e imagem anterior como referência');
  await page.reload(); await page.locator('.item', { hasText: 'Teste de Fumaça' }).first().click(); await page.waitForSelector('.sceneimg img');
  console.log('  ✓ imagens ficam salvas com a aventura (' + await page.locator('.sceneimg').count() + ')');
  // teto da sessão
  await page.evaluate(() => { localStorage.setItem('mestre-ia:imgCap', '0'); });
  const n2 = await page.locator('.sceneimg').count();
  await page.fill('#inp', 'Sigo em frente.'); await page.press('#inp', 'Enter'); await page.waitForTimeout(2500);
  if (await page.locator('.sceneimg').count() !== n2) throw new Error('o teto da sessão foi ignorado');
  console.log('  ✓ teto por sessão respeitado');
  console.log('pages: manifest e service worker na subpasta');
  const man = await (await fetch(base + 'manifest.webmanifest')).json();
  if (man.start_url !== './' || man.display !== 'standalone') throw new Error('manifest inválido');
  for (const ic of man.icons) if (!(await fetch(new URL(ic.src, base))).ok) throw new Error('ícone ausente ' + ic.src);
  await page.waitForFunction(() => navigator.serviceWorker.ready.then((r) => r.scope.endsWith('/Mestre-ai/app/')), null, { timeout: 8000 });
  console.log('  ✓ manifest ok, SW com escopo /Mestre-ai/app/');
  if (errors.length) throw new Error('erros no console: ' + errors.join(' | '));
  console.log('OK pages');
} catch (e) { console.error(out); throw e; }
finally { await browser.close(); srv.kill(); web.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
