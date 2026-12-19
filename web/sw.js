/* LaserPrint service worker (browser version only): offline cache. Bump VERSION on each release. */
const VERSION = 'leyprint-2.0';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/platform.js', 'js/printer.js', 'js/store.js', 'js/imaging.js', 'js/pdfout.js', 'js/app.js', 'js/editor.js', 'lib/qrcode.js', 'lib/pdf.min.js', 'lib/pdf.worker.min.js', 'manifest.webmanifest', 'icons/icon.svg'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSION).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
