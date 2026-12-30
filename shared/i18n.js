/**
 * Lightweight Chrome i18n helper with graceful fallback for popup & side panel.
 */
export function t(key, fallback = '', substitutions) {
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getMessage === 'function') {
      const msg = chrome.i18n.getMessage(key, substitutions);
      if (msg) return msg;
    }
  } catch {
    // Ignore outside extension context
  }
  return fallback;
}

export function applyI18n(root = document) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const localized = t(key);
    if (localized) el.textContent = localized;
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    const localized = t(key);
    if (localized) el.setAttribute('placeholder', localized);
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    const localized = t(key);
    if (localized) el.setAttribute('title', localized);
  });
}
