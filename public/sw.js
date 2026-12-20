// Service worker: keeps the app shell available offline, for example when the
// tablet reboots during a Wi-Fi outage. Conservative ES5, like app.js.
//
// The shell is fetched network-first, so a deploy shows up on the next load
// whenever the tablet is online; the cached copy is the fallback when the
// network fails or is slower than NETWORK_TIMEOUT_MS.
// Bump CACHE_NAME whenever SHELL or a file in it changes: the new worker
// installs alongside the old one, and on activation every cache with another
// name is deleted.
//
// /api/ requests are never answered here. They go straight to the network, and
// the page keeps its own last good quote in localStorage for when that fails.
"use strict";

var CACHE_NAME = "quoter-shell-v10";
var NETWORK_TIMEOUT_MS = 4000;
var SHELL = [
  "/",
  "/style.css",
  "/app.js",
  "/galaxy.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png"
];

// Give the optional renderer a bounded chance to cache. Older browsers
// without AbortController must also be able to activate the core shell.
function cacheGalaxy(cache) {
  return new Promise(function (resolve) {
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
      resolve();
    }, NETWORK_TIMEOUT_MS);
    function done() {
      clearTimeout(timer);
      resolve();
    }
    var request = new Request("/galaxy-3d.js", controller ? { signal: controller.signal } : {});
    // The fetch handler can cache a later successful request.
    cache.add(request).then(done, done);
  });
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL).then(function () {
        return cacheGalaxy(cache);
      });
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

function fromCache(request) {
  return caches.match(cacheKey(request), { ignoreSearch: true });
}

// Answers with the network response, unless it takes longer than
// NETWORK_TIMEOUT_MS and a cached copy exists, so a start on flaky Wi-Fi
// doesn't hang. With nothing cached it keeps waiting for the network.
function networkFirst(request, network) {
  return new Promise(function (resolve) {
    var answered = false;
    function answer(response) {
      if (answered) return;
      answered = true;
      resolve(response);
    }
    function tryCache() {
      return fromCache(request).then(function (cached) {
        if (cached) answer(cached);
        return cached;
      }, function () {
        return null;
      });
    }
    var timer = setTimeout(tryCache, NETWORK_TIMEOUT_MS);
    network.then(function (response) {
      clearTimeout(timer);
      answer(response);
    }, function () {
      clearTimeout(timer);
      tryCache().then(function (cached) {
        if (!cached) answer(Response.error());
      });
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (!isShellRequest(request)) return;
  var network = fetch(request);
  // Registered before networkFirst's handlers, so the response is cloned
  // before the page reads its body. waitUntil keeps the worker alive until the
  // copy is stored, even when the page was already answered from the cache.
  var stored = network.then(function (response) {
    if (!response.ok) return;
    var copy = response.clone();
    return caches.open(CACHE_NAME).then(function (cache) {
      return cache.put(cacheKey(request), copy);
    });
  }).then(null, function () {
    // Offline or the cache is full; the old copy stays.
  });
  event.waitUntil(stored);
  event.respondWith(networkFirst(request, network));
});
