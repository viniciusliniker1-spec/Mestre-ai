// Gera os ícones do PWA (PNG) a partir dos SVG em assets/. Só precisa rodar quando o SVG mudar;
// os PNG ficam no repositório. Usa o Playwright (só para desenvolvimento).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(ROOT, 'assets/icons');
fs.mkdirSync(out, { recursive: true });
const jobs = [['icon.svg', 'icon-192.png', 192], ['icon.svg', 'icon-512.png', 512], ['icon-maskable.svg', 'icon-maskable-512.png', 512], ['icon.svg', 'apple-touch-icon.png', 180]];
const browser = await chromium.launch();
try {
  for (const [svg, name, size] of jobs) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const data = fs.readFileSync(path.join(ROOT, 'assets', svg), 'utf8');
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${data}`);
    await page.screenshot({ path: path.join(out, name), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    await page.close();
    console.log(name, size + 'px');
  }
} finally { await browser.close(); }
fs.copyFileSync(path.join(ROOT, 'assets/icon.svg'), path.join(out, 'icon.svg'));
