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

const browser = await chromium.launch();
try {
  const status = await (await fetch(base + '/api/status')).json();
  if (status.provider !== 'mock' || status.tts) throw new Error('status inesperado ' + JSON.stringify(status));
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/fonts|ERR_FAILED|ERR_INTERNET/.test(m.text()) && errors.push(m.text()));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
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
  if (errors.length) throw new Error('erros no console: ' + errors.join(' | '));
  console.log('OK pwa');
} catch (e) { console.error(out); throw e; }
finally { await browser.close(); srv.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); }
