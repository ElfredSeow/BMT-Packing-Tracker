/* Tekong Stockpile service worker. Bump VERSION to roll the caches. */
'use strict';

var VERSION = 'v4';
var CACHE = 'stockpile-static-' + VERSION;
var FONT_CACHE = 'stockpile-fonts-v2';
var SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
var PRECACHE = [
  '/',
  '/index.html',
  '/config.js',
  '/css/app.css',
  '/js/store.js',
  '/js/icons.js',
  '/js/ui-base.js',
  '/js/ui-screens.js',
  '/js/ui.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png'
];
var NAV_TIMEOUT_MS = 3000;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(PRECACHE).then(function () {
        // The CDN copy is best effort here; the fetch handler also caches it on first use.
        return cache.add(SUPABASE_JS).catch(function () {});
      });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf('stockpile-') === 0 && k !== CACHE && k !== FONT_CACHE; })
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

function cacheFirst(event, cacheName) {
  var req = event.request;
  return caches.open(cacheName).then(function (cache) {
    return cache.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (res) {
        if (cacheable(res)) cache.put(req, res.clone());
        return res;
      });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  // Data traffic is never touched: the page handles its own offline queue.
  if (url.hostname === 'supabase.co' || url.hostname.endsWith('.supabase.co')) return;

  if (req.mode === 'navigate') {
    event.respondWith(navigate(event));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(event, FONT_CACHE));
    return;
  }
  if (url.origin === self.location.origin || url.href === SUPABASE_JS) {
    event.respondWith(staleWhileRevalidate(event, CACHE));
  }
});
