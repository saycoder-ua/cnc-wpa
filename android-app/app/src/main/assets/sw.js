/* Service worker: офлайн-работа приложения. При выпуске новой версии меняйте CACHE. */
const CACHE = 'cnc-plus-wpa-v1.5';
const ASSETS = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png',
  'js/state.js', 'js/auth.js', 'js/machines.js', 'js/defects.js',
  'js/tabel.js', 'js/telegram.js', 'js/ui.js', 'js/events.js', 'js/stock.js', 'js/reports.js', 'js/floor.js', 'js/sync.js', 'js/app.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Кэш сразу, обновление в фоне (stale-while-revalidate). Telegram API не кэшируем.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).hostname === 'api.telegram.org') return;
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
