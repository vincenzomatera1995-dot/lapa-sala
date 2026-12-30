/* Service worker della piattaforma: tiene in memoria solo i file dell'app (non i dati),
   cosi' la pagina si apre subito anche con rete lenta. I dati arrivano sempre freschi. */
'use strict';
const VERSIONE = 'lapa-piattaforma-v2';
const GUSCIO = ['./', 'index.html', 'stile.css', 'dati.js', 'github.js', 'app.js', 'icona.svg', 'icona-192.png', 'icona-512.png', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSIONE).then((c) => c.addAll(GUSCIO.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== VERSIONE).map((x) => caches.delete(x))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // Dati del repository e prova locale: mai in cache.
  if (u.origin !== self.location.origin || u.pathname.indexOf('/api/') >= 0 || e.request.method !== 'GET') return;
  e.respondWith(
    caches.open(VERSIONE).then((c) => c.match(e.request).then((vecchio) => {
      const nuovo = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => vecchio);
      return vecchio || nuovo;
    }))
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((l) => (l.length ? l[0].focus() : self.clients.openWindow('./'))));
});
