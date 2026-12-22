/* Fixlytools service worker: offline support. Pages: network first (always fresh, cache as backup). Assets: cached copy first, refreshed in the background. */
const CACHE_VERSION = 'fixlytools-v60';
const MODEL_CACHE = 'ftmodels-v1'; // big AI files: kept across releases so users download them only once
const CORE = ['/', '/index.html', '/assets/css/style.css', '/assets/js/app.js', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => Promise.all(CORE.map((u) => cache.add(u).catch(() => {})))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.indexOf('fixlytools-') === 0 && k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function networkFirst(request) {
  return fetch(request).then((resp) => {
    if (resp && resp.ok) { const copy = resp.clone(); caches.open(CACHE_VERSION).then((c) => c.put(request, copy)); }
    return resp;
  }).catch(() => caches.match(request).then((hit) => hit || caches.match('/') || Response.error()));
}

function cacheFirstModel(request) {
  return caches.open(MODEL_CACHE).then((c) => c.match(request).then((hit) => hit || fetch(request).then((resp) => {
    if (resp && resp.ok) c.put(request, resp.clone()).catch(() => {});
    return resp;
  })));
}

function staleWhileRevalidate(request) {
  return caches.match(request).then((hit) => {
    const fresh = fetch(request).then((resp) => {
      if (resp && (resp.ok || resp.type === 'opaque')) { const copy = resp.clone(); caches.open(CACHE_VERSION).then((c) => c.put(request, copy)); }
      return resp;
    }).catch(() => hit);
    return hit || fresh;
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  // Only our own files and the cdnjs libraries (PDF, QR, etc.) are cached. Everything else (API, YouTube, fonts of other sites) goes straight to the network.
  if (!sameOrigin && url.hostname !== 'cdnjs.cloudflare.com') return;
  if (sameOrigin && url.pathname.indexOf('/api/') === 0) return;
  if (req.headers.has('range')) return;
  if (sameOrigin && (url.pathname.indexOf('/assets/models/') === 0 || url.pathname.indexOf('/assets/vendor/ort/') === 0)) { event.respondWith(cacheFirstModel(req)); return; }
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') >= 0) {
    event.respondWith(networkFirst(req));
  } else {
    event.respondWith(staleWhileRevalidate(req));
  }
});
