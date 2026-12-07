const CACHE_NAME = 'law-study-shell-v16';
const SHELL = [
  '/',
  '/app.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const oldCaches = keys.filter(key => key.startsWith('law-study-shell-') && key !== CACHE_NAME);
    await Promise.all(oldCaches.map(key => caches.delete(key)));
    await self.clients.claim();
    // Reload already-open tabs so an old JS bundle cannot keep writing stale study data.
    if (oldCaches.length) {
      const clients = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
      await Promise.all(clients.map(client => client.navigate(client.url).catch(() => null)));
    }
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(new Request(request, { cache: 'no-store' }));
      if (response && response.ok && (request.mode === 'navigate' || SHELL.includes(url.pathname))) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await caches.match(request) || (request.mode === 'navigate' ? await caches.match('/') : null);
      if (cached) return cached;
      throw error;
    }
  })());
});
