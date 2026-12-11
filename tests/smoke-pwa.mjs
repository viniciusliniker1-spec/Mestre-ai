// Sobe server/server.js com PROVIDER=mock e dados temporários, e joga pelo navegador.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, play, realBackup } from './flow.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mestre-pwa-'));
const port = 4100 + Math.floor(Math.random() * 500);
const env = { ...process.env, PROVIDER: 'mock', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, ELEVEN_API_KEY: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', PASSWORD: '' };
const srv = spawn('node', [path.join(ROOT, 'server/server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = ''; srv.stdout.on('data', (d) => (out += d)); srv.stderr.on('data', (d) => (out += d));
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/api/status')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }

// Servidores extras: senha, recusa de HOST público, importação da versão antiga
async function boot(extraEnv, dd) {
  const pt = 4700 + Math.floor(Math.random() * 400);
  const p = spawn('node', [path.join(ROOT, 'server/server.js')], { env: { ...env, PORT: String(pt), DATA_DIR: dd, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let o = ''; p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d));
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${pt}/api/status`); break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  return { p, b: `http://127.0.0.1:${pt}`, out: () => o };
}
async function extra() {
  console.log('pwa: senha, recusa de HOST público, importação antiga');
  // recusa de iniciar
  const bad = spawn('node', [path.join(ROOT, 'server/server.js')], { env: { ...env, PORT: '4999', HOST: '0.0.0.0', PASSWORD: '' }, stdio: 'ignore' });
  const code = await new Promise((r) => bad.on('exit', r));
  if (code === 0 || code === null) throw new Error('deveria recusar HOST público sem senha');
  console.log('  ✓ recusa iniciar com HOST público e sem PASSWORD');
  // sem senha: pedido com cabeçalho de túnel é recusado
  const r403 = await fetch(base + '/api/status', { headers: { 'x-forwarded-for': '1.2.3.4' } });
  if (r403.status !== 403) throw new Error('túnel sem senha deveria dar 403, deu ' + r403.status);
  console.log('  ✓ sem senha, pedido via túnel é recusado (403)');
  // com senha
  const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'mestre-pw-'));
  fs.writeFileSync(path.join(dd, 'velha.json'), JSON.stringify({ id: 'velha-1', title: 'Antiga', genre: 'x', messages: [{ role: 'assistant', content: 'Olá' }, { role: 'user', content: 'Oi' }] }));
  const s2 = await boot({ PASSWORD: 'segredo123' }, dd);
  try {
    const noAuth = await fetch(s2.b + '/api/adventures', { redirect: 'manual' });
    const api = await fetch(s2.b + '/api/store/adventures', { redirect: 'manual' });
    if (api.status !== 401) throw new Error('/api sem sessão deveria dar 401, deu ' + api.status);
    const home = await fetch(s2.b + '/', { redirect: 'manual' });
    if (home.status !== 302 || home.headers.get('location') !== '/login') throw new Error('/ deveria redirecionar ao login');
    if (!(await fetch(s2.b + '/manifest.webmanifest')).ok || !(await fetch(s2.b + '/sw.js')).ok) throw new Error('manifest/sw devem ser públicos');
    const wrong = await fetch(s2.b + '/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=errada', redirect: 'manual' });
    if (wrong.status !== 401) throw new Error('senha errada deveria dar 401');
    const ok = await fetch(s2.b + '/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' }, body: 'password=segredo123', redirect: 'manual' });
    const ck = ok.headers.get('set-cookie') || '';
    if (ok.status !== 303 || !/HttpOnly/.test(ck) || !/SameSite=Lax/.test(ck) || !/Secure/.test(ck)) throw new Error('cookie sem flags: ' + ck);
    const cookie = ck.split(';')[0];
    const good = await fetch(s2.b + '/api/store/adventures', { headers: { cookie } });
    const list = await good.json();
    if (!good.ok || !JSON.stringify(list).includes('Antiga')) throw new Error('aventura antiga não importada: ' + JSON.stringify(list));
    if (!fs.existsSync(path.join(dd, 'velha.json'))) throw new Error('original da versão antiga foi apagado');
    const forged = await fetch(s2.b + '/api/store/adventures', { headers: { cookie: 'mi_session=9999999999999.forjado' } });
    if (forged.status !== 401) throw new Error('cookie forjado aceito');
    console.log('  ✓ login: redirect, 401, senha errada, cookie com flags, cookie forjado, importação antiga');
  } finally { s2.p.kill(); fs.rmSync(dd, { recursive: true, force: true }); }
}

const browser = await chromium.launch();
try {
  const status = await (await fetch(base + '/api/status')).json();
  if (status.provider !== 'mock' || status.tts) throw new Error('status inesperado ' + JSON.stringify(status));
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/fonts|ERR_FAILED|ERR_INTERNET/.test(m.text()) && errors.push(m.text()));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  page.on('response', (r) => { if (r.status() === 404) errors.push('404 ' + r.url()); });
  const sizes = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/llm/stream')) sizes.push(Buffer.byteLength(r.postData() || '')); });
  await page.goto(base);
  console.log('pwa: fluxos de jogo');
  await play(page, { exportJson: async (p) => {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#expBtn')]);
    return fs.readFileSync(await dl.path(), 'utf8');
  } });
  console.log('pwa: backup real');
  await realBackup(page, { lastRequestSize: async () => sizes.at(-1) });
  // persistência: recarregar a página mantém as aventuras
  await page.reload();
  await page.waitForSelector('.item');
  console.log('  ✓ aventuras persistem após recarregar (' + await page.locator('.item').count() + ')');
  console.log('pwa: manifest, ícones, service worker');
  const man = await (await fetch(base + '/manifest.webmanifest')).json();
  if (!man.name || !man.icons?.length || man.display !== 'standalone') throw new Error('manifest inválido');
  for (const ic of man.icons) if (!(await fetch(new URL(ic.src, base + "/"))).ok) throw new Error('ícone ausente ' + ic.src);
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true), null, { timeout: 8000 });
  const cached = await page.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out; });
  if (cached.some((u) => u.startsWith('/api'))) throw new Error('/api no cache: ' + cached);
  console.log('  ✓ manifest ok, SW ativo, /api fora do cache');

  console.log('pwa: backup pelo servidor');
  const bk = await (await fetch(base + '/api/backup')).json();
  if (bk.app !== 'mestre-ia' || !bk.adventures.length) throw new Error('backup vazio');
  const r0 = await fetch(base + '/api/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 1 }) });
  if (r0.status !== 400) throw new Error('importação inválida deveria dar 400');
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'backup/mestre-ia-backup-2026-12-08.json'), 'utf8'));
  const r1 = await (await fetch(base + '/api/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(real) })).json();
  const bk2 = await (await fetch(base + '/api/backup')).json();
  const g = bk2.adventures.find((a) => a.title.includes('Glendor'));
  if (r1.imported !== real.adventures.length || !g || g.messages.length !== 367) throw new Error('roundtrip falhou');
  console.log('  ✓ backup real importado e exportado (Glendor 367 msgs)');
  if (status.image) throw new Error('image deveria estar desligado sem chave');
  const noImg = await fetch(base + '/api/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'x' }) });
  if (noImg.status !== 503) throw new Error('/api/image sem chave deveria dar 503, deu ' + noImg.status);
  {
    const adv = bk2.adventures[0], png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const put = await fetch(`${base}/api/store/adventures/${adv.id}/images/img1`, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: png });
    const get = await fetch(`${base}/api/store/adventures/${adv.id}/images/img1`);
    if (!put.ok || get.headers.get('content-type') !== 'image/png' || Buffer.compare(Buffer.from(await get.arrayBuffer()), png) !== 0) throw new Error('imagem não voltou igual');
    const bad = await fetch(`${base}/api/store/adventures/${adv.id}/images/..%2Fadv`);
    if (bad.ok) throw new Error('caminho de imagem inseguro aceito');
    console.log('  ✓ imagens da aventura: grava e lê, sem escapar da pasta; /api/image sem chave dá 503');
  }
  const lj = await (await fetch(base + '/api/llm/json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system: 'x', messages: [{ role: 'user', content: 'diretor de cena' }] }) })).json();
  if (!('json' in lj)) throw new Error('llm/json sem resposta');
  if (errors.length) throw new Error('erros no console: ' + errors.join(' | '));
  console.log('OK pwa');
  await extra();
} catch (e) { console.error(out); throw e; }
finally { await browser.close(); srv.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); }
