// Card Scan service worker: keeps the scanner page usable when LeadFlow is unreachable.
// Only the page shell is cached; API calls always go to the network (the page queues saves itself).
const CACHE = 'leadflow-scan-v1';
const SHELL = ['/scan', '/scan.webmanifest', '/scan-icon.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(url.pathname, copy)); return r; })
    .catch(() => caches.match(url.pathname)));
});
