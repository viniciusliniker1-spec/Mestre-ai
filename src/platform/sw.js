// Service worker do Mestre IA. Rede primeiro para a página (sempre a versão nova quando há internet),
// cache para o resto do app e para abrir offline. Nunca guarda /api, /login nem /logout.
const VERSION = '__VERSION__';
const CACHE = 'mestre-ia-' + VERSION;
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('mestre-ia-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (/^\/(api|login|logout)(\/|$)/.test(url.pathname)) return;   // nunca guardar dados nem sessão
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { if (r.ok && !r.redirected && url.pathname === '/') { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); } return r; })
      .catch(() => caches.match('/').then((r) => r || new Response('Sem conexão.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }))));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; })));
});
