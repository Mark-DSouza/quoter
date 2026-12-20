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
  // Words are kept whole while measuring, so the text shrinks before a word is
  // split; afterwards style.css lets a word that still doesn't fit at the
  // minimum size wrap mid-word instead of being clipped.
  function fit() {
    var width = window.innerWidth || root.clientWidth;
    var height = window.innerHeight || root.clientHeight;
    var pad = Math.round(Math.min(width, height) * 0.06) + DRIFT_PX;
    var availWidth = Math.max(Math.min(width - 2 * pad, Math.round(width * 0.78)), 50);
    var availHeight = Math.max(height - 2 * pad, 50);

    card.style.width = availWidth + "px";
    setWordBreaking(false);

    var lo = MIN_FONT_PX;
    var hi = Math.max(Math.floor(Math.min(width * 0.075, height * 0.095)), MIN_FONT_PX);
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
    setWordBreaking(true);
  }

  // "normal" overrides the stylesheet's break-word; "" hands control back to it.
  function setWordBreaking(on) {
    var value = on ? "" : "normal";
    card.style.wordWrap = value;
    card.style.overflowWrap = value;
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

  // The staleness marker changes together with the text, not before the fade.
  function draw(quote) {
    quoteEl.textContent = quote.quote;
    authorEl.textContent = quote.author ? "\u2014\u00a0" + quote.author : "";
    authorEl.style.display = quote.author ? "" : "none";
    shownFetchedAt = quote.fetchedAt || null;
    applyStaleness();
    fit();
    drift();
  }

  // Swaps the text in place, fading out and back in, only when it changed.
  function show(quote, key) {
    if (key === shownKey) return;
    var first = shownKey === null;
    shownKey = key;
    if (swapTimer) clearTimeout(swapTimer);
    if (first) {
      draw(quote);
      return;
    }
    addClass(card, "fading");
    swapTimer = setTimeout(function () {
      swapTimer = null;
      draw(quote);
      removeClass(card, "fading");
    }, FADE_MS);
  }

  function showQuote(quote) {
    show(quote, quoteIdentity(quote));
  }

  function showPlaceholder() {
    show(PLACEHOLDER, "placeholder");
  }

  // The Worker stamps fetchedAt on each quote it stores, so it alone tells one
  // quote from the next. Without it, fall back to the text itself.
  function quoteIdentity(quote) {
    return quote.fetchedAt ? "fetched:" + quote.fetchedAt : "text:" + quote.quote + "\n" + quote.author;
  }

  // ---- Last good quote ----------------------------------------------------

  // localStorage can be missing, disabled or full; then the page simply
  // starts from "Loading…" as it would on a first visit, and a quote that
  // couldn't be saved still shows, it just won't survive a reload.
  function withStorage(use, fallback) {
    try {
      var store = window.localStorage;
      return store ? use(store) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function loadSaved() {
    return withStorage(function (store) {
      var quote = JSON.parse(store.getItem(STORAGE_KEY));
      return isQuote(quote) ? quote : null;
    }, null);
  }

  function save(quote) {
    withStorage(function (store) {
      store.setItem(STORAGE_KEY, JSON.stringify({ quote: quote.quote, author: quote.author, fetchedAt: quote.fetchedAt }));
    });
  }

  function forgetSaved() {
    withStorage(function (store) {
      store.removeItem(STORAGE_KEY);
    });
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

  function isQuote(value) {
    return !!value && typeof value.quote === "string" && typeof value.author === "string";
  }

  // On a network error or a bad response the current text simply stays.
  function refreshQuote() {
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
      var quote;
      try {
        quote = JSON.parse(xhr.responseText);
      } catch (e) {
        return;
      }
      if (!isQuote(quote)) return;
      save(quote);
      showQuote(quote);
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
    // The optional GPU script can delay window.load on a slow connection.
    navigator.serviceWorker.register("/sw.js").then(null, function () {
      // Registration failed (e.g. not a secure context); carry on without it.
    });
  }

  // ---- Keeping the screen on ----------------------------------------------

  // Asks the browser to keep the screen on. The browser drops the lock whenever
  // the page is hidden, so this runs again each time the page becomes visible.
  // Browsers without the Wake Lock API, or that refuse the request (no secure
  // context, battery saver, no user activation yet), simply skip it.
  //
  // The held lock is forgotten on its "release" event. WakeLockSentinel.released
  // isn't used: Chrome 84-86 don't have it. A lock without addEventListener is
  // never kept, so the next call asks again rather than trusting a dropped lock.
  var wakeLock = null;

  function requestWakeLock() {
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
    if (wakeLock) return;
    var pending;
    try {
      pending = navigator.wakeLock.request("screen");
    } catch (e) {
      return;
    }
    if (!pending || typeof pending.then !== "function") return;
    pending.then(function (lock) {
      if (!lock || typeof lock.addEventListener !== "function") return;
      wakeLock = lock;
      lock.addEventListener("release", function () {
        if (wakeLock === lock) wakeLock = null;
      }, false);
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
    refreshQuote();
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
  // Opening index.html directly has no Worker to serve /api/quote.
  if (window.location.protocol === "file:") {
    showQuote({ quote: "The only way out is through.", author: "Robert Frost" });
    setInterval(onClockTick, CLOCK_CHECK_MS);
    window.addEventListener("resize", onResize, false);
    return;
  }
  var saved = loadSaved();
  if (saved) {
    showQuote(saved);
  } else {
    fit();
  }
  refreshQuote();
  setInterval(refreshQuote, POLL_MS);
  setInterval(onClockTick, CLOCK_CHECK_MS);
  watchVisibility();
  window.addEventListener("resize", onResize, false);
  window.addEventListener("orientationchange", onResize, false);
  registerServiceWorker();
  requestWakeLock();
})();
