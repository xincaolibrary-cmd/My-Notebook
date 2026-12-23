// Lets the app open without internet. Always tries the newest version first,
// and falls back to the saved copy when offline.

const CACHE = 'my-notebook-v9';
const FILES = [
  './', './index.html', './config.js', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/accounts.js', './js/auth.js', './js/backup.js', './js/db.js', './js/drive.js',
  './js/editor.js', './js/flow.js', './js/icons.js', './js/images.js', './js/ink.js', './js/sanitize.js',
  './js/settings.js', './js/store.js', './js/sync.js', './js/ui.js', './js/util.js',
  './js/blocks.js', './js/calendar.js', './js/format.js', './js/emoji.js', './js/formulas.js', './js/markdown.js', './js/share.js', './js/locks.js', './js/zoom.js', './js/painter.js', './js/renew.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // Google APIs etc. go straight to the network
  const isPage = req.mode === 'navigate';
  const key = isPage ? './index.html' : req;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await withTimeout(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }), 5000);
      if (res && res.ok) cache.put(key, res.clone());
      return res;
    } catch {
      const hit = await cache.match(key, { ignoreSearch: true });
      if (hit) return hit;
      if (isPage) {
        const page = await cache.match('./index.html');
        if (page) return page;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});

// Tapping a reminder alert opens the note.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const noteId = event.notification.data && event.notification.data.noteId;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) {
      const c = all[0];
      await c.focus();
      if (noteId) c.postMessage({ type: 'open-note', id: noteId });
      return;
    }
    await self.clients.openWindow(noteId ? `./?note=${encodeURIComponent(noteId)}` : './');
  })());
});
