/* BMT Packing Buddy service worker. Bump VERSION to roll the caches. Optional: the native app does not need it. */
'use strict';

var VERSION = 'v8';
var CACHE = 'bmtpack-static-' + VERSION;
var PRECACHE = [
  '/',
  '/index.html',
  '/css/app.css',
  '/css/flows.css',
  '/css/fonts.css',
  '/js/packlist.js',
  '/js/store.js',
  '/js/notify.js',
  '/js/icons.js',
  '/js/ui-base.js',
  '/js/ui-screens.js',
  '/js/ui.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/fonts/nunito-latin-400-normal.woff2',
  '/fonts/nunito-latin-600-normal.woff2',
  '/fonts/nunito-latin-700-normal.woff2',
  '/fonts/nunito-latin-800-normal.woff2',
  '/fonts/nunito-latin-900-italic.woff2',
  '/fonts/nunito-latin-ext-400-normal.woff2',
  '/fonts/nunito-latin-ext-600-normal.woff2',
  '/fonts/nunito-latin-ext-700-normal.woff2',
  '/fonts/nunito-latin-ext-800-normal.woff2',
  '/fonts/nunito-latin-ext-900-italic.woff2'
];
var NAV_TIMEOUT_MS = 3000;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(PRECACHE);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return (k.indexOf('stockpile-') === 0 || k.indexOf('bmtpack-') === 0) && k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function cacheable(res) { return res && (res.ok || res.type === 'opaque'); }

function offlineShell() {
  return caches.open(CACHE).then(function (c) { return c.match('/index.html'); });
}

// Network first, but hand back the cached shell if the network has not answered within 3 s (or fails).
function navigate(event) {
  var req = event.request;
  return new Promise(function (resolve) {
    var settled = false;
    function settle(res) { if (!settled) { settled = true; resolve(res); } }
    var network = fetch(req).then(function (res) {
      clearTimeout(timer);
      var path = new URL(req.url).pathname;
      if (res.ok && (path === '/' || path === '/index.html')) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put('/index.html', copy); });
      }
      settle(res);
      return res;
    }, function () {
      clearTimeout(timer);
      return offlineShell().then(function (shell) { settle(shell || Response.error()); });
    });
    var timer = setTimeout(function () {
      offlineShell().then(function (shell) { if (shell) settle(shell); });
    }, NAV_TIMEOUT_MS);
    event.waitUntil(network.catch(function () {}));
  });
}

function staleWhileRevalidate(event, cacheName) {
  var req = event.request;
  return caches.open(cacheName).then(function (cache) {
    return cache.match(req).then(function (cached) {
      var refresh = fetch(req).then(function (res) {
        if (cacheable(res)) cache.put(req, res.clone());
        return res;
      }).catch(function () { return null; });
      if (cached) { event.waitUntil(refresh); return cached; }
      return refresh.then(function (res) { return res || Response.error(); });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  if (req.mode === 'navigate') {
    event.respondWith(navigate(event));
    return;
  }
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(event, CACHE));
  }
});
