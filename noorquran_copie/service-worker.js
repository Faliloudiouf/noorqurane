/**
 * NoorQuran Service Worker v13.1
 * - Stale-while-revalidate pour HTML/CSS/JS (toujours à jour)
 * - Cache-first pour fonts/images (stables)
 * - Network-first pour API
 * - Audio cross-origin non intercepté (pas de corruption)
 * - ignoreSearch pour matcher ?v=X correctement
 * - Compatible PWA standalone + tous navigateurs
 */

const VERSION = '13.1';
const STATIC_CACHE  = `noorquran-static-${VERSION}`;
const DYNAMIC_CACHE = `noorquran-dynamic-${VERSION}`;
const AUDIO_CACHE   = `noorquran-audio-${VERSION}`;

// Chemins relatifs au scope du SW (fonctionne partout)
const ASSETS = [
  './',
  './index.html',
  './lecture.html',
  './sourates.html',
  './dhikr.html',
  './lire-sourate.html',
  './prieres.html',
  './offline.html',
  './manifest.json',
  './css/noor.css',
  './dhikr-data.json',
  './favicon.svg',
  './fonts/amiri-quran-uthmani.woff2',
  './fonts/amiri-quran.woff2',
  './fonts/amiri-quran.ttf',
  './noorquran_blue_icon_48.png',
  './noorquran_blue_icon_72.png',
  './noorquran_blue_icon_96.png',
  './noorquran_blue_icon_144.png',
  './noorquran_blue_icon_192.png',
  './noorquran_blue_icon_512.png'
];

// ── Installation : supprimer TOUS les anciens caches, puis précacher ──────
self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => caches.open(STATIC_CACHE))
      .then(cache => Promise.allSettled(ASSETS.map(url => cache.add(url))))
  );
});

// ── Activation : ménage + prise de contrôle immédiate ─────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== STATIC_CACHE && k !== DYNAMIC_CACHE && k !== AUDIO_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ── Messages ──────────────────────────────────────────────────────────────
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// ── Stratégies ────────────────────────────────────────────────────────────

/**
 * Stale-while-revalidate : sert le cache, met à jour en arrière-plan.
 * ignoreSearch: true → noor.css?v=13 matche le cache de noor.css
 */
async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });

  // Lancer le fetch réseau en parallèle (met à jour le cache)
  const networkPromise = fetch(request).then(response => {
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => null);

  if (cached) return cached;

  // Pas en cache → attendre le réseau
  const networkResponse = await networkPromise;
  if (networkResponse) return networkResponse;

  if (request.destination === 'document') {
    const offline = await caches.match('./offline.html');
    if (offline) return offline;
  }
  return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
}

/**
 * Cache-first : pour les ressources stables (fonts, images, CDN).
 */
async function cacheFirst(request) {
  const cached = await caches.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('', { status: 503 });
  }
}

/**
 * Network-first : pour les API dynamiques (alquran.cloud, aladhan, etc.).
 */
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(DYNAMIC_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    return cached || new Response(JSON.stringify({ error: 'offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

// ── Interception fetch ────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  if (!url.protocol.startsWith('http')) return;

  // ─── Cross-origin : NE PAS intercepter sauf fonts/CDN ─────────────
  // Requêtes audio cross-origin (mp3quran.net, everyayah.com, cdn.islamic.network)
  // → le navigateur gère directement, pas de corruption par le SW
  if (url.origin !== self.location.origin) {
    if (
      url.hostname === 'fonts.googleapis.com' ||
      url.hostname === 'fonts.gstatic.com' ||
      url.hostname === 'unpkg.com'
    ) {
      event.respondWith(cacheFirst(request));
    }
    // Toute autre requête cross-origin : PAS d'interception
    return;
  }

  // ─── Same-origin ──────────────────────────────────────────────────

  // API locale (si jamais utilisée)
  if (url.pathname.includes('/api/')) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Audio local (rare, mais au cas où)
  if (request.destination === 'audio' || url.pathname.match(/\.(mp3|ogg|aac|m4a|wav)$/i)) {
    // Network-first pour l'audio : pas de cache stale
    event.respondWith(networkFirst(request));
    return;
  }

  // Fonts → cache-first (ne changent jamais)
  if (request.destination === 'font') {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Images → cache-first
  if (request.destination === 'image') {
    event.respondWith(cacheFirst(request));
    return;
  }

  // HTML, CSS, JS, JSON → stale-while-revalidate
  if (
    request.destination === 'document' ||
    request.destination === 'style' ||
    request.destination === 'script' ||
    url.pathname.endsWith('.json') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.html')
  ) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  // Défaut : network avec fallback offline
  event.respondWith(
    fetch(request).catch(async () => {
      const offline = await caches.match('./offline.html');
      return offline || new Response('Offline', { status: 503 });
    })
  );
});
