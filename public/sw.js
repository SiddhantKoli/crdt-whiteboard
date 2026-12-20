'use strict';
/* App-shell cache for installable PWA + fast repeat loads.
   Network-first for HTML so deploys land; cache-first for assets.
   Board data never goes through here (WebSocket + localStorage). */
const CACHE = 'crdt-whiteboard-shell-v8';
const SHELL = ['/', '/style.css', '/app.js', '/studio.js', '/studio-ui.js',
  '/brushes.js', '/wow.js', '/wow-ui.js', '/encore.js', '/encore-ui.js', '/playground.js', '/playground-ui.js', '/together.js', '/together-ui.js', '/qr.js', '/welcome.js', '/welcome-ui.js', '/arcade.js', '/arcade-ui.js', '/finale.js', '/finale-ui.js', '/custom-stickers.js', '/crdt.js', '/logo.svg', '/logo.png',
  '/manifest.webmanifest'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname === '/health') return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/')));
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return res;
  })));
});
