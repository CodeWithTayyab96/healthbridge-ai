/* HealthBridge AI - service worker (app shell only)
 *
 * Caches the static app shell so the app opens offline after the first load.
 * Never caches /api/* (LLM or facility lookup), Overpass/Google/OSM map responses or anything
 * that could carry coordinates or symptom data: only static GET requests for the shell files
 * below are ever stored, and cross-origin requests are ignored entirely.
 * Strategy: network-first (so a new deploy shows immediately), falling back to the cache offline.
 * Old caches are deleted on activate when CACHE_NAME changes.
 */
var CACHE_NAME = 'hb-shell-v5';
var SHELL = [
  '/index.html',
  '/styles.css',
  '/data.js',
  '/app.js',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  /* Never touch the API (LLM intake). No API response or symptom text is ever cached. */
  if (url.pathname.indexOf('/api/') === 0) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put('/index.html', copy); });
        }
        return res;
      }).catch(function () {
        return caches.match('/index.html').then(function (cached) {
          return cached || new Response('Offline and no cached app shell yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
        });
      })
    );
    return;
  }

  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req);
    })
  );
});
