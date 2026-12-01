/* i18n-boot.js -- runs in <head>, before first paint, on every page that
   loads i18n.js. Keep it tiny: it is render-blocking by design.

   A returning Hindi/Telugu/Kannada/Tamil reader used to see the page paint in
   English and then rewrite itself once i18n.js had fetched the 120-137 KB
   catalog and walked the DOM (DOMContentLoaded + 400 ms). Every longer or
   shorter translated line moved what sat below it: CLS 0.10-0.34 per page in
   the non-English languages, and an LCP that waited for the rewrite.

   Here, for a saved non-English language only:
     - <html lang> is set at once, so :lang() rules hold from the first frame;
     - the catalog download starts now, in parallel with the stylesheets,
       instead of after the deferred scripts;
     - the page is held invisible (visibility, so layout is still computed)
       until i18n.js has applied the catalog -- then it appears translated,
       once, with nothing left to move;
     - failsafes show the page anyway (1.5 s after parsing ends, 4 s at
       most), so a slow or failed download costs a late translation, never
       a blank screen.
   English readers (and first visits) pay this one small file and nothing else. */
(function () {
  var lang;
  try { lang = localStorage.getItem('agrisim_lang'); } catch (_) { return; }
  if (!/^(hi|te|kn|ta)$/.test(lang || '')) return;
  var root = document.documentElement;
  var me = document.currentScript;
  var base = me && me.src ? me.src.replace(/[^/]*$/, '') : '';
  root.setAttribute('lang', lang);
  root.classList.add('i18n-pending');
  var st = document.createElement('style');
  st.id = 'i18n-pending-style';
  // Photos stay visible: they do not change with the language.
  st.textContent = 'html.i18n-pending body{visibility:hidden}' +
    'html.i18n-pending img,html.i18n-pending .hero__bg{visibility:visible}';
  document.head.appendChild(st);
  var s = document.createElement('script');
  s.src = base + 'i18n/' + lang + '.js';
  s.async = true;
  // Async scripts are fetched at low priority, behind every stylesheet and
  // deferred script on the page: on the dashboard the 30 KB catalog landed
  // 1.7 s after the document was parsed. The page is waiting on it.
  s.fetchPriority = 'high';
  var catalog = new Promise(function (resolve) {
    s.onload = function () { resolve(true); };
    s.onerror = function () { resolve(false); };
  });
  document.head.appendChild(s);
  // And the engine, so it can apply the catalog the moment the document is
  // parsed instead of waiting behind every deferred page script (on the
  // dashboard that wait was ~1 s on a slow phone). The page's own deferred
  // copy then sees it is already running and stops.
  var e = document.createElement('script');
  e.src = base + 'i18n.js';
  e.async = true;
  e.fetchPriority = 'high';
  document.head.appendChild(e);
  var reveal = function () { root.classList.remove('i18n-pending'); };
  window.MM_I18N_BOOT = { lang: lang, catalog: catalog, reveal: reveal };
  // Failsafes, so a slow or failed catalog costs a late translation, never a
  // blank screen: at most 1.5 s past the end of parsing (nothing below the
  // parser could show before then anyway), and 4 s overall. A flat 2.5 s
  // fired before the home page had even finished parsing on a throttled
  // phone (DOM interactive ~2.9 s, its blocking hero script waits on CSS),
  // showing it half in English and moving it again on translation.
  setTimeout(reveal, 4000);
  var onState = function () {
    if (document.readyState === 'loading') return;
    document.removeEventListener('readystatechange', onState);
    setTimeout(reveal, 1500);
  };
  document.addEventListener('readystatechange', onState);
  // A page that does not load i18n.js (deferred scripts run before this
  // event) must not sit hidden waiting for it.
  document.addEventListener('DOMContentLoaded', function () {
    if (!window.AgriSimI18n) reveal();
  });
})();
