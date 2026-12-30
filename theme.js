/* theme.js — dark/light theme for the archive page.
 * Loaded first in <head> so the theme attribute is set before first paint
 * (no flash of the wrong theme). MV3 CSP forbids inline scripts, hence a
 * separate file. chrome.storage.local is the source of truth; localStorage
 * gives a synchronous first paint, and storage.onChanged keeps tabs in sync. */
(function () {
  'use strict';

  var root = document.documentElement;

  function systemTheme() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch (e) { return 'dark'; }
  }

  function apply(t) { root.setAttribute('data-theme', t); }

  function cacheLocally(t) {
    try { localStorage.setItem('tmTheme', t); } catch (e) { /* storage unavailable */ }
  }

  /* Synchronous first pass: last cached value, else the system preference. */
  var cached = null;
  try { cached = localStorage.getItem('tmTheme'); } catch (e) { /* private mode */ }
  apply(cached === 'light' || cached === 'dark' ? cached : systemTheme());

  /* Authoritative async pass: chrome.storage.local wins; cache for next paint. */
  try {
    chrome.storage.local.get(['tmTheme']).then(function (s) {
      var v = s && s.tmTheme;
      var t = (v === 'light' || v === 'dark') ? v : systemTheme();
      apply(t);
      cacheLocally(t);
    }).catch(function () { /* keep the synchronous choice */ });
  } catch (e) { /* chrome API unavailable */ }

  /* React to theme changes made in another tab/window. */
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === 'local' && changes.tmTheme) {
        var v = changes.tmTheme.newValue;
        if (v === 'light' || v === 'dark') { apply(v); cacheLocally(v); }
      }
    });
  } catch (e) { /* ignore */ }
})();