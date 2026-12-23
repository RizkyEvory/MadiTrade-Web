/* MadiTrade Web Service Worker (opsional, cache-first berversi untuk aset statis) */
const CACHE_NAME = 'maditrade-static-v1.0.0';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/tokens.css?v=1.0.0',
  './css/base.css?v=1.0.0',
  './css/components.css?v=1.0.0',
  './css/chart.css?v=1.0.0',
  './css/layouts.css?v=1.0.0',
  './assets/maditrade-icon.svg',
  './assets/maditrade-logo.svg',
  './assets/favicon.ico',
  './assets/favicon-16.png',
  './assets/favicon-32.png',
  './assets/favicon-48.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/apple-touch-icon.png',
  './assets/og-image.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(STATIC_ASSETS.map((url) => cache.add(url)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Jangan cache API PHP atau sumber eksternal
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;
  // Jangan intercept tantangan keamanan browser InfinityFree
  if (url.search.includes('i=')) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (!res || res.status !== 200 || res.type !== 'basic') return res;
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('text/html') && req.url.endsWith('.js')) return res; // Cegah cache halaman tantangan JS
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        return res;
      }).catch(() => cached || caches.match('./index.html'));
    })
  );
});
