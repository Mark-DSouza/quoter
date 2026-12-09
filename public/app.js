// Conservative ES5 on purpose: the wall tablet runs an old, unknown Chrome.
// No arrow functions, let/const, template literals, classes or newer APIs
// without a check. Text goes in through textContent only, never as HTML.
(function () {
  "use strict";

  var POLL_MS = 5 * 60 * 1000;
  var CLOCK_CHECK_MS = 60 * 1000; // rechecks the palette and staleness
  var FADE_MS = 600; // matches the opacity transition in style.css
  var DRIFT_PX = 8; // burn-in offset range, in each direction
  var MIN_FONT_PX = 8;
  var NIGHT_FROM_HOUR = 22;
  var NIGHT_UNTIL_HOUR = 7;
  var PLACEHOLDER = { quote: "No quote yet.", author: "" };
  var STALE_AFTER_MS = 3 * 60 * 60 * 1000;
  var STORAGE_KEY = "quoter.lastQuote";

  var root = document.documentElement;
  var card = document.getElementById("card");
  var quoteEl = document.getElementById("quote");
  var authorEl = document.getElementById("author");
  var staleEl = document.getElementById("stale");

  var shownKey = null; // identifies what is on screen, so unchanged quotes aren't redrawn
  var swapTimer = null;
  var requestInFlight = false;
  var shownFetchedAt = null; // fetchedAt of the quote on screen, for the staleness marker

  // ---- Layout -------------------------------------------------------------

  // Largest font size at which the quote and author fit the screen, found by
  // bisection. The card's width is fixed so the text wraps inside it; a long
  // unbreakable word shows up as horizontal overflow and also counts as a miss.
  function fit() {
    var width = window.innerWidth || root.clientWidth;
    var height = window.innerHeight || root.clientHeight;
    var pad = Math.round(Math.min(width, height) * 0.06) + DRIFT_PX;
    var availWidth = Math.max(width - 2 * pad, 50);
    var availHeight = Math.max(height - 2 * pad, 50);

    card.style.width = availWidth + "px";

    var lo = MIN_FONT_PX;
    var hi = Math.max(Math.floor(availHeight / 3), MIN_FONT_PX);
    while (lo < hi) {
      var mid = Math.ceil((lo + hi) / 2);
      card.style.fontSize = mid + "px";
      if (card.offsetHeight <= availHeight && card.scrollWidth <= card.clientWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    card.style.fontSize = lo + "px";
  }

  function drift() {
    card.style.left = randomOffset() + "px";
    card.style.top = randomOffset() + "px";
  }

  function randomOffset() {
    return Math.round(Math.random() * 2 * DRIFT_PX) - DRIFT_PX;
  }

  var resizeTimer = null;
  function onResize() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(fit, 150);
  }

  // ---- Showing a quote ----------------------------------------------------

  function draw(item) {
    quoteEl.textContent = item.quote;
    authorEl.textContent = item.author ? "\u2014\u00a0" + item.author : "";
    authorEl.style.display = item.author ? "" : "none";
    fit();
    drift();
  }

  // Swaps the text in place, fading out and back in, only when it changed.
  function show(item, key) {
    if (key === shownKey) return;
    var first = shownKey === null;
    shownKey = key;
    if (swapTimer) clearTimeout(swapTimer);
    if (first) {
      draw(item);
      return;
    }
    addClass(card, "fading");
    swapTimer = setTimeout(function () {
      swapTimer = null;
      draw(item);
      removeClass(card, "fading");
    }, FADE_MS);
  }

  function showQuote(data) {
    shownFetchedAt = data.fetchedAt;
    applyStaleness();
    show(data, "q:" + data.fetchedAt + "\n" + data.quote + "\n" + data.author);
  }

  function showPlaceholder() {
    shownFetchedAt = null;
    applyStaleness();
    show(PLACEHOLDER, "placeholder");
  }

  // ---- Last good quote ----------------------------------------------------

  // localStorage can be missing, disabled or full; then the page simply
  // starts from "Loading…" as it would on a first visit.
  function storage() {
    try {
      return window.localStorage || null;
    } catch (e) {
      return null;
    }
  }

  function loadSaved() {
    var store = storage();
    if (!store) return null;
    try {
      var data = JSON.parse(store.getItem(STORAGE_KEY));
      return isQuote(data) ? data : null;
    } catch (e) {
      return null;
    }
  }

  function save(data) {
    var store = storage();
    if (!store) return;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify({ quote: data.quote, author: data.author, fetchedAt: data.fetchedAt }));
    } catch (e) {
      // Not saved; the quote still shows, it just won't survive a reload.
    }
  }

  function forgetSaved() {
    var store = storage();
    if (!store) return;
    try {
      store.removeItem(STORAGE_KEY);
    } catch (e) {
      // Nothing to do.
    }
  }

  // ---- Staleness marker ---------------------------------------------------

  // A faint corner note when the quote on screen arrived more than
  // STALE_AFTER_MS ago, so a stalled pipeline is visible. Rechecked on a timer
  // as well as whenever a quote is shown.
  function applyStaleness() {
    var fetched = shownFetchedAt ? Date.parse(shownFetchedAt) : NaN;
    var age = new Date().getTime() - fetched;
    if (isNaN(fetched) || age <= STALE_AFTER_MS) {
      staleEl.style.display = "none";
      return;
    }
    staleEl.textContent = "Last new quote " + Math.floor(age / (60 * 60 * 1000)) + " h ago";
    staleEl.style.display = "";
  }

  // ---- Fetching -----------------------------------------------------------

  function isQuote(data) {
    return !!data && typeof data.quote === "string" && typeof data.author === "string";
  }

  // On a network error or a bad response the current text simply stays.
  function check() {
    if (requestInFlight) return;
    requestInFlight = true;
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "/api/quote", true);
    xhr.timeout = 20000;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      requestInFlight = false;
      if (xhr.status === 404) {
        forgetSaved();
        showPlaceholder();
        return;
      }
      if (xhr.status !== 200) return;
      var data;
      try {
        data = JSON.parse(xhr.responseText);
      } catch (e) {
        return;
      }
      if (!isQuote(data)) return;
      save(data);
      showQuote(data);
    };
    xhr.send();
  }

  // ---- Night palette ------------------------------------------------------

  function isNight(date) {
    var hour = date.getHours();
    return hour >= NIGHT_FROM_HOUR || hour < NIGHT_UNTIL_HOUR;
  }

  function applyPalette() {
    if (isNight(new Date())) {
      addClass(root, "night");
    } else {
      removeClass(root, "night");
    }
  }

  // ---- Helpers ------------------------------------------------------------

  function hasClass(el, name) {
    return (" " + el.className + " ").indexOf(" " + name + " ") !== -1;
  }

  function addClass(el, name) {
    if (!hasClass(el, name)) el.className = (el.className ? el.className + " " : "") + name;
  }

  function removeClass(el, name) {
    el.className = (" " + el.className + " ").replace(" " + name + " ", " ").replace(/^\s+|\s+$/g, "");
  }

  // ---- Offline start ------------------------------------------------------

  // The service worker keeps the page's own files for offline starts. Browsers
  // without it still show and refresh quotes; they just need the network to load.
  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").then(null, function () {
        // Registration failed (e.g. not a secure context); carry on without it.
      });
    }, false);
  }

  // ---- Keeping the screen on ----------------------------------------------

  // Asks the browser to keep the screen on. The browser drops the lock whenever
  // the page is hidden, so this runs again each time the page becomes visible.
  // Browsers without the Wake Lock API, or that refuse the request (no secure
  // context, battery saver, no user activation yet), simply skip it.
  var wakeLock = null;

  function requestWakeLock() {
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
    if (wakeLock && !wakeLock.released) return;
    var pending;
    try {
      pending = navigator.wakeLock.request("screen");
    } catch (e) {
      return;
    }
    if (!pending || typeof pending.then !== "function") return;
    pending.then(function (lock) {
      wakeLock = lock;
    }, function () {
      // Refused; the screen follows the device's own timeout instead.
    });
  }

  // ---- Wiring -------------------------------------------------------------

  function onClockTick() {
    applyPalette();
    applyStaleness();
  }

  function onBecameVisible() {
    onClockTick();
    check();
    requestWakeLock();
  }

  function watchVisibility() {
    var hiddenProp = null;
    var eventName = null;
    if (typeof document.hidden !== "undefined") {
      hiddenProp = "hidden";
      eventName = "visibilitychange";
    } else if (typeof document.webkitHidden !== "undefined") {
      hiddenProp = "webkitHidden";
      eventName = "webkitvisibilitychange";
    }
    if (eventName) {
      document.addEventListener(eventName, function () {
        if (!document[hiddenProp]) onBecameVisible();
      }, false);
    } else {
      window.addEventListener("focus", onBecameVisible, false);
    }
  }

  applyPalette();
  var saved = loadSaved();
  if (saved) {
    showQuote(saved);
  } else {
    fit();
  }
  check();
  setInterval(check, POLL_MS);
  setInterval(onClockTick, CLOCK_CHECK_MS);
  watchVisibility();
  window.addEventListener("resize", onResize, false);
  window.addEventListener("orientationchange", onResize, false);
  registerServiceWorker();
  requestWakeLock();
})();
