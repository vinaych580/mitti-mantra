/* i18n-boot.js -- loaded async from <head> on every page that loads i18n.js.

   A returning Hindi/Telugu/Kannada/Tamil reader used to see the page paint in
   English and then rewrite itself once i18n.js had fetched the 120-137 KB
   catalog and walked the DOM (DOMContentLoaded + 400 ms). Every longer or
   shorter translated line moved what sat below it: CLS 0.10-0.34 per page in
   the non-English languages, and an LCP that waited for the rewrite.

   Two parts:
     - A one-line inline snippet in each page's <head> (allowed by its hash in
       the page CSP, backend/security.py BOOT_SNIPPET) runs before first paint.
       For a saved non-English language only, it sets <html lang> and the
       `i18n-pending` class, which style.css turns into visibility:hidden on
       <body> (layout is still computed), with its own 4 s failsafe.
     - This file, async, starts the catalog and the engine at high priority
       and arms the shorter failsafes. It used to be the render-blocking part
       itself; as a parser-blocking script it cost every English reader
       ~0.5 s of main-thread time on a throttled phone (Lighthouse, /decide)
       for nothing. Now English readers pay one async 2 KB file and no wait.

   Failsafes show the page anyway (1.5 s after parsing ends, 4 s at most), so a
   slow or failed download costs a late translation, never a blank screen. */
(function () {
  var root = document.documentElement;
  if (!root.classList.contains('i18n-pending')) return;
  var lang = root.getAttribute('lang');
  if (!/^(hi|te|kn|ta)$/.test(lang || '')) { root.classList.remove('i18n-pending'); return; }
  var me = document.currentScript;
  var base = me && me.src ? me.src.replace(/[^/]*$/, '') : '';
  var reveal = function () { root.classList.remove('i18n-pending'); };
  var catalog;
  if (window.MM_I18N_CATALOG && window.MM_I18N_CATALOG[lang]) {
    // i18n.js got here first and already has it.
    catalog = Promise.resolve(true);
  } else {
    var s = document.createElement('script');
    s.src = base + 'i18n/' + lang + '.js';
    s.async = true;
    // Async scripts are fetched at low priority, behind every stylesheet and
    // deferred script on the page. The page is waiting on this one.
    s.fetchPriority = 'high';
    catalog = new Promise(function (resolve) {
      s.onload = function () { resolve(true); };
      s.onerror = function () { resolve(false); };
    });
    document.head.appendChild(s);
  }
  window.MM_I18N_BOOT = { lang: lang, catalog: catalog, reveal: reveal };
  // And the engine, so it can apply the catalog the moment the document is
  // parsed instead of waiting behind every deferred page script. The page's
  // own deferred copy then sees it is already running and stops.
  if (!window.AgriSimI18n) {
    var e = document.createElement('script');
    e.src = base + 'i18n.js';
    e.async = true;
    e.fetchPriority = 'high';
    document.head.appendChild(e);
  }
  // At most 1.5 s past the end of parsing (nothing below the parser could
  // show before then anyway); the inline snippet's 4 s covers the rest.
  var afterParse = function () { setTimeout(reveal, 1500); };
  if (document.readyState !== 'loading') afterParse();
  else {
    var onState = function () {
      if (document.readyState === 'loading') return;
      document.removeEventListener('readystatechange', onState);
      afterParse();
    };
    document.addEventListener('readystatechange', onState);
  }
  // A page that does not load i18n.js must not sit hidden waiting for it.
  var noEngine = function () { if (!window.AgriSimI18n) reveal(); };
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    window.addEventListener('load', noEngine, { once: true });
  } else {
    document.addEventListener('DOMContentLoaded', noEngine, { once: true });
  }
})();
