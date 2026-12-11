// Gera dist/artifact.html (tudo inline, para o claude.ai) e dist/pwa/ (para o servidor).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const CORE = ['dice', 'tags', 'speech', 'state', 'prompt', 'images', 'turn', 'backup'];
const safeJs = (s) => s.replace(/<\/script/gi, '<\\/script');

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,600;1,6..72,400&display=swap">`;

const css = read('src/ui/app.css');
const shell = read('src/ui/shell.html');
const js = (platform) => safeJs([...CORE.map((n) => read('src/core', n + '.js')), read('src/platform/browsertts.js'), ...[].concat(platform).map((n) => read('src/platform', n + '.js')), read('src/ui/audio.js'), read('src/ui/app.js')].join('\n'));

fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });

// Artefato: sem doctype nem <head> (o claude.ai monta o esqueleto)
fs.writeFileSync(path.join(ROOT, 'dist/artifact.html'),
  `<title>Mestre IA</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n${FONTS}\n<style>\n${css}\n</style>\n\n${shell}\n<script>\n${js('artifact')}\n</script>\n`);

// Versões para navegador: "pwa" (com servidor) e "pages" (sem servidor, para o GitHub Pages)
const TARGETS = { pwa: ['pwa'], pages: ['pwa', 'pages'] };
for (const [name, platforms] of Object.entries(TARGETS)) {
  const out = path.join(ROOT, 'dist', name);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'icons'), { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'),
    `<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n<title>Mestre IA</title>\n<meta name="theme-color" content="#0e1114">\n<meta name="description" content="RPG de texto com mestre de IA">\n<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icons/icon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="Mestre IA">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n${FONTS}\n<style>\n${css}\n</style>\n</head>\n<body>\n${shell}\n<script>\n${js(platforms)}\n</script>\n</body>\n</html>\n`);
  for (const f of fs.readdirSync(path.join(ROOT, 'assets/icons'))) fs.copyFileSync(path.join(ROOT, 'assets/icons', f), path.join(out, 'icons', f));
  fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
    name: 'Mestre IA', short_name: 'Mestre IA', description: 'RPG de texto com mestre de IA',
    lang: 'pt-BR', start_url: './', scope: './', id: './', display: 'standalone', orientation: 'any',
    background_color: '#0e1114', theme_color: '#0e1114',
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, null, 2));
  const version = crypto.createHash('sha1').update(fs.readFileSync(path.join(out, 'index.html'))).digest('hex').slice(0, 10);
  fs.writeFileSync(path.join(out, 'sw.js'), read('src/platform/sw.js').replace('__VERSION__', version));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
}
// GitHub Pages publica a pasta docs/ da branch
fs.rmSync(path.join(ROOT, 'docs/app'), { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'dist/pages'), path.join(ROOT, 'docs/app'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs/.nojekyll'), '');
fs.writeFileSync(path.join(ROOT, 'docs/index.html'), '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=app/"><title>Mestre IA</title><a href="app/">Abrir o Mestre IA</a>\n');

for (const f of ['artifact.html', 'pwa/index.html', 'pages/index.html']) console.log(f, (fs.statSync(path.join(ROOT, 'dist', f)).size / 1024).toFixed(0) + ' KB');
