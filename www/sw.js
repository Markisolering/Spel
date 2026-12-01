// Service worker: gör appen installerbar, fungerar offline och sköter uppdateringar.
// Raden nedan skrivs om vid varje bygge (scripts/stamp-version.mjs).
const BUILD_ID = '0.2.0-1796108779';
const CACHE = `spel-${BUILD_ID}`;

// Alla filer som appen behöver. Lägg till nya filer här när spelet växer.
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './game.js',
  './textures.js',
  './outline.js',
  './sky.js',
  './rider.js',
  './post.js',
  './world.js',
  './mapdata.js',
  './roads.js',
  './garage.js',
  './skills.js',
  './ui-skills.js',
  './ui-map.js',
  './vendor/three.min.js',
  './build.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
];

self.addEventListener('install', (event) => {
  // Hämta filerna förbi HTTP-cachen så att den nya versionen blir komplett.
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))
    )
  );
  // Vi väntar på att användaren trycker "Uppdatera" (se SKIP_WAITING nedan).
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('spel-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  // version.json ska alltid hämtas färskt från nätet.
  if (req.url.includes('version.json')) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // Cache först (snabbt + offline), nätet som reserv.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req))
  );
});
