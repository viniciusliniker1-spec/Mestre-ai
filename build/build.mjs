// Gera dist/artifact.html (tudo inline, para o claude.ai) e dist/pwa/ (para o servidor).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const CORE = ['dice', 'tags', 'speech', 'state', 'prompt', 'turn', 'backup'];
const safeJs = (s) => s.replace(/<\/script/gi, '<\\/script');

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,600;1,6..72,400&display=swap">`;

const css = read('src/ui/app.css');
const shell = read('src/ui/shell.html');
const js = (platform) => safeJs([...CORE.map((n) => read('src/core', n + '.js')), read('src/platform', platform + '.js'), read('src/ui/audio.js'), read('src/ui/app.js')].join('\n'));

fs.mkdirSync(path.join(ROOT, 'dist/pwa'), { recursive: true });

// Artefato: sem doctype nem <head> (o claude.ai monta o esqueleto)
fs.writeFileSync(path.join(ROOT, 'dist/artifact.html'),
  `<title>Mestre IA</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n${FONTS}\n<style>\n${css}\n</style>\n\n${shell}\n<script>\n${js('artifact')}\n</script>\n`);

// PWA: página completa
fs.writeFileSync(path.join(ROOT, 'dist/pwa/index.html'),
  `<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n<title>Mestre IA</title>\n${FONTS}\n<style>\n${css}\n</style>\n</head>\n<body>\n${shell}\n<script>\n${js('pwa')}\n</script>\n</body>\n</html>\n`);

for (const f of ['artifact.html', 'pwa/index.html']) console.log(f, (fs.statSync(path.join(ROOT, 'dist', f)).size / 1024).toFixed(0) + ' KB');
