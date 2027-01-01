const CACHE_NAME = 'paz-shop-v2';
const APP_URL = '/shop/';
const APP_SHELL = [
  APP_URL,
  '/shop/manifest.webmanifest',
  '/paz-world/paz-world-pazz-logo-192-v3.png',
  '/paz-world/paz-world-pazz-logo-512-v3.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const results = await Promise.allSettled(APP_SHELL.map(async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Could not cache ${url} (${response.status}).`);
      await cache.put(url, response);
    }));
    results.forEach((result) => {
      if (result.status === 'rejected') console.warn('PAZ Shop offline shell cache failed:', result.reason);
    });
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.filter((name) => name.startsWith('paz-shop-') && name !== CACHE_NAME).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== 'GET' || requestUrl.origin !== self.location.origin) return;

  if (request.mode === 'navigate' && (requestUrl.pathname === '/shop' || requestUrl.pathname.startsWith('/shop/'))) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(APP_URL, response.clone());
        return response;
      } catch (error) {
        const cachedPage = await cache.match(request) || await cache.match(APP_URL);
        if (cachedPage) return cachedPage;
        throw error;
      }
    })());
    return;
  }

  if (!['script', 'style', 'font', 'image'].includes(request.destination)) return;
  if (!requestUrl.pathname.startsWith('/assets/') && !requestUrl.pathname.startsWith('/paz-world/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cachedAsset = await cache.match(request);
    if (cachedAsset) return cachedAsset;

    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});

self.addEventListener('push', (event) => {
  const payload = event.data ? event.data.json() : {};
  const conversationId = payload.data?.conversationId;
  event.waitUntil(self.registration.showNotification(payload.title || 'PAZ Shop', {
    body: payload.body || 'You have a new PAZ Shop update.',
    icon: '/paz-world/paz-world-pazz-logo-192-v3.png',
    badge: '/paz-world/paz-world-pazz-logo-192-v3.png',
    tag: conversationId ? `paz-shop-message-${conversationId}` : 'paz-shop-update',
    data: { url: payload.url || APP_URL }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const requestedUrl = new URL(event.notification.data?.url || APP_URL, self.location.origin);
  const targetUrl = requestedUrl.origin === self.location.origin && requestedUrl.pathname.startsWith('/shop/')
    ? requestedUrl
    : new URL(APP_URL, self.location.origin);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const shopWindow = windows.find((client) => {
      const clientUrl = new URL(client.url);
      return clientUrl.origin === self.location.origin && clientUrl.pathname.startsWith('/shop/');
    });
    if (shopWindow) {
      await shopWindow.navigate(targetUrl.href);
      await shopWindow.focus();
      return;
    }
    await self.clients.openWindow(targetUrl.href);
  })());
});
