// Mestre IA — servidor fino (API v2). Zero dependências (Node 18+).
// Guarda aventuras em arquivos, repassa o pedido ao modelo de IA em streaming e fala com a ElevenLabs.
// Toda a lógica do jogo (prompt, dados, memória) roda no navegador, em src/core.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
loadEnv();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const PASSWORD = process.env.PASSWORD || '';
const ELEVEN_KEY = process.env.ELEVEN_API_KEY || '';
const ELEVEN_MODEL = process.env.ELEVEN_MODEL || 'eleven_multilingual_v2';
const VOICES = {
  narrator: process.env.ELEVEN_NARRATOR_VOICE || 'jPNNDOpmwKmRH42gnBi8',
  female: process.env.ELEVEN_FEMALE_VOICE || 'YnkpRiB9vElBGP7oVHqm',
  male: process.env.ELEVEN_MALE_VOICE || process.env.ELEVEN_NARRATOR_VOICE || '',
};
// Vozes por personagem: ELEVEN_CAST_VOICES="isabela=<voice_id>,ana=<voice_id>" (nome sem acento e em minúsculas)
const normName = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const CAST_VOICES = Object.fromEntries((process.env.ELEVEN_CAST_VOICES ?? 'isabela=n2a9VtkZLl8j1FSXHsL7,bela=n2a9VtkZLl8j1FSXHsL7').split(',').map((p) => p.split('=').map((x) => x.trim())).filter(([k, v]) => k && /^[A-Za-z0-9]{10,40}$/.test(v || '')).map(([k, v]) => [normName(k), v]));
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash-image';
const PROVIDER = (process.env.PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : 'mock')).toLowerCase();
const MODEL = process.env.MODEL || (PROVIDER === 'anthropic' ? 'claude-sonnet-5-5' : 'gpt-4o');
const QUICK_MODEL = process.env.QUICK_MODEL || MODEL;
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const STATIC_DIR = path.resolve(process.env.STATIC_DIR || path.join(ROOT, 'dist', 'pwa'));

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
if (!PASSWORD && !LOOPBACK.has(HOST)) {
  console.error(`\nRecusado: HOST=${HOST} deixa o servidor aberto para a rede, e não há PASSWORD no .env.\nDefina PASSWORD=<uma senha forte> ou use HOST=127.0.0.1.\n`);
  process.exit(1);
}

function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
}

// ---------- Armazenamento: data/adventures/<id>/{adv.json,messages.json} ----------
const ADV_DIR = () => path.join(DATA_DIR, 'adventures');
const safeId = (id) => String(id).replace(/[^a-z0-9-]/gi, '');
const dirOf = (id) => path.join(ADV_DIR(), safeId(id));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f); };
const getAdv = (id) => readJson(path.join(dirOf(id), 'adv.json'), null);
const getMsgs = (id) => readJson(path.join(dirOf(id), 'messages.json'), []);
const listAdv = () => {
  let ids = []; try { ids = fs.readdirSync(ADV_DIR()); } catch {}
  return ids.map(getAdv).filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
};

// ---------- Provedores de LLM ----------
class LLMError extends Error { constructor(msg, code) { super(msg); this.code = code; } }
const codeFor = (status) => (status === 429 ? 'rate_limited' : status === 401 || status === 403 ? 'not_granted' : 'upstream_error');

async function* streamLLM({ system, messages, tier, task }) {
  const maxTokens = task === 'summary' ? 900 : 1400;
  const model = tier === 'quick' ? QUICK_MODEL : MODEL;
  if (PROVIDER === 'mock') { yield* mockStream(messages, task); return; }
  if (PROVIDER === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, ...(system ? { system } : {}), messages, stream: true }),
    });
    if (!r.ok) throw new LLMError(`Anthropic ${r.status}: ${(await r.text()).slice(0, 300)}`, codeFor(r.status));
    for await (const data of sseEvents(r.body)) {
      try {
        const j = JSON.parse(data);
        if (j.type === 'content_block_delta' && j.delta?.text) yield j.delta.text;
        else if (j.type === 'message_delta' && j.delta?.stop_reason === 'max_tokens') yield { truncated: true };
      } catch {}
    }
  } else {
    const r = await fetch(`${OPENAI_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model, max_tokens: maxTokens, stream: true, messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages] }),
    });
    if (!r.ok) throw new LLMError(`LLM ${r.status}: ${(await r.text()).slice(0, 300)}`, codeFor(r.status));
    for await (const data of sseEvents(r.body)) {
      if (data === '[DONE]') break;
      try {
        const c = JSON.parse(data).choices?.[0];
        if (c?.delta?.content) yield c.delta.content;
        if (c?.finish_reason === 'length') yield { truncated: true };
      } catch {}
    }
  }
}
async function* sseEvents(body) {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const ev = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = ev.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
      if (data) yield data;
    }
  }
}
// Modo de teste (sem chave): responde de acordo com o último tipo de jogada da transcrição
async function* mockStream(messages, task) {
  const content = messages[messages.length - 1]?.content || '';
  let text;
  if (task === 'summary') text = JSON.stringify({ summary: 'Situação: teste. Relações: nenhuma. Pendências: nenhuma.', recap: 'Anteriormente, na névoa...' });
  else if (task === 'director') text = JSON.stringify({ cast: [{ name: 'Lumi', gender: 'f', ageBand: 'jovem adulta', look: 'cabelo vermelho', speech: 'fala baixo e ri no fim', relation_delta: { afeto: 5 } }], state: { location: 'Taverna', time: 'noite', weather: 'chuva fina', ambience: 'chuva' }, scene: { important: true, characters: ['Ana', 'Lumi'], image: 'Ana e Lumi frente a frente numa taverna escura sob chuva fina' } });
  else if (task === 'inspiration') text = JSON.stringify({ ideas: ['Pergunto o nome dela', 'Examino a faca na mesa', 'Peço uma bebida'] });
  else if (task === 'complete') text = JSON.stringify({ description: 'Ana é alta, de olhar firme e passos silenciosos.', inventory: [{ name: 'Adaga', qty: 1 }, { name: 'Corda', qty: 2 }], hp: 12 });
  else {
    const t = content.split('# Sua tarefa')[0];
    const last = [...t.matchAll(/\[(PERGUNTAR|DADOS|FALAR|AGIR|INÍCIO)\]/g)].pop();
    const kind = last ? last[1] : '';
    if (kind === 'PERGUNTAR') text = 'Como Mestre: (modo de teste, sem IA conectada) você percebe o que um aventureiro atento perceberia.';
    else if (kind === 'DADOS') text = 'O resultado dos dados se reflete na cena: o destino responde ao seu esforço. (modo de teste)';
    else text = 'A névoa se abre diante de você.\n\n<fala de="Lumi" g="f">— Quem está aí? — sussurra uma mulher, ao longe.</fala>\n\nO mundo aguarda sua próxima decisão. (modo de teste: configure uma chave de API no .env)\n\n[[ROLAR d20 Percepção | notar algo escondido nas sombras]]';
  }
  for (const w of text.split(/(\s+)/)) { yield w; await new Promise((r) => setTimeout(r, 5)); }
}

// ---------- HTTP ----------
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const readBody = (req, limit = 20e6) => new Promise((ok, no) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > limit) { req.destroy(); no(new Error('corpo grande demais')); } else chunks.push(c); });
  req.on('end', () => { try { ok(n ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { no(e); } });
});
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon' };

// ---------- Acesso: senha com cookie assinado (funciona em PWA instalado, ao contrário do Basic Auth) ----------
const COOKIE = 'mi_session', MAX_AGE = 30 * 24 * 3600;
const SECRET = crypto.createHash('sha256').update('mestre-ia:' + (process.env.SESSION_SECRET || PASSWORD)).digest();
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const cookieOf = (req, name) => { const m = String(req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === name); return m ? m.slice(1).join('=') : ''; };
const newSession = () => { const exp = String(Date.now() + MAX_AGE * 1000); return exp + '.' + sign(exp); };
const validSession = (v) => { const [exp, sig] = String(v || '').split('.'); return !!(exp && sig && safeEq(sig, sign(exp)) && +exp > Date.now()); };
const isHttps = (req) => String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
const setCookie = (req, value, age) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${isHttps(req) ? '; Secure' : ''}`;
const PUBLIC = /^\/(login|logout|manifest\.webmanifest|sw\.js|icons\/[\w.-]+)$/;
const fails = new Map();   // ip -> { n, until }
const clientIp = (req) => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

// Sem senha, só serve o próprio computador: pedidos vindos de túnel/proxy ou de outro nome de host são recusados.
function localOnly(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  const forwarded = ['x-forwarded-for', 'x-forwarded-host', 'cf-connecting-ip', 'forwarded', 'x-real-ip'].some((h) => req.headers[h]);
  return LOOPBACK.has(host) && !forwarded;
}
const loginPage = (msg = '') => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0e1114"><title>Mestre IA · Entrar</title>
<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1114;color:#e9e6df;font:16px/1.5 system-ui,sans-serif;padding:16px}
form{width:min(360px,100%);background:#151a1f;border:1px solid #29313a;border-radius:14px;padding:26px}h1{margin:0 0 4px;font:600 28px Georgia,serif;color:#e5a94f}p{margin:0 0 18px;color:#97a0aa;font-size:14px}
input{width:100%;padding:12px;border-radius:10px;border:1px solid #29313a;background:#1c2229;color:inherit;font:inherit}input:focus{outline:2px solid #e5a94f;border-color:transparent}
button{width:100%;margin-top:12px;padding:12px;border:0;border-radius:10px;background:#e5a94f;color:#241703;font:600 16px system-ui}.err{color:#ff8f8f;margin:10px 0 0;font-size:14px}</style></head>
<body><form method="post" action="/login"><h1>Mestre IA</h1><p>Digite a senha para entrar.</p><input type="password" name="password" autocomplete="current-password" autofocus required aria-label="Senha"><button>Entrar</button>${msg ? `<div class="err" role="alert">${msg}</div>` : ''}</form></body></html>`;

async function handleAuth(req, res, p) {
  if (p === '/logout') { res.writeHead(303, { location: '/login', 'set-cookie': setCookie(req, '', 0) }); return res.end(); }
  if (req.method === 'POST') {
    const ip = clientIp(req), f = fails.get(ip);
    if (f && f.until > Date.now()) { res.writeHead(429, { 'content-type': 'text/html; charset=utf-8', 'retry-after': '60' }); return res.end(loginPage('Muitas tentativas. Espere um minuto.')); }
    const body = await new Promise((ok) => { let b = ''; req.on('data', (c) => { if (b.length < 4096) b += c; }); req.on('end', () => ok(b)); });
    const given = new URLSearchParams(body).get('password') || '';
    if (safeEq(crypto.createHash('sha256').update(given).digest('hex'), crypto.createHash('sha256').update(PASSWORD).digest('hex'))) {
      fails.delete(ip);
      res.writeHead(303, { location: '/', 'set-cookie': setCookie(req, newSession(), MAX_AGE) }); return res.end();
    }
    const n = (f ? f.n : 0) + 1; fails.set(ip, { n, until: n >= 5 ? Date.now() + 60000 : 0 });
    res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' }); return res.end(loginPage('Senha incorreta.'));
  }
  if (validSession(cookieOf(req, COOKIE))) { res.writeHead(303, { location: '/' }); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(loginPage());
}

async function handleTTS(req, res) {
  if (!ELEVEN_KEY) return json(res, 503, { error: 'ElevenLabs não configurado no .env.' });
  const b = await readBody(req);
  const text = String(b.text || '').replace(/<\/?f>/gi, '').trim().slice(0, 2500);
  const own = typeof b.voiceId === 'string' && /^[A-Za-z0-9]{10,40}$/.test(b.voiceId) ? b.voiceId : '';
  const first = normName(b.who).split('-')[0];
  const voice = own || CAST_VOICES[normName(b.who)] || CAST_VOICES[first] || VOICES[b.voice] || VOICES.narrator;
  if (!text || !voice) return json(res, 400, { error: 'Texto ou voz ausente.' });
  // vozes femininas ficam mais expressivas e joviais
  const young = voice !== VOICES.narrator && voice !== VOICES.male;
  const key = crypto.createHash('sha1').update([voice, ELEVEN_MODEL, young ? 'y' : '', text].join('|')).digest('hex');
  const cacheFile = path.join(DATA_DIR, 'tts-cache', key + '.mp3');
  if (fs.existsSync(cacheFile)) { res.writeHead(200, { 'content-type': 'audio/mpeg' }); return fs.createReadStream(cacheFile).pipe(res); }
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': ELEVEN_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: ELEVEN_MODEL, voice_settings: young ? { stability: 0.35, similarity_boost: 0.8, style: 0.4, use_speaker_boost: true } : { stability: 0.5, similarity_boost: 0.8 } }),
  });
  if (!r.ok) { console.error('ElevenLabs', r.status, (await r.text()).slice(0, 300)); return json(res, 502, { error: `ElevenLabs respondeu ${r.status}` }); }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, buf);
  res.writeHead(200, { 'content-type': 'audio/mpeg' }); res.end(buf);
}

async function handleLLM(req, res) {
  const b = await readBody(req);
  if (!Array.isArray(b.messages) || !b.messages.length) return json(res, 400, { error: 'messages ausente.' });
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  let truncated = false;
  try {
    for await (const t of streamLLM({ system: b.system || '', messages: b.messages, tier: b.tier, task: b.task })) {
      if (typeof t === 'string') send({ type: 'token', text: t }); else if (t.truncated) truncated = true;
    }
    send({ type: 'done', truncated });
  } catch (e) {
    console.error('LLM:', e.message);
    send({ type: 'error', code: e.code || 'upstream_error', error: String(e.message || e) });
  }
  res.end();
}

// ---------- Imagens das cenas (Gemini) ----------
async function handleImage(req, res) {
  if (!GEMINI_KEY) return json(res, 503, { error: 'Gemini não configurado no .env.' });
  const b = await readBody(req);
  const prompt = String(b.prompt || '').slice(0, 4000);
  const refs = (Array.isArray(b.refs) ? b.refs : []).slice(0, 3).filter((x) => x && /^image\/(png|jpeg|webp)$/.test(x.mime) && typeof x.data === 'string').map((x) => ({ inlineData: { mimeType: x.mime, data: x.data } }));
  if (!prompt) return json(res, 400, { error: 'Pedido de imagem vazio.' });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
    body: JSON.stringify({ contents: [{ parts: [...refs, { text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }),
  });
  if (!r.ok) { console.error('Gemini', r.status, (await r.text()).slice(0, 200)); return json(res, 502, { error: r.status === 429 ? 'Limite do Gemini atingido. Tente mais tarde.' : `Gemini ${r.status}` }); }
  const j = await r.json().catch(() => ({}));
  const part = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).find((x) => x.inlineData || x.inline_data);
  const d = part && (part.inlineData || part.inline_data);
  if (!d || !d.data) return json(res, 502, { error: 'O Gemini não gerou imagem para esta cena.' });
  res.writeHead(200, { 'content-type': d.mimeType || d.mime_type || 'image/png' }); res.end(Buffer.from(d.data, 'base64'));
}
const readRaw = (req, limit = 12e6) => new Promise((ok, no) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > limit) { req.destroy(); no(new Error('imagem grande demais')); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
});
async function handleImageStore(req, res, m) {
  const [, advId, imgId] = m;
  if (!getAdv(advId)) return json(res, 404, { error: 'Aventura não encontrada.' });
  const dir = path.join(dirOf(advId), 'images'), file = path.join(dir, imgId);
  if (req.method === 'PUT') {
    fs.mkdirSync(dir, { recursive: true });
    const type = /^image\/(png|jpeg|webp)$/.test(req.headers['content-type'] || '') ? req.headers['content-type'] : 'image/png';
    fs.writeFileSync(file, await readRaw(req)); fs.writeFileSync(file + '.type', type);
    return json(res, 200, { ok: true });
  }
  if (req.method === 'GET') {
    if (!fs.existsSync(file)) return json(res, 404, { error: 'Imagem não encontrada.' });
    res.writeHead(200, { 'content-type': fs.existsSync(file + '.type') ? fs.readFileSync(file + '.type', 'utf8') : 'image/png', 'cache-control': 'private, max-age=31536000, immutable' });
    return fs.createReadStream(file).pipe(res);
  }
  return json(res, 405, { error: 'Método não permitido.' });
}

async function handleStore(req, res, p) {
  let m;
  if ((m = p.match(/^\/api\/store\/adventures$/))) {
    if (req.method === 'GET') return json(res, 200, listAdv());
    if (req.method === 'POST') {
      const { adv } = await readBody(req);
      if (!adv || !adv.id || !adv.title) return json(res, 400, { error: 'Aventura inválida.' });
      writeJson(path.join(dirOf(adv.id), 'adv.json'), adv);
      if (!fs.existsSync(path.join(dirOf(adv.id), 'messages.json'))) writeJson(path.join(dirOf(adv.id), 'messages.json'), []);
      return json(res, 201, { ok: true });
    }
  }
  if ((m = p.match(/^\/api\/store\/adventures\/([\w-]+)$/))) {
    const a = getAdv(m[1]); if (!a) return json(res, 404, { error: 'Aventura não encontrada.' });
    if (req.method === 'PATCH') { const { patch } = await readBody(req); writeJson(path.join(dirOf(m[1]), 'adv.json'), { ...a, ...patch, id: a.id }); return json(res, 200, { ok: true }); }
    if (req.method === 'DELETE') { fs.rmSync(dirOf(m[1]), { recursive: true, force: true }); return json(res, 200, { ok: true }); }
  }
  if ((m = p.match(/^\/api\/store\/adventures\/([\w-]+)\/images\/([\w-]+)$/))) return handleImageStore(req, res, m);
  if ((m = p.match(/^\/api\/store\/adventures\/([\w-]+)\/messages$/))) {
    if (!getAdv(m[1])) return json(res, 404, { error: 'Aventura não encontrada.' });
    if (req.method === 'GET') return json(res, 200, getMsgs(m[1]));
    if (req.method === 'POST') {
      const { messages } = await readBody(req);
      const cur = getMsgs(m[1]);
      const byI = new Map(cur.map((x) => [x.i, x]));
      for (const x of messages || []) byI.set(x.i, x);
      writeJson(path.join(dirOf(m[1]), 'messages.json'), [...byI.values()].sort((x, y) => x.i - y.i));
      return json(res, 200, { ok: true });
    }
  }
  if ((m = p.match(/^\/api\/store\/adventures\/([\w-]+)\/trim$/)) && req.method === 'POST') {
    if (!getAdv(m[1])) return json(res, 404, { error: 'Aventura não encontrada.' });
    const { keep } = await readBody(req);
    writeJson(path.join(dirOf(m[1]), 'messages.json'), getMsgs(m[1]).filter((x) => x.i < keep));
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: 'Rota não encontrada.' });
}

// Lê um objeto JSON solto no texto (aceita cercas de código e texto em volta)
function extractJson(text) {
  const t = String(text || '').replace(/```(?:json)?/gi, '');
  const i = t.indexOf('{'), j = t.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try { const o = JSON.parse(t.slice(i, j + 1)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
}
async function handleLLMJson(req, res) {
  const b = await readBody(req);
  if (!Array.isArray(b.messages) || !b.messages.length) return json(res, 400, { error: 'messages ausente.' });
  let text = '';
  try { for await (const t of streamLLM({ system: b.system || '', messages: b.messages, tier: b.tier || 'quick', task: b.task })) if (typeof t === 'string') text += t; }
  catch (e) { console.error('LLM:', e.message); return json(res, 502, { error: String(e.message || e), code: e.code || 'upstream_error' }); }
  json(res, 200, { json: extractJson(text), text });
}

// Backup no mesmo formato do artefato: o arquivo vai e volta entre as duas versões
function handleBackup(req, res) {
  if (req.method === 'GET') {
    const doc = { app: 'mestre-ia', version: 1, exportedAt: new Date().toISOString(), adventures: listAdv().map((a) => ({ ...a, messages: getMsgs(a.id) })) };
    res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="mestre-ia-backup-${doc.exportedAt.slice(0, 10)}.json"` });
    return res.end(JSON.stringify(doc, null, 1));
  }
  if (req.method === 'POST') return readBody(req, 100e6).then((doc) => {
    if (!doc || doc.app !== 'mestre-ia' || !Array.isArray(doc.adventures)) return json(res, 400, { error: 'Esse arquivo não é um backup do Mestre IA.' });
    let n = 0;
    for (const a of doc.adventures) {
      const { messages = [], ...adv } = a;
      if (!adv.id || !adv.title) continue;
      writeJson(path.join(dirOf(adv.id), 'adv.json'), adv);
      writeJson(path.join(dirOf(adv.id), 'messages.json'), [...messages].sort((x, y) => (x.i ?? 0) - (y.i ?? 0)));
      n++;
    }
    json(res, 200, { imported: n });
  });
  return json(res, 405, { error: 'Método não permitido.' });
}

// Aventuras da versão antiga (data/<id>.json com as mensagens dentro) viram o formato novo. Os originais ficam onde estão.
function importLegacy() {
  let files = []; try { files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')); } catch { return; }
  let n = 0;
  for (const f of files) {
    const old = readJson(path.join(DATA_DIR, f), null);
    if (!old || !old.id || !old.title || !Array.isArray(old.messages) || getAdv(old.id)) continue;
    const { messages, ...adv } = old;
    writeJson(path.join(dirOf(old.id), 'adv.json'), adv);
    writeJson(path.join(dirOf(old.id), 'messages.json'), messages.map((m, i) => ({ ...m, i })));
    n++;
  }
  if (n) console.log(`Importei ${n} aventura(s) da versão antiga.`);
}
importLegacy();

const server = http.createServer(async (req, res) => {
  try {
    const p = new URL(req.url, 'http://x').pathname;
    if (!PASSWORD) {
      if (!localOnly(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Defina PASSWORD no .env para abrir o Mestre IA fora deste computador.'); }
    } else {
      if (p === '/login' || p === '/logout') return await handleAuth(req, res, p);
      if (!PUBLIC.test(p) && !validSession(cookieOf(req, COOKIE))) {
        if (p.startsWith('/api/')) return json(res, 401, { error: 'Sessão expirada. Entre de novo.', login: true });
        res.writeHead(302, { location: '/login' }); return res.end();
      }
    }
    if (p === '/api/status') return json(res, 200, { provider: PROVIDER, model: PROVIDER === 'mock' ? null : MODEL, tts: !!(ELEVEN_KEY && VOICES.narrator), voices: Object.keys(VOICES).filter((k) => VOICES[k]), auth: !!PASSWORD, image: !!GEMINI_KEY });
    if (p === '/api/backup') return await handleBackup(req, res);
    if (p === '/api/llm/json' && req.method === 'POST') return await handleLLMJson(req, res);
    if (p === '/api/image' && req.method === 'POST') return await handleImage(req, res);
    if (p === '/api/tts' && req.method === 'POST') return await handleTTS(req, res);
    if (p === '/api/llm/stream' && req.method === 'POST') return await handleLLM(req, res);
    if (p.startsWith('/api/store/')) return await handleStore(req, res, p);
    if (p.startsWith('/api/')) return json(res, 404, { error: 'Rota não encontrada.' });

    const rel = decodeURIComponent(p === '/' ? 'index.html' : p.slice(1));
    const fp = path.resolve(STATIC_DIR, rel);
    if (!fp.startsWith(STATIC_DIR + path.sep) || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: String(e.message || e) }); else res.end();
  }
});

server.listen(PORT, HOST, () => console.log(`Mestre IA rodando em http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  [provedor: ${PROVIDER}${PROVIDER === 'mock' ? ' — modo de teste, sem IA' : ', modelo: ' + MODEL}]`));
