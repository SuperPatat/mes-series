// Garde l'appli utilisable sans réseau. Réseau d'abord : une nouvelle version publiée est prise à l'ouverture suivante.
const CACHE = 'mes-series';
const FILES = ['./', 'app.js', 'manifest.json', 'icon-180.png', 'icon-512.png', 'archivo.woff2'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(e.request, {ignoreSearch: true})) || Response.error()));
});
