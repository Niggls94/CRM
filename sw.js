/* Speichert das Programm auf dem Gerät, damit es ohne Internet startet. Bei jeder neuen Fassung die Version erhöhen. */
const VERSION = '1.22.0', CACHE = 'mti-crm-' + VERSION;
const FILES = ['./', 'index.html', 'app.css', 'thema.js', 'manifest.webmanifest',
  ...['main', 'util', 'db', 'ui', 'views', 'visit', 'admin', 'importer', 'reports', 'pdf', 'xlsx', 'zip', 'backup', 'demo', 'orders', 'geo', 'map', 'tours', 'planen', 'route', 'wunsch', 'oldorders', 'sync', 'mails', 'historie', 'umsatz', 'blatt', 'besuch', 'sichern', 'merge', 'plz', 'merken', 'einnahmen', 'anrufliste', 'katalog'].map(f => `${f}.js`),
  'jszip.min.js', 'pdf.min.js', 'pdf.worker.min.js', 'r.bin', 'b.bin', 'metrics.json',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'favicon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('mti-crm-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'aktivieren') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => await c.match(e.request.mode === 'navigate' ? 'index.html' : e.request, { ignoreSearch: true }) || fetch(e.request)));
});
