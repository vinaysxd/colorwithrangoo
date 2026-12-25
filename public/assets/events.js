/* Rangoo: anonymous counts. No cookies, nothing that identifies anyone: the page says what happened
   (a page was viewed, downloaded, printed or coloured; some words were searched, or typed and left) and the site stores one count.
   What is typed is never sent as it is typed: only a search that was run, or one settled term that was not (see below). */
(function () {
  'use strict';
  var PAGE = { view: 1, download_pdf: 1, download_png: 1, print: 1, color_online: 1 };

  // value: a page id for the page events, the search words for the search events
  function send(type, value) {
    try {
      var body = JSON.stringify(PAGE[type] ? { type: type, id: value } : type === 'newsletter_signup' ? { type: type } : { type: type, q: value });
      if (navigator.sendBeacon && navigator.sendBeacon('/e', new Blob([body], { type: 'application/json' }))) return;
      fetch('/e', { method: 'POST', body: body, keepalive: true, credentials: 'omit', headers: { 'content-type': 'application/json' } }).catch(function () {});
    } catch (e) { /* counting must never get in the way of the page */ }
  }
  window.rangooEvent = send;

  try {
    var data = document.getElementById('page-data');
    if (data) send('view', JSON.parse(data.textContent).id);
    var found = document.getElementById('search-data'); // a search page: the words, and how many pages were found
    if (found) {
      var s = JSON.parse(found.textContent);
      if (s.q) { send('search', s.q); if (!s.n) send('search_zero', s.q); }
    }
  } catch (e) { /* ignore */ }

  /* ---------- words typed in a search box but never searched ---------- */
  // One count per abandoned search, never per keystroke. After the box has been still for SETTLE ms the words are
  // only remembered here, in the page. They are sent ONCE if the visitor leaves the page, or waits GRACE ms more,
  // without searching. Running the search throws them away, so a search is never counted twice.
  var SETTLE = 1000, GRACE = 8000;
  function norm(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60).trim();
  }
  var personal = function (raw) { return /@/.test(raw) || /\d{6,}/.test(raw.replace(/[\s().+-]/g, '')); };
  try {
    document.querySelectorAll('form[action="/search"]').forEach(function (form) {
      var box = form.querySelector('input[name="q"]');
      if (!box) return;
      var settle, grace, pending = '', sent = '';
      var stop = function () { clearTimeout(settle); clearTimeout(grace); };
      var flush = function () {
        stop();
        if (pending && pending !== sent) { sent = pending; send('search_abandoned', pending); }
        pending = '';
      };
      box.addEventListener('input', function () {
        stop(); pending = '';
        settle = setTimeout(function () {
          var raw = box.value, words = norm(raw);
          if (words.length < 2 || personal(raw)) return;
          pending = words;
          grace = setTimeout(flush, GRACE);
        }, SETTLE);
      });
      form.addEventListener('submit', function () { stop(); pending = ''; }); // the search is run: it is counted as a search
      window.addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
    });
  } catch (e) { /* ignore */ }
})();
