// Service worker: keeps the app shell available offline, for example when the
// tablet reboots during a Wi-Fi outage. Conservative ES5, like app.js.
//
// The shell is fetched network-first, so a deploy shows up on the next load
// whenever the tablet is online; the cached copy is only the offline fallback.
// Bump CACHE_NAME whenever SHELL changes: the new worker installs alongside the
// old one, and on activation every cache with another name is deleted.
//
// /api/ requests are never answered here. They go straight to the network, and
// the page keeps its own last good quote in localStorage for when that fails.
"use strict";

var CACHE_NAME = "quoter-shell-v2";
var SHELL = [
  "/",
  "/style.css",
  "/app.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.filter(function (name) {
        return name !== CACHE_NAME;
      }).map(function (name) {
        return caches.delete(name);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isShellRequest(request) {
  if (request.method !== "GET") return false;
  var url = new URL(request.url);
  return url.origin === self.location.origin && url.pathname.indexOf("/api/") !== 0;
}

// Pages are cached under "/", whatever query string they were opened with.
function cacheKey(request) {
  return request.mode === "navigate" ? "/" : request;
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (!isShellRequest(request)) return;
  event.respondWith(
    fetch(request).then(function (response) {
      if (response.ok) {
        var copy = response.clone();
        caches.open(CACHE_NAME).then(function (cache) {
          return cache.put(cacheKey(request), copy);
        });
      }
      return response;
    }, function () {
      return caches.match(cacheKey(request), { ignoreSearch: true }).then(function (cached) {
        return cached || Response.error();
      });
    })
  );
});
