// Conservative ES5 on purpose: the wall tablet runs an old, unknown Chrome.
// Text goes in through textContent only, never as HTML.
(function () {
  "use strict";

  var quoteEl = document.getElementById("quote");
  var authorEl = document.getElementById("author");

  function show(quote, author) {
    quoteEl.textContent = quote;
    authorEl.textContent = author;
  }

  function showPlaceholder() {
    show("No quote yet.", "");
  }

  function load() {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "/api/quote", true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status !== 200) {
        showPlaceholder();
        return;
      }
      var data;
      try {
        data = JSON.parse(xhr.responseText);
      } catch (e) {
        showPlaceholder();
        return;
      }
      if (data && typeof data.quote === "string" && typeof data.author === "string") {
        show(data.quote, "— " + data.author);
      } else {
        showPlaceholder();
      }
    };
    xhr.send();
  }

  load();
})();
