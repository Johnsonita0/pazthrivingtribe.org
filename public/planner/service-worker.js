const CACHE_NAME = 'paz-planner-v7';
const APP_SHELL = [
  '/planner/',
  '/index.html',
  '/planner/manifest.webmanifest',
  '/planner/icon-192.png',
  '/planner/icon-512.png',
  '/mentor-charles-robot.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith('paz-planner-') && key !== CACHE_NAME).map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch (error) {
    console.error('Planner push notification payload could not be read.', error);
    payload = {};
  }
  const notificationUrl = typeof payload.url === 'string' && payload.url.startsWith('/planner/')
    ? payload.url
    : '/planner/';
  const notificationIcon = typeof payload.icon === 'string'
    && payload.icon.startsWith('/')
    && !payload.icon.startsWith('//')
    ? payload.icon
    : '/planner/icon-192.png';
  event.waitUntil(self.registration.showNotification(payload.title || 'Mentor Charles | PAZ Planner', {
    body: payload.body || 'A moment to check in with your growth plan.',
    icon: notificationIcon,
    badge: '/planner/icon-192.png',
    tag: payload.tag || 'paz-planner-reminder',
    data: { url: notificationUrl }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    const targetUrl = new URL(event.notification.data?.url || '/planner/', self.location.origin);
    if (targetUrl.origin !== self.location.origin || !targetUrl.pathname.startsWith('/planner/')) {
      targetUrl.pathname = '/planner/';
      targetUrl.search = '';
      targetUrl.hash = '';
    }
    const plannerClient = clients.find((client) => {
      try {
        return new URL(client.url).origin === self.location.origin
          && new URL(client.url).pathname.startsWith('/planner');
      } catch {
        return false;
      }
    });
    if (plannerClient) {
      if (typeof plannerClient.navigate !== 'function') return plannerClient.focus();
      return plannerClient.navigate(targetUrl.href)
        .then((client) => (client || plannerClient).focus())
        .catch(() => plannerClient.focus());
    }
    return self.clients.openWindow(targetUrl.href);
  }));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' && url.pathname.startsWith('/planner')) {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put('/planner/', copy)));
      }
      return response;
    }).catch(async () => (await caches.match('/planner/')) || caches.match('/index.html')));
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    })));
  }
});
