// Card Scan service worker: keeps the scanner page (and its on-phone card reader) usable when
// LeadFlow is unreachable. Only static files are cached; API calls always go to the network
// (the page queues saves itself).
const CACHE = 'leadflow-scan-v2';
const SHELL = ['/scan', '/scan.webmanifest', '/scan-icon.svg', '/scan/card-parse.js'];
// Tesseract.js OCR engine + English language data: large and versioned, so cache-first.
const OCR_PREFIX = '/scan/ocr/';
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith(OCR_PREFIX)) {
    e.respondWith(caches.match(url.pathname).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(url.pathname, copy)); }
      return r;
    })));
    return;
  }
  if (!SHELL.includes(url.pathname)) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(url.pathname, copy)); return r; })
    .catch(() => caches.match(url.pathname)));
});
