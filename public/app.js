// Conservative ES5 on purpose: the wall tablet runs an old, unknown Chrome.
// No arrow functions, let/const, template literals, classes or newer APIs
// without a check. Text goes in through textContent only, never as HTML.
(function () {
  "use strict";

  var POLL_MS = 5 * 60 * 1000;
  var PALETTE_CHECK_MS = 60 * 1000;
  var FADE_MS = 600; // matches the opacity transition in style.css
  var DRIFT_PX = 8; // burn-in offset range, in each direction
  var MIN_FONT_PX = 8;
  var NIGHT_FROM_HOUR = 22;
  var NIGHT_UNTIL_HOUR = 7;
  var PLACEHOLDER = { quote: "No quote yet.", author: "" };

  var root = document.documentElement;
  var card = document.getElementById("card");
  var quoteEl = document.getElementById("quote");
  var authorEl = document.getElementById("author");

  var shownKey = null; // identifies what is on screen, so unchanged quotes aren't redrawn
  var swapTimer = null;
  var requestInFlight = false;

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
    show(data, "q:" + data.fetchedAt + "\n" + data.quote + "\n" + data.author);
  }

  function showPlaceholder() {
    show(PLACEHOLDER, "placeholder");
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
      if (isQuote(data)) showQuote(data);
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

  // ---- Wiring -------------------------------------------------------------

  function onBecameVisible() {
    applyPalette();
    check();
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
  fit();
  check();
  setInterval(check, POLL_MS);
  setInterval(applyPalette, PALETTE_CHECK_MS);
  watchVisibility();
  window.addEventListener("resize", onResize, false);
  window.addEventListener("orientationchange", onResize, false);
})();
