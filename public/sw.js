const CACHE = 'miniknobsv-v15';
const ASSETS = [
  '/',
  '/index.html',
  '/app.js',
  '/controller.js',
  '/style.css',
  '/sheets.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/logo.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/fonts/montserrat-latin-400-normal.woff2',
  '/fonts/montserrat-latin-500-normal.woff2'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
