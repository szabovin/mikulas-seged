/* Mikulás Segéd service worker: offline gyorsítótár + megosztási cél (share_target). */
const VERSION = 'v6';
const CACHE = 'mikulas-app-' + VERSION;
const SHARE_CACHE = 'mikulas-share';
const ASSETS = [
  './', './index.html', './app.js', './style.css', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './pelda.csv',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k !== SHARE_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // külső hívás nincs, nem is kezeljük

  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const fd = await req.formData();
        const file = fd.get('file');
        const text = fd.get('text');
        const cache = await caches.open(SHARE_CACHE);
        const key = new URL('shared-file', self.registration.scope).href;
        if (file && typeof file !== 'string') {
          await cache.put(key, new Response(file, { headers: { 'X-File-Name': encodeURIComponent(file.name || '') } }));
        } else if (text) {
          await cache.put(key, new Response(String(text), { headers: { 'X-File-Name': '' } }));
        }
      } catch (err) { /* az app jelzi, ha nincs fájl */ }
      return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }

  if (req.method !== 'GET') return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch (err) {
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});
