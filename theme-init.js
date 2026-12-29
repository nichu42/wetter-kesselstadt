/**
 * Wetter Kesselstadt - Instant Theme Initializer (prevents FOUC)
 * Runs synchronously in <head> before first paint; sets data-theme from
 * the stored preference or the OS color-scheme. Keep logic in sync with
 * theme.js (the deferred toggle handler loaded at end of <body>).
 */

(function () {
  'use strict';

  const t = localStorage.getItem('wk_theme');
  if (t === 'light' || t === 'dark') {
    document.documentElement.setAttribute('data-theme', t);
  } else if (window.matchMedia('(prefers-color-scheme: light)').matches) {
    document.documentElement.setAttribute('data-theme', 'light');
  } else {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();
