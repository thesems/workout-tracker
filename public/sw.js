const CACHE = 'ramo-fitness-shell-v18';
const ASSETS = ['./', './index.html', './events.js', './workout.js', './rest.js', './rest-alerts.js', './history.js', './storage.js', './sync-ui.js', './garmin.js', './garmin-client.js', './strong.js', './manifest.webmanifest', './icons/favicon.png', './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !ASSETS.some(asset => new URL(asset, self.location).pathname === url.pathname) || url.search) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, copy)); }
    return response;
  }).catch(() => caches.match(event.request)));
});

self.addEventListener('notificationclick', event => {
  if (event.notification.data?.type !== 'rest-complete') return;
  event.notification.close();
  event.waitUntil((async () => {
    const root = new URL('./', self.location).href;
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = tabs.find(client => client.url.startsWith(root));
    if (tab) await tab.focus();
    else await self.clients.openWindow(root);
  })());
});
