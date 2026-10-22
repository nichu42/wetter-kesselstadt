/**
 * Wetter Kesselstadt - Theme Switcher (Bright / Dark Mode)
 * Default follows browser/OS preference via matchMedia.
 * User toggle choice persists in localStorage.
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
  }

  function updateToggleButton(theme) {
    const btn = document.getElementById('theme-toggle');
    if (!btn) return;

    const isLight = theme === 'light';
    btn.setAttribute('aria-label', isLight ? 'Dunkelmodus aktivieren' : 'Hellen Modus aktivieren');
    btn.setAttribute('title', isLight ? 'Dunkelmodus aktivieren' : 'Hellen Modus aktivieren');

    const labelText = btn.querySelector('.theme-toggle-text');
    if (labelText) {
      labelText.textContent = isLight ? 'Hell' : 'Dunkel';
    }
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

    // Listen for system appearance changes if user hasn't set an explicit preference
    try {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (e) => {
        const saved = localStorage.getItem(STORAGE_KEY);
        // Only adapt automatically if user has not set an explicit override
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
