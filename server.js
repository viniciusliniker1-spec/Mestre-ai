// Mestre IA — RPG de texto com narrador de IA. Zero dependências (Node 18+).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- Config ----------
loadEnv();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';   // use HOST=0.0.0.0 para acessar de outros aparelhos
const PASSWORD = process.env.PASSWORD || '';
// ElevenLabs (voz). Duas vozes: narrador (masculina) e personagens femininas.
const ELEVEN_KEY = process.env.ELEVEN_API_KEY || '';
const ELEVEN_MODEL = process.env.ELEVEN_MODEL || 'eleven_multilingual_v2';
const VOICES = { narrator: process.env.ELEVEN_NARRATOR_VOICE || '', female: process.env.ELEVEN_FEMALE_VOICE || '' };    // se definida, o site pede usuário (qualquer) e esta senha
const PROVIDER = (process.env.PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : 'mock')).toLowerCase();
const MODEL = process.env.MODEL || (PROVIDER === 'anthropic' ? 'claude-sonnet-5-5' : 'gpt-4o');
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const DATA_DIR = path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const RECENT_KEEP = 20;       // mensagens recentes mantidas literalmente no contexto
const SUMMARIZE_AT = 36;      // ao passar disso, as mais antigas viram resumo

function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
}

// ---------- Persistência (JSON simples) ----------
const file = (id) => path.join(DATA_DIR, id.replace(/[^a-z0-9-]/gi, '') + '.json');
const loadAdv = (id) => { try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return null; } };
const saveAdv = (a) => fs.writeFileSync(file(a.id), JSON.stringify(a, null, 2));
const listAdv = () => fs.readdirSync(DATA_DIR).filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')))
  .sort((a, b) => b.updatedAt - a.updatedAt)
  .map(({ id, title, genre, character, updatedAt, mature, messages }) => ({ id, title, genre, character: character?.name, updatedAt, mature, turns: messages.length }));

// ---------- Dados ----------
function rollDice(sides, count = 1, modifier = 0) {
  const rolls = Array.from({ length: count }, () => crypto.randomInt(1, sides + 1));
  const sum = rolls.reduce((a, b) => a + b, 0);
  const total = sum + modifier;
  let tier = null;
  if (sides === 20 && count === 1) {
    const r = rolls[0];
    tier = r === 20 ? 'crítico' : r === 1 ? 'falha crítica' : total >= 15 ? 'sucesso' : total >= 10 ? 'sucesso parcial' : 'falha';
  }
  return { sides, count, rolls, modifier, total, tier };
}
const diceLabel = (d) => `${d.count}d${d.sides}${d.modifier ? (d.modifier > 0 ? '+' : '') + d.modifier : ''}`;
const diceText = (d, reason) =>
  `🎲 ${diceLabel(d)}${reason ? ` (${reason})` : ''}: [${d.rolls.join(', ')}]${d.modifier ? ` ${d.modifier > 0 ? '+' : '-'} ${Math.abs(d.modifier)}` : ''} = ${d.total}${d.tier ? ` — ${d.tier.toUpperCase()}` : ''}`;

// ---------- Prompt do mestre ----------
function systemPrompt(a) {
  const c = a.character || {};
  const attrs = Object.entries(c.attributes || {}).map(([k, v]) => `${k} ${v >= 0 ? '+' : ''}${v}`).join(', ');
  return `Você é o MESTRE de um RPG de texto interativo, em português do Brasil. Você narra o mundo, interpreta todos os personagens não-jogadores e conduz a história reagindo às ações do jogador.

# Aventura
Título: ${a.title}
Gênero/tom: ${a.genre || 'livre'}
Premissa: ${a.premise}
Estilo do narrador: ${a.narratorStyle || 'envolvente, descritivo e imersivo'}

# Personagem do jogador
Nome: ${c.name || 'Aventureiro'}
Descrição: ${c.description || '(não informada)'}
Atributos: ${attrs || 'sem atributos definidos'}

# Regras de narração
- NUNCA decida falas, pensamentos ou ações do personagem do jogador. Narre apenas o mundo, os NPCs e as consequências.
- Cada resposta tem 1 a 4 parágrafos. Termine deixando espaço para o jogador agir. Não ofereça menus de opções, a menos que o jogador peça.
- O jogador usa quatro tipos de entrada, sempre marcados no início da mensagem:
  • [FALAR] — o personagem diz isso em voz alta. Os NPCs reagem ao que foi dito.
  • [AGIR] — o personagem tenta fazer isso. Narre o resultado.
  • [PERGUNTAR] — pergunta fora do personagem ao Mestre (regras, o que o personagem percebe, lembranças, dúvidas). Responda direto e brevemente como Mestre, SEM avançar a história e sem inventar consequências.
  • [DADOS] — resultado de uma rolagem real. RESPEITE o resultado estritamente: falha crítica é desastre, falha e sucesso parcial têm custo, sucesso funciona, crítico é extraordinário. Nunca ignore ou reinterprete os dados.
- Quando uma ação for arriscada e o resultado incerto, e o jogador não tiver rolado, peça uma rolagem ao final da resposta no formato exato [[ROLAR d20 Atributo | motivo curto]] (ex.: [[ROLAR d20 Destreza | escalar o muro molhado]]). Peça no máximo uma por resposta e não narre o desfecho antes da rolagem. Ações triviais não exigem dados.
- Mantenha a continuidade: lembre nomes, lugares, promessas e consequências anteriores.
- VOZES: sempre que um personagem FEMININO (NPC) falar em voz alta, coloque a fala inteira entre as tags <f> e </f>, mantendo travessão ou aspas dentro da tag (ex.: <f>— Quem é você?</f>). Falas de personagens masculinos e todo o texto de narração ficam SEM tag. Nunca use essas tags para o personagem do jogador.
${a.mature
  ? `
# Conteúdo adulto
Esta é uma ficção privada para um adulto. Temas maduros são permitidos: violência gráfica, horror, linguagem forte e cenas românticas e sexuais explícitas quando o jogador as conduzir ou a trama as pedir. Escreva-as com naturalidade e sem moralizar, sem avisos nem interrupções para pedir confirmação. Regra inegociável: todo personagem em cena sexual ou erótica é um adulto (18+) — nunca escreva conteúdo sexual envolvendo menores, e, se isso for sugerido, conduza a cena para outro rumo na própria narrativa.`
  : `
# Conteúdo
Mantenha o conteúdo adequado: sem cenas sexuais explícitas e com violência moderada.`}
${a.summary ? `\n# Resumo da história até agora\n${a.summary}` : ''}`;
}

// ---------- Mensagens → contexto do LLM ----------
function toLLMMessages(a) {
  const out = [];
  const push = (role, text) => {
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n\n' + text;
    else out.push({ role, content: text });
  };
  const msgs = a.messages.slice(a.summarizedUpTo || 0);
  for (const m of msgs) {
    if (m.type === 'narrator') push('assistant', m.text);
    else if (m.type === 'master') push('assistant', `(Resposta do Mestre a uma pergunta fora do personagem) ${m.text}`);
    else push('user', m.text);
  }
  if (!out.length || out[0].role !== 'user') out.unshift({ role: 'user', content: '[Início da aventura]' });
  return out;
}

// ---------- Provedores de LLM ----------
async function* streamLLM(system, messages, maxTokens = 1200) {
  if (PROVIDER === 'mock') { yield* mockStream(messages); return; }
  if (PROVIDER === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages, stream: true }),
    });
    if (!r.ok) throw new Error(`Anthropic ${r.status}: ${await r.text()}`);
    for await (const data of sseEvents(r.body)) {
      try { const j = JSON.parse(data); if (j.type === 'content_block_delta' && j.delta?.text) yield j.delta.text; } catch {}
    }
  } else {
    const r = await fetch(`${OPENAI_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, stream: true, messages: [{ role: 'system', content: system }, ...messages] }),
    });
    if (!r.ok) throw new Error(`LLM ${r.status}: ${await r.text()}`);
    for await (const data of sseEvents(r.body)) {
      if (data === '[DONE]') break;
      try { const t = JSON.parse(data).choices?.[0]?.delta?.content; if (t) yield t; } catch {}
    }
  }
}
async function completeLLM(system, messages, maxTokens = 700) {
  let s = ''; for await (const t of streamLLM(system, messages, maxTokens)) s += t; return s;
}
async function* sseEvents(body) {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const ev = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = ev.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
      if (data) yield data;
    }
  }
}
// Modo de teste sem chave de API
async function* mockStream(messages) {
  const last = messages[messages.length - 1]?.content || '';
  let text;
  if (last.includes('[PERGUNTAR]')) text = 'Como Mestre: (modo de teste, sem IA conectada) você percebe o que um aventureiro atento perceberia.';
  else if (last.includes('[DADOS]')) text = 'O resultado dos dados se reflete na cena: o destino responde ao seu esforço. (modo de teste)';
  else text = 'A névoa se abre diante de você.\n\n<f>— Quem está aí? — sussurra uma mulher, ao longe.</f>\n\nO mundo aguarda sua próxima decisão. (modo de teste: configure uma chave de API no .env para ativar o Mestre de verdade)\n\n[[ROLAR d20 Percepção | notar algo escondido nas sombras]]';
  for (const w of text.split(/(\s+)/)) { yield w; await new Promise(r => setTimeout(r, 15)); }
}

// ---------- Resumo / memória de longo prazo ----------
async function maybeSummarize(a) {
  const from = a.summarizedUpTo || 0;
  if (a.messages.length - from < SUMMARIZE_AT) return;
  const upTo = a.messages.length - RECENT_KEEP;
  const chunk = a.messages.slice(from, upTo).map(m => `${m.type === 'narrator' ? 'MESTRE' : m.type === 'master' ? 'MESTRE (fora do personagem)' : 'JOGADOR'}: ${m.text}`).join('\n');
  try {
    const sum = await completeLLM(
      'Você resume sessões de RPG de forma densa e fiel, em português, preservando: nomes, lugares, relações, itens, promessas, segredos, ferimentos, decisões e o estado atual da cena. Sem enfeites.',
      [{ role: 'user', content: `Resumo anterior:\n${a.summary || '(nenhum)'}\n\nNovos eventos:\n${chunk}\n\nEscreva o resumo atualizado e completo (máx. 400 palavras).` }], 900);
    if (sum.trim()) { a.summary = sum.trim(); a.summarizedUpTo = upTo; saveAdv(a); }
  } catch (e) { console.error('Falha ao resumir:', e.message); }
}

// ---------- HTTP ----------
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const readBody = (req) => new Promise((ok, no) => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { no(e); } }); });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  try {
    if (PASSWORD) {
      const given = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':');
      const a = Buffer.from(given), b = Buffer.from(PASSWORD);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="Mestre IA"' }); return res.end('Senha necessária'); }
    }
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;

    if (p === '/api/status') return json(res, 200, { provider: PROVIDER, model: PROVIDER === 'mock' ? null : MODEL, tts: !!(ELEVEN_KEY && VOICES.narrator) });

    // Texto -> voz (ElevenLabs), com cache em disco para não gastar créditos ao reouvir
    if (p === '/api/tts' && req.method === 'POST') {
      if (!ELEVEN_KEY) return json(res, 503, { error: 'ElevenLabs não configurado no .env.' });
      const b = await readBody(req);
      const text = String(b.text || '').replace(/<\/?f>/gi, '').trim().slice(0, 2500);
      const voice = (b.voice === 'female' ? VOICES.female : VOICES.narrator) || VOICES.narrator;
      if (!text || !voice) return json(res, 400, { error: 'Texto ou voz ausente.' });
      const key = crypto.createHash('sha1').update([voice, ELEVEN_MODEL, text].join('|')).digest('hex');
      const cacheFile = path.join(DATA_DIR, 'tts-cache', key + '.mp3');
      if (fs.existsSync(cacheFile)) { res.writeHead(200, { 'content-type': 'audio/mpeg' }); return fs.createReadStream(cacheFile).pipe(res); }
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
        method: 'POST',
        headers: { 'xi-api-key': ELEVEN_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: ELEVEN_MODEL, voice_settings: { stability: 0.5, similarity_boost: 0.8 } }),
      });
      if (!r.ok) { console.error('ElevenLabs', r.status, (await r.text()).slice(0, 300)); return json(res, 502, { error: `ElevenLabs respondeu ${r.status}` }); }
      const buf = Buffer.from(await r.arrayBuffer());
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, buf);
      res.writeHead(200, { 'content-type': 'audio/mpeg' }); return res.end(buf);
    }

    if (p === '/api/adventures' && req.method === 'GET') return json(res, 200, listAdv());
    if (p === '/api/adventures' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.title || !b.premise) return json(res, 400, { error: 'Título e premissa são obrigatórios.' });
      const a = {
        id: crypto.randomUUID(), title: b.title, genre: b.genre || '', premise: b.premise,
        narratorStyle: b.narratorStyle || '', mature: !!b.mature,
        character: { name: b.character?.name || 'Aventureiro', description: b.character?.description || '', attributes: b.character?.attributes || {} },
        messages: [], summary: '', summarizedUpTo: 0, createdAt: Date.now(), updatedAt: Date.now(),
      };
      saveAdv(a); return json(res, 201, a);
    }

    let m = p.match(/^\/api\/adventures\/([\w-]+)$/);
    if (m) {
      const a = loadAdv(m[1]); if (!a) return json(res, 404, { error: 'Aventura não encontrada.' });
      if (req.method === 'GET') return json(res, 200, a);
      if (req.method === 'DELETE') { fs.unlinkSync(file(a.id)); return json(res, 200, { ok: true }); }
      if (req.method === 'PATCH') {
        const b = await readBody(req);
        for (const k of ['title', 'narratorStyle', 'mature']) if (k in b) a[k] = k === 'mature' ? !!b[k] : b[k];
        saveAdv(a); return json(res, 200, a);
      }
    }

    // Desfazer a última jogada (remove o último turno do jogador e a resposta)
    m = p.match(/^\/api\/adventures\/([\w-]+)\/undo$/);
    if (m && req.method === 'POST') {
      const a = loadAdv(m[1]); if (!a) return json(res, 404, { error: 'Aventura não encontrada.' });
      let i = a.messages.length - 1;
      while (i >= 0 && ['narrator', 'master'].includes(a.messages[i].type)) i--;
      // remove entradas do jogador até a última resposta anterior
      while (i >= 0 && !['narrator', 'master'].includes(a.messages[i].type)) i--;
      a.messages = a.messages.slice(0, Math.max(i + 1, a.summarizedUpTo || 0));
      saveAdv(a); return json(res, 200, a);
    }

    // Turno: falar / agir / perguntar / dados — resposta em streaming (SSE)
    m = p.match(/^\/api\/adventures\/([\w-]+)\/turn$/);
    if (m && req.method === 'POST') {
      const a = loadAdv(m[1]); if (!a) return json(res, 404, { error: 'Aventura não encontrada.' });
      const b = await readBody(req);
      const text = String(b.text || '').trim();
      const mode = ['say', 'act', 'ask', 'roll'].includes(b.mode) ? b.mode : 'act';
      const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

      if (mode !== 'roll' && !text && !(mode === 'act' && b.autoStart)) return json(res, 400, { error: 'Escreva algo.' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });

      const added = [];
      const add = (msg) => { msg.t = Date.now(); a.messages.push(msg); added.push(msg); send({ type: 'message', message: msg }); };

      if (b.autoStart) {
        a.messages.push({ type: 'player', mode: 'start', text: '[INÍCIO] Comece a aventura: descreva a cena de abertura em 2 a 3 parágrafos, apresente o cenário e termine convidando o jogador a agir.', hidden: true, t: Date.now() });
      } else if (mode === 'say') add({ type: 'player', mode, text: `[FALAR] ${a.character.name}: "${text}"`, display: text });
      else if (mode === 'ask') add({ type: 'player', mode, text: `[PERGUNTAR] ${text}`, display: text });
      else if (mode === 'act') {
        let line = `[AGIR] ${text}`;
        add({ type: 'player', mode, text: line, display: text });
        if (b.attribute !== undefined && b.attribute !== '') {
          const mod = Number(a.character.attributes?.[b.attribute] ?? 0);
          const d = rollDice(20, 1, mod);
          add({ type: 'dice', mode: 'roll', text: `[DADOS] ${diceText(d, b.attribute)}`, display: diceText(d, b.attribute), dice: d });
        }
      } else if (mode === 'roll') {
        const sides = [4, 6, 8, 10, 12, 20, 100].includes(+b.sides) ? +b.sides : 20;
        const count = Math.min(Math.max(+b.count || 1, 1), 10);
        let mod = Number.isFinite(+b.modifier) ? +b.modifier : 0;
        if (b.attribute) mod += Number(a.character.attributes?.[b.attribute] ?? 0);
        const d = rollDice(sides, count, mod);
        const label = [b.attribute, b.reason].filter(Boolean).join(' · ');
        add({ type: 'dice', mode: 'roll', text: `[DADOS] ${diceText(d, label)}`, display: diceText(d, label), dice: d });
      }

      // Rolagem solta só vira narração se o jogador pedir (reason) ou se foi o mestre que solicitou.
      let reply = '';
      try {
        const sys = systemPrompt(a);
        for await (const tok of streamLLM(sys, toLLMMessages(a))) { reply += tok; send({ type: 'token', text: tok }); }
      } catch (e) {
        // reverte entradas deste turno para não corromper o histórico
        a.messages.splice(a.messages.length - added.length - (b.autoStart ? 1 : 0));
        saveAdv(a); send({ type: 'error', error: String(e.message || e) }); return res.end();
      }
      const isAsk = mode === 'ask';
      const msg = { type: isAsk ? 'master' : 'narrator', text: reply.trim(), t: Date.now() };
      a.messages.push(msg); a.updatedAt = Date.now(); saveAdv(a);
      send({ type: 'done', message: msg });
      res.end();
      maybeSummarize(a);
      return;
    }

    // Arquivos estáticos
    const rel = p === '/' ? 'index.html' : p.slice(1);
    const fp = path.join(PUBLIC_DIR, rel);
    if (!fp.startsWith(PUBLIC_DIR) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: String(e.message || e) }); else res.end();
  }
});

server.listen(PORT, HOST, () => console.log(`Mestre IA rodando em http://localhost:${PORT}  [provedor: ${PROVIDER}${PROVIDER === 'mock' ? ' — modo de teste, sem IA' : ', modelo: ' + MODEL}]`));
