// Garde l'appli utilisable sans réseau. Réseau d'abord : une nouvelle version publiée est prise à l'ouverture suivante.
const CACHE = 'mes-series';
const FILES = ['./', 'app.js', 'manifest.json', 'icone-180.png', 'icone-512.png', 'archivo.woff2'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const clean = e.request.url.split(/[?#]/)[0]; // une seule copie par fichier, dans le cache de cette appli
  const net = fetch(e.request).then(async r => {
    if (r.ok) await (await caches.open(CACHE)).put(clean, r.clone());
    return r;
  });
  e.waitUntil(net.catch(() => {}));
  e.respondWith(caches.open(CACHE).then(c => c.match(clean)).then(old => old
    ? Promise.race([net.catch(() => old), new Promise(ok => setTimeout(ok, 2500, old))]) // réseau trop lent : copie locale
    : net));
});
