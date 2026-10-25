/**
 * Wetter Kesselstadt - Theme Switcher (Bright / Dark Mode)
 * Default follows browser/OS preference via matchMedia.
 * User toggle choice persists in localStorage.
 * Fixed-size icon button prevents layout shifts between modes.
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'wk_theme';

  function getSystemPreference() {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function getActiveTheme() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
    return getSystemPreference();
  }

  function applyTheme(theme, isUserAction = false) {
    document.documentElement.setAttribute('data-theme', theme);
    if (isUserAction) {
      try {
        localStorage.setItem(STORAGE_KEY, theme);
      } catch (e) {}
    }
    updateToggleButton(theme);
    window.dispatchEvent(new CustomEvent('themechange', { detail: { theme } }));
  }

  function updateToggleButton(theme) {
    const btn = document.getElementById('theme-toggle');
    if (!btn) return;

    const isLight = theme === 'light';
    const label = isLight ? 'Dunkelmodus aktivieren' : 'Hellen Modus aktivieren';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }

  function toggleTheme() {
    const current = getActiveTheme();
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
  }

  function initTheme() {
    const initialTheme = getActiveTheme();
    applyTheme(initialTheme, false);

    // Attach click handler to toggle button
    const btn = document.getElementById('theme-toggle');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        toggleTheme();
      });
    }

    // Listen for system appearance changes if user has not set an explicit override
    try {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (e) => {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (!saved) {
          applyTheme(e.matches ? 'dark' : 'light', false);
        }
      };
      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', handler);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(handler);
      }
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTheme);
  } else {
    initTheme();
  }
})();
