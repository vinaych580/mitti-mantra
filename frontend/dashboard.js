/* =========================================================
   AgriSim Dashboard — 22 interactive tools, Chart.js visualisations
   Renderers match live API response shapes (verified 2026-04-17).
   ========================================================= */

(() => {
  'use strict';

  /* ---------- Farm state — loaded first so every callback can access it ---------- */
  // savedFarm is declared here (top of IIFE) so that the async Promise.all() callback
  // that populates region selects can safely read savedFarm.region_id.
  // The actual FarmState.load() call also happens here; a second (identical) call
  // at the original site further down is now a no-op because FarmState caches in localStorage.
  let savedFarm = (typeof window.FarmState !== 'undefined')
    ? window.FarmState.load()
    : (() => {
      try {
        return JSON.parse(
          localStorage.getItem('mittimantra_selectedFarm') ||
          localStorage.getItem('agrisim_farm') ||
          'null'
        );
      } catch { return null; }
    })();

  // No copy into MM.profile is needed any more: profile.get() reads region and
  // area straight off the active plot (see mm-core.js), so the drawn farm is the
  // one source of truth and the two can no longer drift apart.

  /* ---------- Helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  // text() marks an English string the page's i18n pass translates in place
  // (scripts/ci/check_i18n.cjs checks it has hi/te entries); t() translates now,
  // for chart labels, which live on a canvas the DOM pass never sees.
  // Its own span, so a neighbouring " · " or number never joins the text node
  // the lookup has to match exactly.
  const text = s => `<span>${escHtml(s)}</span>`;
  const t = s => (window.AgriSimI18n && window.AgriSimI18n.t ? window.AgriSimI18n.t(s) : s);
  // Numbers, dates and names: kept out of the catalog lookup.
  const NUM = s => `<span data-no-translate>${s}</span>`;
  const INR = n => {
    const v = Math.round(Number(n) || 0);
    return (v < 0 ? '−₹' : '₹') + Math.abs(v).toLocaleString('en-IN');
  };
  // For per-kg / per-unit prices where rounding to ₹ would lose meaningful precision.
  const INR2 = n => '₹' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const FIX = (n, d = 1) => (Number(n) || 0).toFixed(d);
  const PCT = n => FIX(n, 1) + '%';
  // Litres for a farmer: whole litres, Indian digit grouping, and only
  // three significant figures once it runs into the thousands (the pump
  // tool printed "485,623.2 L").
  const litres = n => {
    const v = Math.abs(Number(n) || 0);
    const step = v >= 10000 ? 10 ** (Math.floor(Math.log10(v)) - 2) : 1;
    return (Math.round(v / step) * step).toLocaleString('en-IN');
  };
  // Wrap a rounded display with a native title tooltip showing the raw value,
  // so "actual vs displayed" never drifts for precision-sensitive figures.
  const TT = (raw, display) => {
    const r = Number(raw);
    if (!isFinite(r)) return display;
    return `<span title="Exact: ${r.toLocaleString('en-IN', { maximumFractionDigits: 4 })}">${display}</span>`;
  };
  const MONTH_NAMES = ['—', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // English name plus the name used at the mandi, for every crop the API
  // serves. This used to prefix an emoji, but only 13 of the 35 crops had
  // one; the rest showed the same 🌱 placeholder, which made the list look
  // unfinished (and emoji render differently on every Android phone).
  const CROP_LABELS = {
    rice: 'Rice · Dhaan', wheat: 'Wheat · Gehun', maize: 'Maize · Makka',
    sugarcane: 'Sugarcane · Ganna', cotton: 'Cotton · Kapas', pulses: 'Pulses · Dal',
    groundnut: 'Groundnut · Mungfali', soybean: 'Soybean',
    mustard: 'Mustard · Sarson', bajra: 'Bajra · Pearl Millet', jowar: 'Jowar · Sorghum',
    potato: 'Potato · Aloo', onion: 'Onion · Pyaz', tomato: 'Tomato · Tamatar',
    chilli: 'Chilli · Mirchi', turmeric: 'Turmeric · Haldi', ginger: 'Ginger · Adrak',
    banana: 'Banana · Kela', coconut: 'Coconut · Nariyal', tea: 'Tea · Chai',
    coffee: 'Coffee', barley: 'Barley · Jau', sunflower: 'Sunflower · Surajmukhi',
    ragi: 'Ragi · Finger Millet', urad: 'Urad · Black Gram', moong: 'Moong · Green Gram',
    mango: 'Mango · Aam', paddy_basmati: 'Basmati Rice', arhar: 'Arhar · Tur',
    jute: 'Jute · Pat', tobacco: 'Tobacco', cashew: 'Cashew · Kaju',
    watermelon: 'Watermelon · Tarbooz', cucumber: 'Cucumber · Kheera', muskmelon: 'Muskmelon · Kharbooja'
  };
  const CROP_NAMES = {};
  const titleCase = s => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const cropLabel = id => CROP_LABELS[id] || CROP_NAMES[id] || titleCase(id);
  // A crop name in its own text node, so i18n.js can swap "Rice · Dhaan"
  // for the reader's language; inside a longer string it never matched.
  const cropText = id => text(cropLabel(id));
  // Month abbreviations in API date strings ("Jun 15 - Jun 21") in the
  // reader's language. Rendered once per result; a re-run follows a switch.
  const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const localMonths = (s) => {
    const lang = (window.AgriSimI18n && window.AgriSimI18n.getLanguage && window.AgriSimI18n.getLanguage()) || 'en';
    if (lang === 'en') return escHtml(s);
    let names;
    try { names = EN_MONTHS.map((_, i) => new Date(2024, i, 15).toLocaleDateString(lang + '-IN', { month: 'short' })); }
    catch (_) { return escHtml(s); }
    return escHtml(String(s == null ? '' : s).replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (m) => names[EN_MONTHS.indexOf(m)]));
  };

  // Shared chart theming
  const BRAND = '#2f6b3a', BRAND_D = '#1f4d28', ACCENT = '#c88a3a', CLAY = '#a5562a', SKY = '#6ea7c7', INK = '#4a4339';
  const CHART_DEFAULTS = () => {
    if (!window.Chart) return;
    // Axis ticks and legends were Soft Ink in both themes -- ~2:1 on the
    // dark surface, so every chart's labels vanished in dark mode. Follow the
    // theme's own Soft Ink (#c9bfb0 in dark, per toolbar.js) instead.
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    Chart.defaults.font.family = "'Inter', sans-serif";
    Chart.defaults.font.size = 12;
    Chart.defaults.color = dark ? '#c9bfb0' : INK;
    Chart.defaults.borderColor = dark ? 'rgba(243,236,224,.1)' : 'rgba(29,26,21,.08)';
    Chart.defaults.animation.duration = 700;
    Chart.defaults.animation.easing = 'easeOutCubic';
  };
  CHART_DEFAULTS();
  // Chart.js is added after first paint (see dashboard.html), or now if a
  // chart is needed first. Resolves once it is there, with the defaults
  // applied; a failed fetch is forgotten, so the next chart tries again.
  const CHART_SRC = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';
  let chartReady = null;
  const whenChart = () => chartReady || (chartReady = window.Chart
    ? Promise.resolve()
    : new Promise((resolve, reject) => {
        let s = document.getElementById('chartjs');
        if (!s) {
          s = document.createElement('script');
          s.id = 'chartjs';
          s.src = CHART_SRC;
          s.async = true;
          document.head.appendChild(s);
        }
        s.addEventListener('load', resolve, { once: true });
        s.addEventListener('error', () => {
          chartReady = null;
          s.remove();
          reject(new Error('Chart.js failed to load'));
        }, { once: true });
      }).then(CHART_DEFAULTS));
  // Fetched only when a chart is about to draw (makeChart waits for it). It
  // used to be injected after every first paint, so a farmer who only read a
  // price paid 60 KB for charts they never saw.
  // Charts already on screen re-resolve against the new defaults when the
  // theme is toggled, instead of keeping the old theme's ink until re-run.
  new MutationObserver(() => {
    CHART_DEFAULTS();
    CHART_REGISTRY.forEach((chart) => chart.update('none'));
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // Destroy a Chart.js instance stored on an element before creating a new one
  const CHART_REGISTRY = new Map();
  function makeChart(canvasEl, config) {
    if (!canvasEl) return null;
    if (!window.Chart) {
      whenChart().then(() => makeChart(canvasEl, config), () => {});
      return null;
    }
    const prev = CHART_REGISTRY.get(canvasEl);
    if (prev) prev.destroy();
    const chart = new Chart(canvasEl.getContext('2d'), config);
    CHART_REGISTRY.set(canvasEl, chart);
    // Every chart here has the same data available as real text elsewhere on
    // the card (KPI tiles, list rows), so this doesn't need a rich generated
    // description -- just something better than a silent, nameless canvas.
    const seriesLabels = ((config.data && config.data.datasets) || []).map((d) => d.label).filter(Boolean);
    const kind = config.type || 'chart';
    canvasEl.setAttribute('role', 'img');
    canvasEl.setAttribute('aria-label', seriesLabels.length ? `${kind} chart: ${seriesLabels.join(', ')}` : `${kind} chart`);
    return chart;
  }

  /* ---------- Sensitivity heatmap (CSS grid, no lib) ---------- */
  function renderSensitivityHeatmap(cells, baseProfit) {
    // Cells are 25 items with yield_change_pct and price_change_pct both in {-20,-10,0,10,20}
    const ys = [...new Set(cells.map(c => c.yield_change_pct))].sort((a, b) => b - a); // top = +20 yield
    const ps = [...new Set(cells.map(c => c.price_change_pct))].sort((a, b) => a - b); // left = -20 price
    const lookup = {};
    cells.forEach(c => { lookup[`${c.yield_change_pct}_${c.price_change_pct}`] = c; });

    const profits = cells.map(c => c.projected_profit);
    const min = Math.min(...profits), max = Math.max(...profits);
    const colorFor = p => {
      const t = (p - min) / (max - min || 1); // 0..1
      // interpolate: red (low) -> cream -> green (high)
      if (t < 0.5) {
        const k = t * 2;
        return `rgb(${Math.round(225 - k * 30)}, ${Math.round(180 + k * 50)}, ${Math.round(170 + k * 50)})`;
      }
      const k = (t - 0.5) * 2;
      return `rgb(${Math.round(200 - k * 130)}, ${Math.round(230 - k * 30)}, ${Math.round(210 - k * 90)})`;
    };

    // The cell fills are fixed light pastels in both themes, so the text on
    // them is fixed dark ink (Soil Ink / Soft Ink) rather than var(--ink):
    // in dark mode --ink turns near-white and the profit figures fell to
    // ~1.2:1 against the pale green. Dark ink holds >= 4.5:1 on every fill.
    return `
      <div style="overflow-x:auto;">
        <table style="border-collapse:separate;border-spacing:4px;margin:0 auto;font-size:.82rem;">
          <thead>
            <tr>
              <th></th>
              <th colspan="${ps.length}" style="text-align:center;font-weight:600;color:var(--ink-soft);padding-bottom:6px;font-size:.74rem;letter-spacing:.1em;text-transform:uppercase;">Price change →</th>
            </tr>
            <tr>
              <th style="font-weight:600;color:var(--ink-soft);font-size:.74rem;padding:6px;">Yield ↓</th>
              ${ps.map(p => `<th style="font-weight:600;color:var(--ink-soft);padding:6px 10px;">${p > 0 ? '+' : ''}${p}%</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${ys.map(y => `
              <tr>
                <td style="font-weight:600;color:var(--ink-soft);padding:6px 10px;text-align:right;">${y > 0 ? '+' : ''}${y}%</td>
                ${ps.map(p => {
      const c = lookup[`${y}_${p}`];
      if (!c) return '<td></td>';
      const isBase = y === 0 && p === 0;
      return `<td style="background:${colorFor(c.projected_profit)};padding:10px 12px;border-radius:6px;min-width:72px;text-align:center;font-weight:${isBase ? 700 : 500};color:#1d1a15;${isBase ? 'outline:2px solid var(--brand-deep);outline-offset:-2px;' : ''}">
                    ${INR(c.projected_profit)}
                    <div style="font-size:.68rem;color:#4a4339;margin-top:2px;">${FIX(c.projected_roi_pct, 0)}% ROI</div>
                  </td>`;
    }).join('')}
              </tr>`).join('')}
          </tbody>
        </table>
        <div style="text-align:center;margin-top:10px;font-size:.78rem;color:var(--ink-soft);">Base profit (0%, 0%) highlighted · green = higher profit</div>
      </div>`;
  }

  // Thrown after a response was actually received but had a non-2xx status.
  // Kept distinct from a genuine network-level failure (fetch rejecting,
  // e.g. TypeError: Failed to fetch) so the catch block below never confuses
  // real backend validation/server errors with "the backend is unreachable".
  class HttpError extends Error {
    constructor(status, message) {
      super(message);
      this.name = 'HttpError';
      this.status = status;
    }
  }
  // fetch() itself rejected (offline, DNS, refused connection). Tagged so a
  // TypeError thrown by a bug in a render function isn't mistaken for one.
  class NetworkError extends Error {
    constructor(cause) {
      super(cause && cause.message ? cause.message : 'Network request failed');
      this.name = 'NetworkError';
    }
  }
  // No answer within apiTimeoutMs(). A stalled /api/msp-vs-market used to
  // leave "Working…" (aria-busy) on screen for over a minute.
  class TimeoutError extends Error {
    constructor() {
      super('Request timed out');
      this.name = 'TimeoutError';
    }
  }
  // ~20 s: room for a cold serverless start on a slow phone connection,
  // short enough that nobody is left staring at a skeleton. Tests shorten it
  // with window.MM_API_TIMEOUT_MS.
  const apiTimeoutMs = () => Number(window.MM_API_TIMEOUT_MS) || 20000;
  // Vercel's bot check (403, HTML, x-vercel-mitigated: challenge). mm-core's
  // check when present; the same test inline when dashboard.js runs alone.
  const isBotChallenge = (res) => (window.MM && window.MM.isBotChallenge)
    ? window.MM.isBotChallenge(res)
    : !!(res && res.status === 403 && (/challenge/i.test(res.headers.get('x-vercel-mitigated') || '') ||
      /text\/html/i.test(res.headers.get('content-type') || '')));

  /* ---------- Reference-data GET cache ----------
     This farm's /api/soil/{region} and /api/weather/{region} pair is fetched
     independently by the simulate, batch-simulate and optimal-mix handlers, so
     moving between tools re-requests the same unchanging rows every time.

     Deliberately an allowlist of reference endpoints rather than "cache every
     GET". A blanket GET cache has to guess when a write invalidates it, and
     guessing wrong breaks things in both directions: /api/ml/status changes
     after a retrain and /api/expense/* after a logged expense (both must never
     be cached), while /api/simulate, /api/batch-simulate and /api/optimal-mix
     are POSTs that compute rather than write, so treating them as mutations
     would pointlessly discard the soil/weather entries the very flow this is
     meant to help depends on. Restricting the cache to per-region reference
     tables -- soil composition, seasonal weather averages, the region and crop
     lists -- removes that whole question: nothing the user does in a session
     changes them, so nothing needs invalidating.

     Memoising the in-flight promise (not just the value) also collapses
     concurrent duplicates, which HTTP caching alone does not do. */
  const REFERENCE_GET = /^\/api\/(soil|weather|regions|crops)(\/|\?|$)/;
  // These come from CSVs that only change on a deploy or a data refresh, so a
  // few minutes is safe and, unlike the backend's blanket 30 s Cache-Control,
  // long enough to actually survive a user reading one tool's results before
  // opening the next. A page reload always starts clean.
  const GET_TTL_MS = 5 * 60 * 1000;

  /* The store itself lives in mm-core, which loads before this file on every
     page that has it. Sharing it is what stops /api/regions being fetched
     twice on this page -- once for mm-core's farm bar, once for the region
     <select> here. The local Map is the fallback for loading dashboard.js on
     its own. Either way the memo holds the in-flight promise, not the settled
     value, so concurrent callers collapse into one request. */
  const localMemo = new Map();

  function memoGet(key, ttlMs, producer) {
    const shared = window.MM && window.MM.memoGet;
    if (shared) return shared(key, ttlMs, producer);
    const hit = localMemo.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
    const promise = producer();
    localMemo.set(key, { at: Date.now(), promise });
    // Never remember a failure as if it were a result.
    promise.catch(() => {
      const current = localMemo.get(key);
      if (current && current.promise === promise) localMemo.delete(key);
    });
    return promise;
  }

  function isCacheableGet(url, opts) {
    if (opts.body || (opts.method || 'GET').toUpperCase() !== 'GET') return false;
    // Relative URLs throughout; the base is only needed to parse the path.
    try { return REFERENCE_GET.test(new URL(url, location.origin).pathname); }
    catch (_) { return false; }
  }

  async function apiRequest(url, opts) {
    // One controller per request: it times out the response and its body.
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ctrl ? setTimeout(() => { timedOut = true; ctrl.abort(); }, apiTimeoutMs()) : null;
    if (ctrl && opts.signal) opts.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    try {
      let res;
      try {
        res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, ...(ctrl ? { signal: ctrl.signal } : {}) });
      } catch (netErr) {
        throw timedOut ? new TimeoutError() : new NetworkError(netErr);
      }
      if (isBotChallenge(res)) {
        const e = new HttpError(403, '403 · bot challenge');
        e.challenge = true;
        throw e;
      }
      if (!res.ok) {
        let msg;
        try {
          const errData = await res.json();
          const d = errData && errData.detail;
          if (typeof d === 'string') msg = d;
          else if (Array.isArray(d)) msg = d.map(e => (e && (e.msg || e.message)) || JSON.stringify(e)).join('; ');
          else if (d && typeof d === 'object') msg = JSON.stringify(d);
          else msg = res.statusText;
        } catch { msg = res.statusText; }
        throw new HttpError(res.status, `${res.status} · ${msg}`);
      }

      try { return await res.json(); }
      catch (bodyErr) { throw timedOut ? new TimeoutError() : bodyErr; }
    } catch (err) {
      // A real HTTP error response (400/422/500...) is not a "backend
      // unreachable" condition — surface it as-is via the normal error path
      // instead of masking it with fabricated offline-heuristic results.
      if (err instanceof HttpError) throw err;

      // Genuine network-level failure (fetch rejected, e.g. offline / DNS /
      // CORS / connection refused) or no answer in time: try the offline
      // fallback for key routes.
      const offline = window.AgriSimOffline;
      const body = opts.body ? tryParseJSON(opts.body) : null;
      if (offline) {
        if (url.includes('/api/simulate') && body) {
          flashOfflineBanner();
          return offline.simulate(body);
        }
        if (url === '/api/crop' && body) {
          flashOfflineBanner();
          return offline.recommend(body);
        }
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function api(url, opts = {}) {
    const data = isCacheableGet(url, opts)
      ? await memoGet(url, GET_TTL_MS, () => apiRequest(url, opts))
      : await apiRequest(url, opts);

    // Dispatched on cache hits too: mm-analytics counts tool runs off this
    // event, and the user ran the tool whether or not bytes crossed the wire.
    window.dispatchEvent(new CustomEvent('mitti-api-success', { detail: { url, opts, data } }));
    return data;
  }
  function tryParseJSON(s) { try { return JSON.parse(s); } catch { return null; } }

  // Resolves once CROP_NAMES is filled (or the lookup failed -- labels then
  // fall back to title-cased ids). /api/crops is memo-cached, so the region/
  // crop <select> population below shares this same request.
  const cropNamesReady = api('/api/crops').then(list => {
    (Array.isArray(list) ? list : []).forEach(c => { if (c && c.crop_id) CROP_NAMES[c.crop_id] = c.crop_name || titleCase(c.crop_id); });
  }).catch(() => {});
  let offlineBannerShown = false;
  function flashOfflineBanner() {
    if (offlineBannerShown) return;
    offlineBannerShown = true;
    const el = document.createElement('div');
    el.className = 'offline-banner';
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1l22 22"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><path d="M10.71 5.05A16 16 0 0 1 22.58 9"/><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
      <span><strong>Running in offline mode.</strong> Backend unreachable — using on-device simulator.</span>`;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('offline-banner--hide'), 8000);
    setTimeout(() => el.remove(), 8600);
  }
  /* Phase 4.7: a loading state shaped like the result it stands in for (a
     heading, three figures, two lines), not a spinner, with the step in
     words for everyone and announced once to screen readers.
     While it shows, the tool's own run buttons are disabled (F-10): a second
     tap used to start a second request whose answer could land after, and
     overwrite, the first. They come back as soon as the loading state is
     replaced -- by a result, an error or an empty state -- so no handler
     has to remember to do it. */
  function showLoading(el, label = 'Working…') {
    el.setAttribute('aria-busy', 'true');
    el.innerHTML =
      `<div class="loading loading--skel" role="status">
         <div class="skel" aria-hidden="true">
           <div class="skel__head"></div>
           <div class="skel__kpis"><div></div><div></div><div></div></div>
           <div class="skel__line"></div>
           <div class="skel__line skel__line--short"></div>
         </div>
         <span class="loading__text">${text(label)}</span>
       </div>`;
    holdRunButtons(el);
  }
  const busyOutputs = new WeakSet();
  function holdRunButtons(out) {
    const tool = out.closest('.tool');
    if (!tool || busyOutputs.has(out)) return;
    // Only buttons that start a run and are enabled now: buttons inside a
    // result act on that result, and a button its own tool disabled (disease
    // scan before a photo is chosen) is not ours to re-enable.
    const held = Array.from(tool.querySelectorAll('form[data-form] button, button[data-action]'))
      .filter(b => !b.closest('.output') && !b.disabled && (b.type === 'submit' || b.hasAttribute('data-action')));
    busyOutputs.add(out);
    held.forEach(b => { b.disabled = true; b.setAttribute('aria-busy', 'true'); b.classList.add('is-busy'); });
    let timer = null;
    const release = () => {
      observer.disconnect();
      clearTimeout(timer);
      busyOutputs.delete(out);
      out.removeAttribute('aria-busy');
      held.forEach(b => { b.disabled = false; b.removeAttribute('aria-busy'); b.classList.remove('is-busy'); });
    };
    const observer = new MutationObserver(() => {
      if (!out.firstElementChild || !out.firstElementChild.classList.contains('loading')) release();
    });
    observer.observe(out, { childList: true });
    // Backstop: a request that never settles must not lock the tool for good.
    timer = setTimeout(release, 90000);
  }
  // The band at the top of the screen that a scrolled-to element would hide
  // beneath: the fixed nav plus the Farm Profile bar that sticks under it.
  // Measuring only the nav's 72px left every scroll target's top edge tucked
  // behind the bar. Measured live because the bar changes height (summary vs.
  // edit mode, wrapping onto two lines on a phone).
  function stickyChromeBottom() {
    let bottom = 0;
    document.querySelectorAll('#nav, .mm-farm-bar').forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
      else if (cs.position === 'sticky') bottom = Math.max(bottom, (parseFloat(cs.top) || 0) + el.offsetHeight);
    });
    return bottom || 72;
  }
  /* Telemetry panels sit above the fold, so a backend hiccup was the
     first thing a user read — as raw HTTP text ("404 · File not found").
     Keep the failure honest but calm, and never leak the status line. */
  function telemetryUnavailable(el, message) {
    if (!el) return;
    el.innerHTML =
      `<div class="telemetry-na">
         <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
         ${text(message)}
       </div>`;
  }

  // A likely network-level failure: either the browser reports itself
  // offline, or fetch() itself rejected (wrapped as NetworkError in
  // apiRequest) rather than returning an HttpError with a real status.
  // Deliberately excludes HttpError (real backend 4xx/5xx responses), which
  // should keep showing their actual message instead of a generic one.
  function isLikelyOffline(err) {
    if (!navigator.onLine) return true;
    return err instanceof NetworkError;
  }

  // A backend HttpError's message is developer/API text (e.g. "422 · field
  // required" or a raw FastAPI validation dump) -- useful in the console,
  // meaningless or alarming to a farmer. Map it to plain, actionable copy
  // instead of showing it verbatim. A plain Error thrown by our own code
  // (e.g. "Select a farm/region first...") is already farmer-friendly and
  // is shown as authored -- only HttpError gets translated here.
  function friendlyHttpMessage(err) {
    const status = err.status;
    if (err.challenge) return text('Our server is checking traffic from your network. Reload the page in a minute and try again.');
    if (status === 429) return text('Too many requests in a short time. Please wait a minute and try again.');
    if (status === 400 || status === 422) return text("Some of the details entered don't look right. Please check the form and try again.");
    if (status === 401 || status === 403) return text('Please sign in again to continue.');
    if (status === 404) return text("That couldn't be found. Try refreshing the page.");
    if (status >= 500) return text('Something went wrong on our end. Please try again in a moment.');
    return text('Something went wrong. Please try again.');
  }

  /* ---------- Retry from an error card ----------
     The run that led to an output is remembered (its form or its button), so
     "Try again" on a timeout repeats exactly that run. */
  const lastRun = new WeakMap(); // output -> form[data-form] | button[data-action]
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!form.matches || !form.matches('form[data-form]') || form.closest('.output')) return;
    const out = form.closest('.tool')?.querySelector('.output');
    if (out) lastRun.set(out, form);
  }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.tool button[data-action]');
    if (b && !b.closest('.output')) {
      const out = b.closest('.tool')?.querySelector('.output');
      if (out) lastRun.set(out, b);
      return;
    }
    const retry = e.target.closest && e.target.closest('[data-mm-retry]');
    if (retry) {
      const out = retry.closest('.output');
      const tool = out && out.closest('.tool');
      const run = (out && lastRun.get(out)) ||
        (tool && Array.from(tool.querySelectorAll('form[data-form], button[data-action]')).find(n => !n.closest('.output')));
      if (!run) { location.reload(); return; }
      if (run.tagName === 'FORM') {
        if (run.requestSubmit) run.requestSubmit();
        else run.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      } else run.click();
      return;
    }
    if (e.target.closest && e.target.closest('[data-mm-reload]')) location.reload();
  });
  const ERR_ICON = '<svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>';
  // data-mm-error: mm-enhance.js leaves error cards without the
  // "updated … · Source" footer, which only belongs under a real result.
  const errorCard = (title, body, action = '') =>
    `<div class="alert alert--red" data-mm-error role="alert">${ERR_ICON}
      <div class="alert__body"><strong>${text(title)}</strong><p>${body}</p>${action}</div></div>`;

  function showError(el, err) {
    if (err instanceof TimeoutError && navigator.onLine) {
      el.innerHTML = errorCard('This is taking too long',
        text('The server did not answer in time. Your connection may be slow, or the server is busy.'),
        `<p><button type="button" class="btn btn-primary btn-sm" data-mm-retry>${text('Try again')}</button></p>`);
      return;
    }
    if (err instanceof HttpError && err.challenge) {
      el.innerHTML = errorCard('Please reload the page', friendlyHttpMessage(err),
        `<p><button type="button" class="btn btn-primary btn-sm" data-mm-reload>${text('Reload page')}</button></p>`);
      return;
    }
    if (isLikelyOffline(err)) {
      // Phase 4.7: say what the tool needs and show its last saved result
      // with the date (mm-results.js), instead of only "reconnect".
      if (window.MMResults && el.matches && el.matches('.output[data-out]')) { window.MMResults.showOffline(el); return; }
      el.innerHTML = `<div class="alert alert--red" data-mm-error><svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1l22 22"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><path d="M10.71 5.05A16 16 0 0 1 22.58 9"/><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
        <div class="alert__body"><strong>${text("You're offline")}</strong><p>${text('Reconnect to use this tool.')}</p></div></div>`;
      return;
    }
    if (err instanceof HttpError) {
      console.error('API error:', err.status, err.message);
      el.innerHTML = errorCard('Request failed', friendlyHttpMessage(err),
        err.status >= 500 || err.status === 429 ? `<p><button type="button" class="btn btn-ghost btn-sm" data-mm-retry>${text('Try again')}</button></p>` : '');
      return;
    }
    // Our own thrown Errors carry farmer-facing copy; anything else (a
    // render bug, a missing chart library) is developer text -- log it and
    // show something generic rather than "Cannot read properties of undefined".
    const authored = err && err.userFacing;
    if (!authored) console.error(err);
    el.innerHTML = errorCard('Request failed',
      authored ? text(err.message) : text('Something went wrong showing this result. Please try again.'));
  }
  // An Error whose message is written for the farmer and safe to show as-is.
  function userError(message) {
    const e = new Error(message);
    e.userFacing = true;
    return e;
  }
  function formToObj(form) {
    const obj = {};
    new FormData(form).forEach((v, k) => { obj[k] = v; });
    return obj;
  }

  /* ---------- Label association ----------
     Every tool field is markup of the shape
       <div class="field"><label>Region</label><select name="region_id">…
     -- the <label> is a sibling with no `for`, and the controls have no ids, so
     none of the ~80 dashboard inputs were programmatically labelled: a screen
     reader announced "combo box" with no clue what it selects. Wire each
     .field's label to its control once, at boot, rather than hand-editing
     every block (and re-breaking it on the next tool added). */
  (function associateLabels() {
    let seq = 0;
    document.querySelectorAll('.field').forEach((field) => {
      const label = field.querySelector(':scope > label');
      const control = field.querySelector('input, select, textarea');
      if (!label || !control || label.htmlFor) return;
      if (!control.id) control.id = `fld-${control.name || 'x'}-${++seq}`;
      label.htmlFor = control.id;
    });
  })();

  /* ---------- Tool outputs announce themselves ----------
     Every tool replaces its .output panel's content asynchronously (loading
     -> result), but none of the ~20 panels were live regions, so a screen
     reader had no way to know a result had landed short of re-exploring the
     page. Marked once, at boot, for the same reason associateLabels() is:
     one place instead of hand-editing every tool block. */
  document.querySelectorAll('.output').forEach((el) => {
    el.setAttribute('aria-live', 'polite');
  });

  /* ---------- Tool outputs stay in the active language ----------
     i18n.js only translates text present in the DOM at the moment it runs;
     anything rendered afterwards needs AgriSimI18n.retranslate() called
     explicitly. The crop-recommendation panel does that itself, but the
     other ~17 tools set .output's innerHTML directly (loading -> result or
     error) with no retranslate() call, so once a non-English language is
     active, every one of those results silently reverts to English until
     the user flips the language switcher again. Watch every panel instead
     of hand-wiring each render call site: an innerHTML swap is a childList
     mutation, so observing that (not characterData) re-translates the new
     content without the observer re-triggering on retranslate()'s own
     in-place text edits. */
  // Scoped and coalesced: every render, footer and gauge insert used to
  // re-walk the whole page, once per mutation batch. Now it is one pass per
  // frame, handed only the outputs that changed. retranslate(root) is
  // passed the subtree; an i18n.js that ignores the argument still works
  // (it walks the page), and one that honours it walks just that panel.
  (function keepToolOutputsTranslated() {
    const outputs = document.querySelectorAll('.output');
    if (!outputs.length) return;
    const dirty = new Set();
    let queued = false;
    const flush = () => {
      queued = false;
      const roots = Array.from(dirty);
      dirty.clear();
      const i18n = window.AgriSimI18n;
      if (!i18n || i18n.getLanguage() === 'en' || !roots.length) return;
      if (i18n.retranslate.length >= 1) roots.forEach((root) => i18n.retranslate(root));
      else i18n.retranslate();
    };
    const observer = new MutationObserver((records) => {
      records.forEach((r) => {
        const out = r.target.closest ? r.target.closest('.output') : null;
        if (out) dirty.add(out);
      });
      if (!queued && dirty.size) {
        queued = true;
        (window.requestAnimationFrame || setTimeout)(flush);
      }
    });
    outputs.forEach((el) => observer.observe(el, { childList: true, subtree: true }));
  })();

  /* ---------- A finished run lands on the top of its result ----------
     Pressing Simulate used to drop the user in the middle of their answer:
     from scrollY 550 the page ended at 2,578, looking at the sensitivity grid
     at the *bottom* of a 2,200px result, and they had to scroll up to find the
     headline numbers. The cause is the browser's scroll anchoring -- it pins
     an element below the output and holds it still on screen while the result
     grows above it, which drags the viewport down by the result's height.
     Nothing on this page benefits from anchoring (the content that loads late
     sits below the tools, not above them), so it's off, and a run the user
     started is then brought to the result's top edge explicitly.

     Only a run that showed the loading state counts as "fresh": that's every
     fetch-backed tool, and it naturally leaves out the Season ledger, whose
     synchronous re-render after each "Add expense" would otherwise yank the
     page away from the form someone is still typing into. */
  (function revealFreshResults() {
    document.documentElement.style.overflowAnchor = 'none';

    const armed = new WeakMap(); // output -> { sawLoading, at }
    const arm = (out) => { if (out) armed.set(out, { sawLoading: false, at: Date.now() }); };
    // Forms and buttons rendered *inside* a result (e.g. "Apply" on a
    // template card) act on that result -- they aren't new runs.
    document.addEventListener('submit', (e) => {
      const form = e.target;
      if (!form.matches || !form.matches('form[data-form]') || form.closest('.output')) return;
      arm(form.closest('.tool')?.querySelector('.output'));
    }, true);
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('.tool button[data-action]');
      if (!b || b.closest('.output')) return;
      arm(b.closest('.tool')?.querySelector('.output'));
    }, true);

    function revealTop(out) {
      const chrome = stickyChromeBottom();
      const r = out.getBoundingClientRect();
      // Already readable from its first line: leave the page where it is.
      // Only moving when the top is hidden or low on screen keeps a short
      // answer that's already in view from causing any motion at all.
      if (r.top >= chrome && (r.bottom <= innerHeight || r.top <= innerHeight * 0.4)) return;
      window.mmScroll.to(window.scrollY + r.top - chrome - 12);
    }

    const observer = new MutationObserver((records) => {
      const seen = new Set();
      records.forEach(({ target }) => {
        if (seen.has(target)) return;
        seen.add(target);
        const state = armed.get(target);
        if (!state) return;
        if (Date.now() - state.at > 60000) { armed.delete(target); return; }
        if (target.firstElementChild?.classList.contains('loading')) { state.sawLoading = true; return; }
        if (!state.sawLoading) return;
        armed.delete(target);
        // Wait a frame so charts and tables finish laying out first.
        requestAnimationFrame(() => revealTop(target));
      });
    });
    document.querySelectorAll('.output').forEach((el) => observer.observe(el, { childList: true }));

    // Focus-driven scrolling (Tab into a field, the invalid-field jump above)
    // honours scroll-padding-top, which style.css sizes for the nav alone --
    // so a focused field could land hidden under the Farm Profile bar.
    const syncScrollPadding = () => {
      document.documentElement.style.scrollPaddingTop = (stickyChromeBottom() + 16) + 'px';
    };
    syncScrollPadding();
    window.addEventListener('resize', syncScrollPadding);
    window.addEventListener('load', () => {
      syncScrollPadding();
      const bar = document.querySelector('.mm-farm-bar');
      if (bar && 'ResizeObserver' in window) new ResizeObserver(syncScrollPadding).observe(bar);
    });
  })();

  /* ---------- Constraint failures never disappear silently ----------
     A form that fails HTML validation never fires `submit`, so the tool's own
     handler -- and every error path in it -- is skipped and the Run button
     reads as dead. That already happened for real: the pest tool auto-filled a
     measured 27.9 °C into an input declared step="0.5", and clicking Run did
     nothing a user could interpret. The step constraints are fixed, but any
     future one should announce itself rather than swallow the click. */
  document.addEventListener('invalid', (e) => {
    const el = e.target;
    if (!el || !el.closest || !el.closest('form[data-form]')) return;
    const label = el.closest('.field')?.querySelector('label')?.textContent?.trim() || el.name || 'A field';
    window.MM?.toast?.(`${label}: ${el.validationMessage}`, 4000);
    el.closest('.tool')?.classList.add('active');
    window.mmScroll.intoView(el, 'center');
  }, true);

  /* ---------- Sidebar groups ----------
     On desktop the rail is a scannable palette. Below 860px it no longer
     sits in the page at all: the mobile shell (Phase 4.2, below) opens one
     section of it at a time as a bottom sheet from the tab bar. The groups
     used to collapse into disclosures there instead, which still left the
     whole rail above the active tool. */
  const groupEls = $$('.sidebar__group');

  // Real ARIA tabs, not just styled buttons: role=tablist wraps the seven
  // groups (leaving the search box and "no matches" status outside it, since
  // neither is a tab), each button becomes role=tab with a roving tabindex,
  // and each .tool panel becomes its labelled tabpanel. This is what lets
  // Up/Down move between tools directly instead of tabbing through all 24.
  const tablist = document.createElement('div');
  tablist.className = 'sidebar__tablist';
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-orientation', 'vertical');
  tablist.setAttribute('aria-label', 'Dashboard tools');
  groupEls[0]?.parentNode.insertBefore(tablist, groupEls[0]);
  groupEls.forEach(group => tablist.appendChild(group));

  const sidebarMq = window.matchMedia('(max-width: 860px)');

  /* ---------- Sidebar tool switcher ---------- */
  const btns = $$('.sidebar__btn');
  const tools = $$('.tool');

  // Wire the tab/tabpanel relationship once. aria-selected is what a real
  // tab announces (not aria-current, which is for landmark-style "you are
  // here" and would double up with role=tab's own selected state).
  btns.forEach(b => {
    const tool = b.dataset.tool;
    b.setAttribute('role', 'tab');
    b.id = `tool-tab-${tool}`;
    b.setAttribute('aria-controls', `tool-panel-${tool}`);
    b.setAttribute('aria-selected', String(b.classList.contains('active')));
    // Roving tabindex: exactly one tab is a Tab stop; arrow keys move among
    // the rest without pulling Tab through all 24 of them.
    b.tabIndex = b.classList.contains('active') ? 0 : -1;
  });
  tools.forEach(t => {
    const tool = t.dataset.tool;
    t.setAttribute('role', 'tabpanel');
    t.id = `tool-panel-${tool}`;
    t.setAttribute('aria-labelledby', `tool-tab-${tool}`);
  });

  // Only buttons that are on screen: not search-filtered out, and on a
  // phone only those in the section the sheet is showing.
  function reachableTabs() {
    return btns.filter(b => {
      if (b.hidden) return false;
      const group = b.closest('.sidebar__group');
      if (!group || group.hidden) return false;
      if (sidebarMq.matches && !b.getClientRects().length) return false;
      return true;
    });
  }

  function activateTool(b, { focusButton = false } = {}) {
    // Re-activating the tool you're already on shouldn't re-run the switch --
    // without this, a habitual double-click (or an arrow key that lands back
    // on the same tab) replays the scroll and the toolIn fade on content
    // that never actually changed.
    if (b.classList.contains('active')) return;
    const target = b.dataset.tool;
    btns.forEach(x => {
      const isActive = x === b;
      x.classList.toggle('active', isActive);
      x.setAttribute('aria-selected', String(isActive));
      x.tabIndex = isActive ? 0 : -1;
    });
    // Capture the outgoing tool before the active class moves, so it can fade
    // out instead of vanishing the instant the incoming one appears.
    const outgoing = tools.find(t => t.classList.contains('active') && t.dataset.tool !== target);
    // The toolIn fade is for switching (style.css); the tool open at load
    // shows at once, since its text is the page's LCP.
    tools[0]?.parentElement?.setAttribute('data-switched', '');
    tools.forEach(t => t.classList.toggle('active', t.dataset.tool === target));
    if (outgoing) {
      outgoing.classList.add('tool--leaving');
      // Reading offsetHeight forces the browser to commit the display:block,
      // opacity:1 state to a frame before the next line changes opacity --
      // without this the two style changes coalesce into one and there's
      // nothing for the transition to animate from.
      void outgoing.offsetHeight;
      outgoing.style.opacity = '0';
      const cleanup = () => {
        outgoing.classList.remove('tool--leaving');
        outgoing.style.opacity = '';
      };
      outgoing.addEventListener('transitionend', cleanup, { once: true });
      setTimeout(cleanup, 250); // backstop if transitionend never fires
    }
    // The rail scrolls independently of the page (it has its own max-height
    // and overflow), so a selection made programmatically -- a deep link, an
    // "open the irrigation schedule" cross-link from inside another tool --
    // can land on a button that's currently scrolled out of view in the rail
    // itself. 'nearest' only moves it when it's actually offscreen, so a
    // plain visible click never triggers any motion here.
    b.scrollIntoView({ block: 'nearest' });
    if (focusButton) b.focus();
    // Deep-linking already reads ?tool= on first paint (mm-core.js), but
    // switching tools never wrote it back -- refreshing, copying the URL, or
    // sharing a link always returned to whatever tool the page happened to
    // load with, not the one on screen. replaceState (not pushState) keeps
    // the current view bookmarkable/shareable without turning every tool
    // click into its own back-button stop.
    const url = new URL(location.href);
    url.searchParams.set('tool', target);
    history.replaceState(history.state, '', url);
    // Every tool is display:none except the active one, so the panel that
    // just appeared always starts at the top of .toolbox -- but the window's
    // scroll position doesn't know that. Left alone, switching tools while
    // scrolled deep into a long one (e.g. a filled-out simulator) drops the
    // user into whatever happens to occupy that same pixel offset in the new
    // tool: often blank space, sometimes an unrelated section. Scrolling the
    // new tool's top edge just clear of the sticky nav on every switch, on
    // every breakpoint, is what makes tool-switching read as a tab change
    // rather than a broken page jump; it's a no-op scroll (and therefore
    // invisible) whenever the user was already near the top.
    const nextTool = tools.find(t => t.dataset.tool === target);
    if (nextTool) {
      const y = nextTool.getBoundingClientRect().top + window.scrollY - stickyChromeBottom() - 12;
      window.mmScroll.to(y);
    }
  }

  btns.forEach(b => b.addEventListener('click', () => activateTool(b)));

  // Arrow-key roving navigation, automatic-activation model: moving focus
  // with an arrow key activates that tab immediately, matching the click
  // behavior instead of requiring a separate confirm step. Left/Right are
  // included alongside Up/Down since a vertical rail full of icon+label
  // buttons reads like a list either way, and supporting both costs nothing.
  tablist.addEventListener('keydown', (e) => {
    const current = e.target.closest('.sidebar__btn');
    if (!current) return;
    const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
    const backward = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
    if (!forward && !backward && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();

    const reachable = reachableTabs();
    const i = reachable.indexOf(current);
    if (i === -1) return;
    let next;
    if (e.key === 'Home') next = reachable[0];
    else if (e.key === 'End') next = reachable[reachable.length - 1];
    else if (forward) next = reachable[(i + 1) % reachable.length];
    else next = reachable[(i - 1 + reachable.length) % reachable.length];

    if (next) activateTool(next, { focusButton: true });
  });

  /* ---------- Tool empty states ----------
     Each .output starts empty, so a freshly-opened tool was just a form
     with dead space under it. Describe what the tool actually returns.
     showLoading/showError/results all overwrite innerHTML, so these
     disappear on their own the moment a tool is run. */
  const TOOL_OUTPUTS = {
    score: ['One blended 0-100 farm grade', 'Profit, risk & market pillars', 'Field-health & pest pressure (if located)', 'Top alternative crops'],
    recommend: ['Ranked crop shortlist', 'Expected ROI per crop', 'Risk & soil-health score', 'Yield range from district records'],
    simulate: ['Yield in kg/acre', 'Full cost breakdown', 'Profit & ROI', 'Water efficiency & nutrient gap'],
    rotation: ['Kharif × rabi pairings', 'Combined two-season profit', 'Soil nitrogen impact', 'Ranked rotation options'],
    templates: ['Preset farming strategies', 'Expected return per template', 'Risk profile', 'Best-fit match for your plot'],
    compare: ['Side-by-side metrics', 'Winner per category', 'Profit difference', 'Water & input demand'],
    mix: ['Acres for each crop', 'Blended profit estimate', 'What spreading risk costs', 'Per-crop share'],
    forecast: ['Weekly price, 1 to 26 weeks ahead', '80% price range', 'Model or simple rule, per week', 'Warning when prices are old'],
    msp: ['MSP vs live mandi price', 'Gap per quintal', 'Whether MSP beats market', 'Procurement guidance'],
    sell: ['Sell now vs hold, in rupees', 'Storage and interest counted', 'What you risk if prices fall', 'Every holding period compared'],
    arbitrage: ['Price gaps across mandis', 'Transport-adjusted margin', 'Best destination mandi', 'Net gain per quintal'],
    calendar: ['Sowing-to-harvest timeline', 'Stage-wise field tasks', 'Critical care windows', 'Days to maturity'],
    irrigation: ['Week-by-week water plan', 'Critical stress stages', 'Total season water need', 'Rainfall offset'],
    fertilizer: ['Urea / DAP / MOP in kg/acre', 'Nutrient gap vs target', 'Split application timing', 'Estimated input cost'],
    pest: ['Triggered risk alerts', 'Organic & chemical treatments', 'Weather rationale per alert', 'Preventive actions'],
    loan: ['EMI & total interest', 'DSCR coverage ratio', 'Feasibility verdict', 'Repayment schedule'],
    schemes: ['Matched central & state schemes', 'Eligibility per scheme', 'Benefit amount', 'How to apply'],
    ndvi: ['Sub-field health zones', 'NDVI vegetation index', 'Stress hotspots', 'Zone-wise action list'],
    carbon: ['Estimated carbon credits', 'Revenue potential', 'Qualifying practices', 'Sequestration per acre'],
    iot: ['Live sensor readings', 'Pump control state', 'Irrigation trigger thresholds', 'Moisture history'],
    ml: ['Every model in use & how it was tested', 'Crop-recommendation confusion matrix', 'Per-crop precision & recall', 'Scenario checks & retrain dates']
  };

  const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  const SPARK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15l4-6 4 3 5-8"/></svg>';

  function renderEmptyStates() {
    Object.keys(TOOL_OUTPUTS).forEach(tool => {
      const out = document.querySelector(`[data-out="${tool}"]`);
      if (!out || out.innerHTML.trim() !== '') return;
      const items = TOOL_OUTPUTS[tool].map(t => `<li>${CHECK_SVG}<span>${t}</span></li>`).join('');
      // Not every tool takes input -- "ML status" is just a button -- so don't
      // tell those users to fill in fields that aren't there.
      const hasForm = !!document.querySelector(`form[data-form="${tool}"]`);
      const hint = hasForm
        ? "Fill in the fields above and run the tool to see your results here."
        : "Press the button above to see your results here.";
      out.innerHTML =
        `<div class="tool__empty">
           <div class="tool__empty__ico">${SPARK_SVG}</div>
           <div>
             <div class="tool__empty__label">What you'll get</div>
             <ul>${items}</ul>
             <p class="tool__empty__hint">${hint}</p>
           </div>
         </div>`;
    });
  }
  renderEmptyStates();

  /* ---------- Sidebar tool filter ----------
     24 tools in a list that overflows the viewport by ~400px, with no
     way to jump to one by name. */
  (function initSidebarFilter() {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;

    const wrap = document.createElement('div');
    wrap.className = 'sidebar__search';
    wrap.innerHTML =
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
       <input type="search" id="toolFilter" placeholder="Find a tool…" aria-label="Filter tools" autocomplete="off">`;
    sidebar.prepend(wrap);

    const empty = document.createElement('div');
    empty.className = 'sidebar__empty';
    empty.textContent = 'No tools match.';
    empty.hidden = true;
    empty.setAttribute('role', 'status');
    sidebar.appendChild(empty);

    const input = wrap.querySelector('input');
    const groups = $$('.sidebar__group');

    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      let anyVisible = false;

      groups.forEach(group => {
        let groupHas = false;
        group.querySelectorAll('.sidebar__btn').forEach(btn => {
          const match = !q || btn.textContent.toLowerCase().includes(q);
          btn.hidden = !match;
          if (match) groupHas = true;
        });
        group.hidden = !groupHas;
        if (groupHas) anyVisible = true;
      });

      // While filtering, every surviving group is forced open -- otherwise on
      // mobile the search would hide its own matches inside collapsed groups.
      sidebar.classList.toggle('is-searching', !!q);

      empty.hidden = anyVisible;
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        input.value = '';
        input.dispatchEvent(new Event('input'));
      }
      // Enter opens the only remaining match
      if (e.key === 'Enter') {
        const visible = $$('.sidebar__btn').filter(b => !b.hidden);
        if (visible.length === 1) visible[0].click();
      }
    });
  })();

  /* ---------- "Tools have moved" (Phase 4.1) ----------
     The rail used to group tools by type (Market, Field, Crop health,
     Finance); it now follows the season (Plan, Grow, Sell, Money). Someone
     who learned the old groups gets one short note, dismissed for good. A
     first visit has nothing to unlearn, so the note only shows when a saved
     Farm Profile says this browser has been here before. */
  (function initMovedNote() {
    const KEY = 'mm_nav_moved_v1';
    let returning = false;
    try {
      if (localStorage.getItem(KEY)) return;
      returning = !!localStorage.getItem('mm_farm_profile');
    } catch (_) { return; }
    const sidebar = document.querySelector('.sidebar');
    if (!returning || !sidebar) return;
    const note = document.createElement('div');
    note.className = 'sidebar__moved';
    note.setAttribute('role', 'note');
    note.innerHTML =
      `<p><strong>${text('Tools have moved.')}</strong> ${text('They are now grouped by the season: Plan, Grow, Sell and Money.')}</p>
       <button type="button" class="sidebar__moved-ok">${text('Got it')}</button>`;
    const search = sidebar.querySelector('.sidebar__search');
    if (search) search.after(note); else sidebar.prepend(note);
    note.querySelector('button').addEventListener('click', () => {
      try { localStorage.setItem(KEY, '1'); } catch (_) {}
      note.remove();
    });
  })();

  /* ---------- Mobile shell (Phase 4.2) ----------
     Below 860px the rail stood above the active tool, so opening any tool
     put a list of tools on screen first. Now a bottom tab bar carries the
     season's sections (Home, Plan, Grow, Sell, More = Money + the models)
     and each opens its tools in a bottom sheet -- the same .sidebar and the
     same buttons, so deep links, the palette, search and the tab semantics
     are untouched. Desktop keeps the sidebar as it is. */
  (function initMobileShell() {
    const sidebar = document.getElementById('dashTools');
    if (!sidebar) return;
    const SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const TABS = [
      { id: 'home', label: 'Home', icon: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V10"/>' },
      { id: 'plan', label: 'Plan', icon: '<path d="M12 22V12"/><path d="M12 12C12 7 8 4 3 4c0 5 4 8 9 8z"/><path d="M12 14c0-4 3-7 9-7 0 5-3 7-9 7z"/>' },
      { id: 'grow', label: 'Grow', icon: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>' },
      { id: 'sell', label: 'Sell', icon: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>' },
      { id: 'more', label: 'More', icon: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>' },
    ];
    // Which tab a tool's group belongs to: Money and the model page live
    // under More.
    const tabFor = (group) => {
      const sec = group && group.dataset.section;
      return (sec === 'money' || sec === 'about') ? 'more' : (sec || 'home');
    };

    const bar = document.createElement('nav');
    bar.className = 'mm-tabbar';
    bar.setAttribute('aria-label', 'Dashboard sections');
    bar.innerHTML = TABS.map(t =>
      `<button type="button" class="mm-tabbar__btn" data-tab="${t.id}"${t.id === 'home' ? '' : ' aria-haspopup="dialog" aria-expanded="false" aria-controls="dashTools"'}>
         ${SVG(t.icon)}<span>${text(t.label)}</span>
       </button>`).join('');
    document.body.appendChild(bar);
    // Tell the chat launcher (positioned in JS) to clear the bar.
    const announceDock = () => document.dispatchEvent(new Event('mm:dock-changed'));
    announceDock();

    // The sheet's own header: one title per section, so each is a plain
    // text node the language switcher can translate.
    const head = document.createElement('div');
    head.className = 'sidebar__sheethead';
    head.innerHTML =
      `<h2 class="sidebar__sheettitle" id="dashToolsTitle">${TABS.filter(t => t.id !== 'home').map(t => `<span data-for="${t.id}">${text(t.label)}</span>`).join('')}</h2>
       <button type="button" class="sidebar__sheetclose" aria-label="Close">${SVG('<path d="M18 6L6 18M6 6l12 12"/>')}</button>`;
    sidebar.prepend(head);

    const backdrop = document.createElement('div');
    backdrop.className = 'mm-sheet-backdrop';
    backdrop.hidden = true;
    document.body.appendChild(backdrop);

    const mq = window.matchMedia('(max-width: 860px)');
    let opener = null;

    function syncCurrent() {
      const active = sidebar.querySelector('.sidebar__btn.active');
      const current = tabFor(active && active.closest('.sidebar__group'));
      bar.querySelectorAll('.mm-tabbar__btn').forEach(b => {
        const on = b.dataset.tab === current;
        b.classList.toggle('is-current', on);
        if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      });
    }

    function focusables() {
      return Array.from(sidebar.querySelectorAll('button, input, a[href]'))
        .filter(el => !el.disabled && el.getClientRects().length);
    }

    function openSheet(tab, btn) {
      if (sidebar.dataset.sheet === tab) { closeSheet(); return; }
      sidebar.dataset.sheet = tab;
      sidebar.classList.add('is-sheet-open');
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      sidebar.setAttribute('aria-labelledby', 'dashToolsTitle');
      document.body.classList.add('mm-sheet-open');
      backdrop.hidden = false;
      bar.querySelectorAll('[aria-expanded]').forEach(b => b.setAttribute('aria-expanded', String(b === btn)));
      opener = btn;
      // Start on the tool already open in this section, else its first one.
      const active = sidebar.querySelector('.sidebar__btn.active');
      const target = (active && active.getClientRects().length) ? active : focusables().find(el => el.classList.contains('sidebar__btn'));
      sidebar.scrollTop = 0;
      if (target) target.focus({ preventScroll: true });
    }

    function closeSheet({ restoreFocus = true } = {}) {
      if (!sidebar.classList.contains('is-sheet-open')) return;
      delete sidebar.dataset.sheet;
      sidebar.classList.remove('is-sheet-open');
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      sidebar.removeAttribute('aria-labelledby');
      document.body.classList.remove('mm-sheet-open');
      backdrop.hidden = true;
      bar.querySelectorAll('[aria-expanded]').forEach(b => b.setAttribute('aria-expanded', 'false'));
      // A search left in the box would keep every group showing next time.
      const filter = document.getElementById('toolFilter');
      if (filter && filter.value) { filter.value = ''; filter.dispatchEvent(new Event('input')); }
      if (restoreFocus && opener) opener.focus({ preventScroll: true });
      opener = null;
    }

    bar.addEventListener('click', (e) => {
      const b = e.target.closest('.mm-tabbar__btn');
      if (!b) return;
      if (b.dataset.tab === 'home') {
        closeSheet({ restoreFocus: false });
        document.querySelector('.sidebar__btn[data-tool="home"]')?.click();
        return;
      }
      openSheet(b.dataset.tab, b);
    });
    head.querySelector('.sidebar__sheetclose').addEventListener('click', () => closeSheet());
    backdrop.addEventListener('click', () => closeSheet());

    // Choosing a tool closes the sheet first (capture phase), so the
    // switch's own scroll-to-tool runs on an unlocked page, and focus goes
    // to the tool's heading rather than a button that just disappeared.
    sidebar.addEventListener('click', (e) => {
      const b = e.target.closest('.sidebar__btn');
      if (!b || !sidebar.classList.contains('is-sheet-open')) return;
      closeSheet({ restoreFocus: false });
      requestAnimationFrame(() => {
        const heading = document.querySelector(`.tool[data-tool="${b.dataset.tool}"] h2, .tool[data-tool="${b.dataset.tool}"] h3`);
        if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
      });
    }, true);

    // Esc closes; Tab stays inside the open sheet.
    document.addEventListener('keydown', (e) => {
      if (!sidebar.classList.contains('is-sheet-open')) return;
      if (e.key === 'Escape') { e.preventDefault(); closeSheet(); return; }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!sidebar.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    });

    // The sheet is a phone-only state: widening the window puts the rail
    // back in the page.
    mq.addEventListener('change', () => { if (!mq.matches) closeSheet({ restoreFocus: false }); announceDock(); });

    // Keep the current tab in step with whichever tool is active, however
    // it was chosen (deep link, palette, chatbot, cross-link).
    new MutationObserver(syncCurrent).observe(sidebar, { subtree: true, attributes: true, attributeFilter: ['class'] });
    syncCurrent();

    // Farm bar: on a phone the summary is one line; tapping it edits.
    document.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('.mm-farm-bar__text');
      if (!t || !mq.matches) return;
      t.closest('.mm-farm-bar')?.querySelector('.mm-farm-bar__edit')?.click();
    });
  })();

  /* ---------- Multi-crop picker ----------
     Compare crops used a native <select multiple> with "hold Ctrl/Cmd to
     select multiple" -- impossible on a phone, where there is no Ctrl and a
     tap replaces the selection. The select stays (hidden) as the single source
     the submit handler reads; these checkboxes just drive it. */
  const COMPARE_MAX = 6;
  function buildCropChecks(sel) {
    let box = sel.parentElement.querySelector('.crop-checks');
    if (!box) {
      box = document.createElement('div');
      box.className = 'crop-checks';
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', 'Crops to compare');
      sel.insertAdjacentElement('afterend', box);
    }
    sel.hidden = true;
    box.innerHTML = Array.from(sel.options).map(o => `
      <label class="crop-check">
        <input type="checkbox" value="${escHtml(o.value)}"${o.selected ? ' checked' : ''}>
        <span>${escHtml(o.textContent)}</span>
      </label>`).join('');
    const sync = () => {
      const checked = $$('input:checked', box).length;
      $$('input', box).forEach(cb => {
        const opt = sel.querySelector(`option[value="${cb.value}"]`);
        if (opt) opt.selected = cb.checked;
        cb.disabled = !cb.checked && checked >= COMPARE_MAX;
      });
      const count = sel.closest('.field')?.querySelector('[data-crop-count]');
      if (count) count.textContent = `(${checked}/${COMPARE_MAX})`;
    };
    box.addEventListener('change', e => {
      // Belt and braces for the disabled state: never let a seventh stick.
      if (e.target.checked && $$('input:checked', box).length > COMPARE_MAX) e.target.checked = false;
      sync();
    });
    sync();
  }

  /* ---------- Populate region & crop selects ---------- */
  Promise.all([
    api('/api/regions').catch(() => [
      { id: 'mp_sehore', name: 'MP · Sehore' },
      { id: 'up_lucknow', name: 'UP · Lucknow' },
      { id: 'mh_pune', name: 'MH · Pune' }
    ]),
    api('/api/crops').catch(() => Object.keys(CROP_LABELS).map(c => ({ crop_id: c, crop_name: CROP_LABELS[c] })))
  ]).then(([regions, crops]) => {
    const regionOpts = regions.map(r => {
      const id = r.id || r.region_id;
      const name = r.name || r.region_name || id;
      return `<option value="${escHtml(id)}">${escHtml(name)}</option>`;
    }).join('');
    $$('select[data-regions]').forEach(sel => {
      const keep = sel.value;
      sel.innerHTML = regionOpts;
      if (keep && sel.querySelector(`option[value="${keep}"]`)) sel.value = keep;
    });
    $$('select[data-crops]').forEach(sel => {
      const hasAny = sel.querySelector('option[value=""]');
      const isMulti = sel.multiple;
      const preselect = new Set(['rice', 'soybean', 'cotton']); // sensible defaults for compare
      const opts = crops.map(c => {
        const id = c.crop_id || c;
        const sel_attr = isMulti && preselect.has(id) ? ' selected' : '';
        return `<option value="${id}"${sel_attr}>${cropLabel(id)}</option>`;
      }).join('');
      sel.innerHTML = (hasAny ? hasAny.outerHTML : '') + opts;
      if (isMulti) buildCropChecks(sel);
    });

    // FIX-2: If a farm is active, pre-select its region_id across every
    // region dropdown — overriding the API default first-option. With no
    // farm yet, the one default region every page shares (MM.defaultRegion:
    // the profile's, else Sehore), so a first visit here and on /decide
    // start from the same district -- and so the same typical budget.
    const firstRegion = (savedFarm && savedFarm.region_id) ||
      (window.MM && window.MM.defaultRegion ? window.MM.defaultRegion() : '');
    if (firstRegion) {
      $$('select[data-regions]').forEach(sel => {
        if (sel.dataset.mmUserDirty === '1') return;   // a farmer's or a deep link's own pick
        const opt = sel.querySelector(`option[value="${firstRegion}"]`);
        if (opt) sel.value = firstRegion;
      });
    }

    applyCommittedCropToForms();
    fillTypicalBudgets();

    // FIX-3: Trigger initial telemetry using the farm's region (not the
    // API's first-returned region). Falls back to first select value if no farm.
    const initRegion = (savedFarm && savedFarm.region_id) || $('select[data-regions]')?.value;
    const initName = (() => {
      if (savedFarm && savedFarm.region_id) {
        // Try to find the human-readable name from the populated select
        const sel = $('select[data-regions]');
        const opt = sel && sel.querySelector(`option[value="${savedFarm.region_id}"]`);
        return opt ? opt.text : (savedFarm.district || savedFarm.state || savedFarm.region_id);
      }
      const sel = $('select[data-regions]');
      return sel ? (sel.options[sel.selectedIndex]?.text || sel.value) : '';
    })();

    if (initRegion) {
      setTimeout(() => updateRegionalTelemetry(initRegion, initName), 500);
    }
  });

  /* ---------- First-run budget: the typical cost, as on /decide (N-7) ----------
     The four budget fields (recommend, compare, rotation, farm score) used
     to ship value="15000", while /decide and the farm bar showed the
     region's typical input cost from /api/budget-default (₹23,500 for Medak
     kharif). Until the farmer sets a budget (farm bar, typing, a deep link)
     each field follows that typical cost for its form's region and season. */
  const BUDGET_FALLBACK = 20000;   // decide.js's figure when the lookup fails
  function fillTypicalBudget(form) {
    const input = form.querySelector('input[data-typical-budget]');
    if (!input || input.dataset.mmUserDirty === '1') return;
    const chosen = Number(window.MM?.profile?.get?.()?.budget_per_acre) || 0;
    if (chosen > 0) { input.value = chosen; return; }
    const region = form.elements.region_id && form.elements.region_id.value;
    const season = (form.elements.season && form.elements.season.value) || 'kharif';
    if (!region || !window.MM?.defaultBudget) { if (!input.value) input.value = BUDGET_FALLBACK; return; }
    const ask = (input._mmBudgetAsk = (input._mmBudgetAsk || 0) + 1);
    window.MM.defaultBudget(region, season).then((v) => {
      if (ask !== input._mmBudgetAsk || input.dataset.mmUserDirty === '1') return;
      if (v > 0) input.value = Math.round(v);
      else if (!input.value) input.value = BUDGET_FALLBACK;
      window.MM?.profile?.applyToForms?.();   // refreshes the "Using your farm" line
    }, () => { if (!input.value) input.value = BUDGET_FALLBACK; });
  }
  function fillTypicalBudgets() {
    $$('input[data-typical-budget]').forEach((input) => { const f = input.closest('form'); if (f) fillTypicalBudget(f); });
  }
  // Region selects are kept in step by assignment (no change event), so a
  // region change refreshes every form's figure; a season change its own.
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || !el.matches) return;
    if (el.matches('select[data-regions]')) setTimeout(fillTypicalBudgets, 0);
    else if (el.matches('form[data-form] select[name="season"]')) fillTypicalBudget(el.form);
  });
  document.addEventListener('mm:profile-changed', () => setTimeout(fillTypicalBudgets, 0));
  // A run started before the lookup answered still sends a number.
  document.addEventListener('submit', (e) => {
    const input = e.target.querySelector && e.target.querySelector('input[data-typical-budget]');
    if (input && !input.value) input.value = BUDGET_FALLBACK;
  }, true);

  // --- Dynamic Agri-Telemetry & Map Integrations (Phase 7) ---
  let telemetryMapObj = null;
  let activeTelemetryRegionId = null;

  // FIX-4: Full 30-region coordinate table sourced from FarmState.REGION_CENTROIDS.
  // Avoids the previous bug where only 4 regions were in REGION_COORDS and everything
  // else defaulted to Telangana's centroid [18.04, 78.26].
  const REGION_COORDS = (() => {
    const tbl = {};
    // Use FarmState table when available (loaded before dashboard.js via defer ordering).
    const src = (typeof window.FarmState !== 'undefined' && window.FarmState.REGION_CENTROIDS) || [];
    src.forEach(r => { tbl[r.region_id] = [r.lat, r.lon]; });
    // Bake-in a handful of fallbacks in case FarmState failed to load.
    if (!tbl['telangana_medak']) tbl['telangana_medak'] = [18.04, 78.26];
    if (!tbl['mp_sehore']) tbl['mp_sehore'] = [23.20, 77.08];
    if (!tbl['up_lucknow']) tbl['up_lucknow'] = [26.85, 80.94];
    if (!tbl['mh_pune']) tbl['mh_pune'] = [18.52, 73.85];
    return tbl;
  })();

  /* Leaflet is fetched only when the telemetry map is about to scroll into
     view. It used to load with the page: 144 KB of script ahead of this file
     and a render-blocking stylesheet from unpkg, for one map well below the
     fold that a farmer checking a price never reaches. */
  const LEAFLET = {
    css: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
    cssSri: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
    js: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
    jsSri: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
  };
  let leafletPromise = null;
  function loadLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    const add = (tag, attrs) => new Promise((resolve, reject) => {
      const el = Object.assign(document.createElement(tag), attrs, { crossOrigin: 'anonymous' });
      el.onload = resolve;
      el.onerror = reject;
      document.head.appendChild(el);
    });
    leafletPromise = Promise.all([
      add('link', { rel: 'stylesheet', href: LEAFLET.css, integrity: LEAFLET.cssSri }),
      add('script', { src: LEAFLET.js, integrity: LEAFLET.jsSri }),
    ]).then(() => window.L, (err) => { leafletPromise = null; throw err; });
    return leafletPromise;
  }

  // Resolves once `el` is within a screen of the viewport.
  function whenNearViewport(el) {
    if (!('IntersectionObserver' in window)) return Promise.resolve();
    return new Promise((resolve) => {
      const io = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) { io.disconnect(); resolve(); }
      }, { rootMargin: '100% 0px' });
      io.observe(el);
    });
  }

  // The weather that drives the pest overlay can arrive before the map
  // exists; the map draws it once it does.
  let lastPestOverlay = null;

  function drawPestRiskOverlay(coords, w) {
    lastPestOverlay = { regionId: activeTelemetryRegionId, coords, w };
    if (!telemetryMapObj) return;

    // Remove any previous pest risk layers
    telemetryMapObj.eachLayer(layer => {
      if (layer.options && layer.options.className === 'pest-risk-zone') {
        telemetryMapObj.removeLayer(layer);
      }
    });

    const temp = w.avg_temp_c || 25;
    const rain = w.rainfall_mm || 500;

    let riskLevel = "Low";
    let color = "#10b981"; // green
    let fillOpacity = 0.08;
    let description = "Low risk of fungal/insect infestations.";

    if (temp > 25 && rain > 600) {
      riskLevel = "High";
      color = "#ef4444"; // red
      fillOpacity = 0.28;
      description = "Critical Risk! High temp & rainfall favor Blast & Stem Borer outbreaks.";
    } else if (temp > 22 && rain > 350) {
      riskLevel = "Moderate";
      color = "#f59e0b"; // orange
      fillOpacity = 0.18;
      description = "Moderate Risk. Watch for leafhoppers and mild rust infections.";
    }

    // Draw a circle indicating the risk zone around the farm/region centroid
    const radiusInMeters = riskLevel === "High" ? 600 : riskLevel === "Moderate" ? 400 : 200;

    const circle = L.circle(coords, {
      color: color,
      fillColor: color,
      fillOpacity: fillOpacity,
      weight: 1.5,
      dashArray: riskLevel === "High" ? '4, 4' : null,
      className: 'pest-risk-zone'
    }).addTo(telemetryMapObj);

    // Add a warning tooltip to the risk zone
    circle.bindTooltip(`<b>${riskLevel} Pest Risk Zone</b><br>${description}`, {
      permanent: true,
      direction: 'top',
      opacity: 0.9,
      className: 'pest-tooltip'
    });
  }

  function updateRegionalTelemetry(regionId, regionName) {
    activeTelemetryRegionId = regionId;
    const pnl = document.getElementById('regionalTelemetry');
    if (!pnl) return;
    pnl.style.display = 'block';

    const farmActive = savedFarm && savedFarm.region_id === regionId;
    const coords = farmActive && savedFarm.lat && savedFarm.lon
      ? [savedFarm.lat, savedFarm.lon]
      : (REGION_COORDS[regionId] || [20.5, 78.9]);

    const rName = document.getElementById('telemetryRegionName');
    if (rName) rName.innerText = regionName || regionId;

    const skeleton = `
      <div class="skeleton skeleton--line"></div>
      <div class="skeleton skeleton--line skeleton--short"></div>
    `;
    const wBody = document.getElementById('telemetryWeatherBody');
    const sBody = document.getElementById('telemetrySoilBody');
    const mBody = document.getElementById('telemetryMarketBody');
    const satBody = document.getElementById('telemetrySatelliteBody');

    if (wBody) wBody.innerHTML = skeleton;
    if (sBody) sBody.innerHTML = skeleton;
    if (mBody) mBody.innerHTML = skeleton;
    if (satBody) satBody.innerHTML = skeleton;

    // Fetch weather info asynchronously
    api(`/api/weather?region_id=${regionId}&season=kharif`)
      .then(w => {
        if (activeTelemetryRegionId !== regionId) return;
        if (wBody) wBody.innerHTML = `
          <div style="font-size: 1.15rem; font-weight: 600; color: var(--brand-deep);">${w.avg_temp_c}°C</div>
          <div style="font-size: 0.8rem; color: var(--ink-soft);">Rainfall: ${w.rainfall_mm}mm</div>
          ${(() => {
            const lvl = String(w.imd_alert || 'Unavailable');
            const known = ['Green', 'Yellow', 'Orange', 'Red'].includes(lvl);
            const bg = lvl === 'Green' ? '#d1fae5' : known ? '#fee2e2' : 'var(--bg-soft)';
            const fg = lvl === 'Green' ? '#065f46' : known ? '#991b1b' : 'var(--ink-soft)';
            return `<div style="font-size: 0.78rem; margin-top: 4px; padding: 2px 6px; border-radius: 4px; display: inline-block; background: ${bg}; color: ${fg}; font-weight: 600;">IMD: ${escHtml(known ? lvl : 'no live alert feed')}</div>`;
          })()}
        `;

        // Auto-populate form default weather values
        const simulateForm = document.querySelector('[data-form="simulate"]');
        if (simulateForm && !simulateForm.weather_override_on.checked) {
          if (w.rainfall_mm != null) simulateForm.rainfall_mm.value = Math.round(w.rainfall_mm);
          if (w.avg_temp_c != null) simulateForm.avg_temp_c.value = w.avg_temp_c.toFixed(1);
        }

        const pestForm = document.querySelector('[data-form="pest"]');
        if (pestForm) {
          if (w.avg_temp_c != null) pestForm.avg_temp_c.value = w.avg_temp_c.toFixed(1);
          if (w.rainfall_mm != null) pestForm.rainfall_mm.value = Math.round(w.rainfall_mm);
        }

        const irrForm = document.querySelector('[data-form="irrigation"]');
        if (irrForm) {
          if (w.rainfall_mm != null) irrForm.rainfall_mm.value = Math.round(w.rainfall_mm);
        }

        // Draw the pest risk overlay layer on the map
        drawPestRiskOverlay(coords, w);
      })
      .catch(err => {
        telemetryUnavailable(wBody, 'Weather unavailable right now.');
      });

    // Fetch soil info asynchronously
    api(`/api/soil?region_id=${regionId}`)
      .then(s => {
        if (activeTelemetryRegionId !== regionId) return;
        if (sBody) sBody.innerHTML = `
          <div style="font-size: 1.15rem; font-weight: 600; color: var(--brand-deep);">pH ${s.ph}</div>
          <div style="font-size: 0.8rem; color: var(--ink-soft);">N:${Math.round(s.n_kg_per_acre)} P:${Math.round(s.p_kg_per_acre)} K:${Math.round(s.k_kg_per_acre)}</div>
          <div style="font-size: 0.78rem; color: var(--ink-soft);">Carbon: ${s.organic_carbon_percent}%</div>
        `;

        // Auto-fill NPK inputs in fertilizer form if no custom active farm soil is present
        if (!hasMeasuredSoil(savedFarm)) {
          const fertForm = document.querySelector('[data-form="fertilizer"]');
          if (fertForm) {
            if (s.n_kg_per_acre != null) fertForm.n.value = Math.round(s.n_kg_per_acre);
            if (s.p_kg_per_acre != null) fertForm.p.value = Math.round(s.p_kg_per_acre);
            if (s.k_kg_per_acre != null) fertForm.k.value = Math.round(s.k_kg_per_acre);
          }
        }
      })
      .catch(err => {
        telemetryUnavailable(sBody, 'Soil data unavailable right now.');
      });

    // Fetch market price data asynchronously
    api(`/api/market?region_id=${regionId}&crop_id=rice`)
      .then(m => {
        if (activeTelemetryRegionId !== regionId) return;
        if (mBody) mBody.innerHTML = `
          <div style="font-size: 1.15rem; font-weight: 600; color: var(--brand-deep);">${INR2(m.current_mandi_price_inr_per_kg)}/kg <span style="font-size:.7rem;font-weight:500;color:var(--ink-soft);">rice</span></div>
          <div style="font-size: 0.8rem; color: var(--ink-soft);">${m.price_source === 'crop_reference' ? 'No local mandi history — national reference price' : 'Volatility: ' + FIX(m.volatility_std, 2)}</div>
          ${m.forecast ? `<div style="font-size: 0.78rem; color: var(--ink-soft); font-weight: 600;">Trend: ${m.forecast.trend_direction}</div>` : ''}
        `;
      })
      .catch(err => {
        telemetryUnavailable(mBody, 'Mandi prices unavailable right now.');
      });

    // Fetch satellite vegetation telemetry from the backend API
    api(`/api/satellite?lat=${coords[0]}&lon=${coords[1]}`)
      .then(sat => {
        if (activeTelemetryRegionId !== regionId) return;
        if (satBody && !sat.available) {
          satBody.innerHTML = `<div style="font-size: 0.78rem; color: var(--ink-soft);">${sat.message || 'Live satellite imagery is unavailable.'}</div>`;
        } else if (satBody) {
          satBody.innerHTML = `
            <div style="font-size: 1.15rem; font-weight: 600; color: var(--brand-deep);">NDVI ${sat.ndvi.toFixed(2)}</div>
            <div style="font-size: 0.8rem; color: var(--ink-soft);">${sat.source}</div>
            <div style="font-size: 0.78rem; color: var(--sky); font-weight: 600;">Canopy: ${sat.canopy}</div>
          `;
        }
      })
      .catch(err => {
        telemetryUnavailable(satBody, 'Satellite telemetry unavailable right now.');
      });

    // FIX-5 & FIX-6: Leaflet GIS mapping
    // Use the farm's actual centroid if this is the farm's region; fall back to
    // the REGION_COORDS table (now covering all 30 regions). Default is India centre.

    const mapDiv = document.getElementById('telemetryMap');
    if (mapDiv) {
      mapDiv.style.display = 'block';
      const mapReady = (window.L && window.L.map) ? Promise.resolve() : whenNearViewport(mapDiv).then(loadLeaflet);
      mapReady.then(() => {
        if (activeTelemetryRegionId !== regionId) return;
        if (!telemetryMapObj) {
          telemetryMapObj = L.map('telemetryMap', { zoomControl: false }).setView(coords, farmActive ? 15 : 12);
          L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 19,
            attribution: 'Imagery © Esri'
          }).addTo(telemetryMapObj);
          // Keyless labels from the imagery's own provider (CARTO's label
          // tiles now serve an "API KEY REQUIRED" watermark).
          L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 19, attribution: 'Labels © Esri'
          }).addTo(telemetryMapObj);
        } else {
          telemetryMapObj.setView(coords, farmActive ? 15 : 12);
        }

        // Remove existing markers/polygons
        telemetryMapObj.eachLayer(layer => {
          if (layer instanceof L.Polygon || layer instanceof L.Marker || layer instanceof L.GeoJSON) {
            telemetryMapObj.removeLayer(layer);
          }
        });

        const BRAND_GRN = '#2f6b3a';

        if (farmActive && savedFarm.geojson) {
          // FIX-6: Draw the actual drawn polygon (not a fake ±0.003° placeholder square).
          try {
            const gj = L.geoJSON(savedFarm.geojson, {
              style: { color: BRAND_GRN, weight: 2.5, fillColor: BRAND_GRN, fillOpacity: 0.25 }
            }).addTo(telemetryMapObj);
            telemetryMapObj.fitBounds(gj.getBounds(), { padding: [12, 12] });
            // Centroid marker
            L.circleMarker([savedFarm.lat, savedFarm.lon], {
              radius: 6, fillColor: BRAND_GRN, color: '#fff', weight: 2, fillOpacity: 1
            }).addTo(telemetryMapObj)
              .bindPopup(
                `<b>Your farm</b><br>` +
                `${(savedFarm.acres || 0).toFixed(2)} acres<br>` +
                `${savedFarm.lat.toFixed(5)}°N, ${savedFarm.lon.toFixed(5)}°E` +
                (savedFarm.district ? `<br>${savedFarm.district}, ${savedFarm.state}` : '')
              ).openPopup();
          } catch (mapErr) {
            console.warn('[dashboard] farm polygon render failed:', mapErr);
            // Fallback: just show a marker
            L.marker(coords).addTo(telemetryMapObj)
              .bindPopup(`<b>${regionName || regionId}</b><br>GPS Active.`).openPopup();
          }
        } else {
          // No farm drawn: mark the region centre and say so. This used to
          // draw a square "plot" around it and claim "GPS Active", which
          // showed a farmer a field that was never theirs.
          L.marker(coords).addTo(telemetryMapObj)
            .bindPopup(`<b>${escHtml(regionName || regionId)}</b><br>Region centre. <a href="farm-boundary.html">Draw your farm</a> to see your own plot here.`).openPopup();
        }

        telemetryMapObj.invalidateSize();
        if (lastPestOverlay && lastPestOverlay.regionId === regionId) {
          drawPestRiskOverlay(lastPestOverlay.coords, lastPestOverlay.w);
        }
      }).catch(() => {
        // Offline with nothing cached: hide the empty frame rather than
        // leave a grey box. The cards above still carry the numbers.
        if (!telemetryMapObj) mapDiv.style.display = 'none';
      });
    }
  }

  // Bind change listeners to keep region inputs synchronized
  document.addEventListener('change', e => {
    if (e.target && e.target.matches('select[data-regions]')) {
      const val = e.target.value;
      const name = e.target.options[e.target.selectedIndex]?.text;
      $$('select[data-regions]').forEach(sel => {
        if (sel.value !== val) sel.value = val;
      });
      updateRegionalTelemetry(val, name);
    }
  });

  /* ==========================================================
     MY FARM — plain-language overview shown above Farm Score.
     Reuses /api/crop, /api/farm-score, /api/weather,
     /api/msp-vs-market and /api/pest-alerts — the same calls the
     detailed tools below already make — so nothing here is a new
     number, just the six a farmer needs before anything else.
     ========================================================== */
  (function () {
    const out = $('[data-out="home"]');
    if (!out) return;
    const esc = escHtml;

    function committedCropId() {
      const fs = (typeof window.FarmState !== 'undefined' && window.FarmState.getActiveCrop) ? window.FarmState.getActiveCrop() : null;
      return (fs && fs.crop_id) || '';
    }

    function riskInfo(resilience) {
      const v = Number(resilience) || 0;
      if (v >= 70) return { text: 'Low', cls: 'kpi--good' };
      if (v >= 40) return { text: 'Medium', cls: 'kpi--warn' };
      return { text: 'High', cls: 'kpi--bad' };
    }

    // The setup form's selects are created after the page's one-time
    // /api/regions + /api/crops population has already run (or, on first
    // load, right before it resolves) -- either way they can't rely on
    // that single sweep. Both endpoints are memoGet-cached, so calling them
    // again here is nearly free and always leaves these selects filled,
    // however many times "Edit your farm details" re-creates them.
    function populateSetupSelects(scope) {
      const regionSel = $('select[data-regions]', scope);
      const cropSel = $('select[data-crops]', scope);
      Promise.all([
        api('/api/regions').catch(() => []),
        api('/api/crops').catch(() => [])
      ]).then(([regions, crops]) => {
        if (regionSel && !regionSel.options.length) {
          regionSel.innerHTML = (regions || []).map(r => {
            const id = r.id || r.region_id, name = r.name || r.region_name || id;
            return `<option value="${id}">${name}</option>`;
          }).join('');
        }
        if (cropSel && cropSel.options.length <= 1) {
          cropSel.innerHTML = '<option value="">Help me choose</option>' + (crops || []).map(c => {
            const id = c.crop_id || c;
            return `<option value="${id}">${cropLabel(id)}</option>`;
          }).join('');
        }
      });
    }

    function renderSetup() {
      out.innerHTML = `
        <div class="alert alert--gold">
          <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
          <div class="alert__body"><strong>Tell us about your land</strong><p>Three quick fields — this fills in every tool on the dashboard, not just this page.</p></div>
        </div>
        <form data-form="home-setup" style="margin-top:16px;">
          <div class="form-row">
            <div class="field"><label for="hsRegion">Region</label><select id="hsRegion" name="region_id" data-regions required data-district-picker></select></div>
            <div class="field"><label for="hsCrop">Crop</label><select id="hsCrop" name="crop_id" data-crops><option value="">Help me choose</option></select></div>
            <div class="field"><label for="hsArea">Area (acres)</label><input id="hsArea" name="area_acres" type="number" step="any" min="0.1" max="10000" value="4" required></div>
          </div>
          <button class="btn btn-primary" type="submit">See my farm</button>
        </form>`;
      populateSetupSelects(out);
      // Phase 4.3: the same district picker as the farm bar and the planner.
      if (window.MMSetup) window.MMSetup.scan(out);
      $('[data-form="home-setup"]', out)?.addEventListener('submit', e => {
        e.preventDefault();
        const f = formToObj(e.target);
        const area_acres = parseFloat(f.area_acres);
        // Region list failed to load (backend down) -- say so instead of
        // silently re-rendering this same empty form.
        if (!f.region_id) { window.MM?.toast?.('Regions could not be loaded. Check your connection and try again.', 4000); return; }
        // profile.set() and setActiveCrop() each dispatch their own change
        // event (mm:profile-changed / mm:plot-changed); the debounced
        // listener below re-renders once both have landed rather than
        // fetching everything twice in a row.
        window.MM.profile.set({ region_id: f.region_id, area_acres });
        if (f.crop_id) {
          const season = window.MM.profile.get().season;
          window.FarmState.setActiveCrop(f.crop_id, cropLabel(f.crop_id), { region_id: f.region_id, season, acres: area_acres });
        }
      });
    }

    // Region display names come from the (cached) /api/regions list; fall
    // back to FarmState's offline table, then the raw id.
    async function regionName(regionId) {
      try {
        const regions = await api('/api/regions');
        const r = (regions || []).find(x => (x.id || x.region_id) === regionId);
        if (r) return r.name || r.region_name || regionId;
      } catch (_) { /* fall through */ }
      const rec = window.FarmState?.getRegionRecord?.(regionId);
      return rec ? rec.displayName : regionId;
    }

    // Profile/plot events, the tab button and the initial call can all start
    // a render; only the most recent one may write to the panel, or a slow
    // earlier fetch lands last and shows the previous crop's numbers.
    let renderSeq = 0;

    // Where to ask for a forecast: the drawn plot's own centroid when there is
    // one, else the centre of the profile's region.
    function forecastPoint(region_id) {
      const farm = window.FarmState && window.FarmState.load && window.FarmState.load();
      if (farm && isFinite(farm.lat) && isFinite(farm.lon)) return { lat: +farm.lat, lon: +farm.lon, own: true };
      const c = window.FarmState && (window.FarmState.REGION_CENTROIDS || []).find(r => r.region_id === region_id);
      return c ? { lat: +c.lat, lon: +c.lon, own: false } : null;
    }

    // "This week on your farm": live 7-day forecast turned into spray /
    // irrigation calls (rules live in engine/forecast.py). Loaded after the
    // main render so a slow or failed forecast never holds up the tab.
    async function renderForecast(box, region_id, seq) {
      if (!box) return;
      const pt = forecastPoint(region_id);
      if (!pt) { box.remove(); return; }
      box.innerHTML = '<div class="forecast__head"><h3>This week on your farm</h3></div><p class="forecast__note">Loading the live forecast…</p>';
      let r;
      try {
        r = await api(`/api/forecast?lat=${pt.lat.toFixed(3)}&lon=${pt.lon.toFixed(3)}`);
      } catch (_) {
        if (seq !== renderSeq) return;
        box.innerHTML = `<div class="forecast__head"><h3>This week on your farm</h3></div>
          <p class="forecast__note">Live forecast unavailable right now. Check the IMD forecast before spraying.</p>`;
        return;
      }
      if (seq !== renderSeq || !r || !Array.isArray(r.days) || !r.days.length) return;

      const fmtDay = (iso, i) => i === 0 ? 'Today' : i === 1 ? 'Tomorrow'
        : new Date(iso + 'T00:00:00').toLocaleDateString(
          (window.AgriSimI18n && window.AgriSimI18n.getLanguage && window.AgriSimI18n.getLanguage()) || undefined,
          { weekday: 'short' });
      const nextSprayIdx = r.days.findIndex(d => d.spray === 'good');
      const today = r.days[0];
      const summary = today.spray === 'good'
        ? `<b>Good day to spray</b> — ${esc(today.spray_reason)}.`
        : `<b>Don't spray today</b> — ${esc(today.spray_reason)}. ${nextSprayIdx > 0 ? `Next good day: <b>${esc(fmtDay(r.days[nextSprayIdx].date, nextSprayIdx))}</b>.` : 'No good spraying day this week.'}`;
      const water = today.irrigate === 'skip'
        ? `<b>Hold irrigation</b> — ${esc(today.irrigate_reason)}.`
        : `<b>Irrigation:</b> ${esc(today.irrigate_reason)}.`;
      const heatDays = r.days.filter(d => d.heat_stress).length;

      box.innerHTML = `
        <div class="forecast__head">
          <h3>This week on your farm</h3>
          <span class="forecast__src">${pt.own ? 'Your plot' : 'Region centre'} · Open-Meteo</span>
        </div>
        <div class="forecast__days">
          ${r.days.map((d, i) => `
            <div class="forecast__day" title="${esc(d.spray_reason)}">
              <div class="forecast__dow">${esc(fmtDay(d.date, i))}</div>
              <div class="forecast__rain">${d.rain_mm == null ? '—' : (d.rain_mm < 0.05 ? '0' : FIX(d.rain_mm, d.rain_mm < 10 ? 1 : 0)) + ' mm'}</div>
              <div class="forecast__temp">${d.tmax_c == null ? '—' : Math.round(d.tmax_c) + '°'}${d.heat_stress ? ' <span class="forecast__hot" title="Heat stress">!</span>' : ''}</div>
              <span class="chip ${d.spray === 'good' ? 'chip--green' : 'chip--red'}">${d.spray === 'good' ? 'Spray OK' : 'No spray'}</span>
            </div>`).join('')}
        </div>
        <p class="forecast__note">${summary} ${water}${heatDays ? ` <b>Heat stress</b> expected on ${heatDays} ${heatDays === 1 ? 'day' : 'days'} (40°C+): water early, avoid midday field work.` : ''}</p>`;
    }

    async function renderHome() {
      const seq = ++renderSeq;
      const profile = (window.MM && window.MM.profile) ? window.MM.profile.get() : null;
      if (!profile || !profile.region_id) { renderSetup(); return; }

      const region_id = profile.region_id, season = profile.season;
      const area_acres = parseFloat(profile.area_acres) || 4;
      // No budget chosen yet: the typical input cost for this region and
      // season, not a flat ₹15,000 that underfunds rice and cotton (N-7).
      let budget_per_acre = parseFloat(profile.budget_per_acre) || 0;
      if (!(budget_per_acre > 0)) {
        budget_per_acre = await window.MM.defaultBudget(region_id, season).catch(() => 15000);
        if (seq !== renderSeq) return;
      }
      const committed = committedCropId();

      showLoading(out, 'Reading your farm…');
      try {
        const qs = new URLSearchParams({ budget_per_acre, area_acres });
        const [recs] = await Promise.all([
          api(`/api/crop-comparison/${encodeURIComponent(region_id)}/${encodeURIComponent(season)}?${qs}`),
          cropNamesReady,
        ]);
        if (seq !== renderSeq) return;
        if (!Array.isArray(recs) || !recs.length) {
          out.innerHTML = '<div class="alert"><div class="alert__body"><strong>No recommendations available for this region and budget yet.</strong></div></div>';
          return;
        }

        // A committed crop with no score (e.g. out of season here) still gets
        // named correctly -- its profit tile says so honestly instead of
        // borrowing another crop's numbers.
        // Don't offer a loss-making crop as a "top match" while profitable
        // ones exist.
        const profitable = recs.filter(r => r.expected_profit > 0);
        const top3 = (profitable.length ? profitable : recs).slice(0, 3);
        const pick = committed ? (recs.find(r => r.crop_id === committed) || null) : top3[0];
        const cropId = committed || (pick ? pick.crop_id : '');

        const [score, weather] = await Promise.all([
          api('/api/farm-score', { method: 'POST', body: JSON.stringify({ region_id, season, area_acres, budget_per_acre, ...(cropId ? { crop_id: cropId } : {}) }) }).catch(() => null),
          api(`/api/weather/${region_id}?season=${season}`).catch(() => null),
        ]);

        const [msp, pest, placeName] = await Promise.all([
          cropId ? api(`/api/msp-vs-market/${region_id}/${cropId}`).catch(() => null) : Promise.resolve(null),
          (cropId && weather && weather.avg_temp_c != null) ? api(`/api/pest-alerts/${cropId}?avg_temp_c=${weather.avg_temp_c}&rainfall_mm=${weather.rainfall_mm}`).catch(() => null) : Promise.resolve(null),
          regionName(region_id),
        ]);
        if (seq !== renderSeq) return;
        const mandi = (!msp && cropId)
          ? await api(`/api/price-analytics/${region_id}/${cropId}`).catch(() => null)
          : null;
        if (seq !== renderSeq) return;

        const risk = score && score.pillars ? riskInfo(score.pillars.risk_resilience) : null;
        const alerts = (pest && pest.alerts) || [];
        const topAlert = alerts.find(a => ((a.risk_level || a.severity || '') + '').toLowerCase().includes('high')) || alerts[0] || null;
        // Same three-way severity read the Pest Alerts tool itself uses (line
        // ~2232) -- a single low-severity alert shouldn't paint this tile as
        // urgent as an actual high-risk one.
        const topSeverity = topAlert ? ((topAlert.risk_level || topAlert.severity || '') + '').toLowerCase() : '';
        const alertCls = !topAlert ? 'kpi--good'
          : topSeverity.includes('high') ? 'kpi--bad'
          : (topSeverity.includes('moderate') || topSeverity.includes('medium')) ? 'kpi--warn'
          : 'kpi--good';
        const rainCaution = !!(weather && ['Yellow', 'Orange', 'Red'].includes(weather.imd_alert));

        const bestScore = Math.max(...top3.map(r => r.smart_score || 0), 1);
        const committedInTop3 = committed && top3.some(r => r.crop_id === committed);

        const alertRows = alerts.slice(0, 2).map(a => {
          const sev = ((a.risk_level || a.severity || '') + '').toLowerCase();
          const chipCls = sev.includes('high') ? 'chip--red' : (sev.includes('moderate') || sev.includes('medium')) ? 'chip--gold' : 'chip--green';
          return `<div class="pest-row">
            <div class="pest-row__head"><b>${esc(a.pest_disease)}</b><span class="chip ${chipCls}">${esc(a.risk_level || a.severity || '—')}</span></div>
            ${a.trigger ? `<div class="pest-row__note"><span>Trigger:</span> ${esc(a.trigger)}</div>` : ''}
          </div>`;
        }).join('');

        const priceTile = msp
          ? `<div class="kpi ${msp.mandi_above_msp ? 'kpi--good' : 'kpi--warn'}">
              <div class="kpi__lbl">Mandi price</div>
              <div class="kpi__val">${TT(msp.current_mandi_price, INR2(msp.current_mandi_price))}<span style="font-size:.5em">/kg</span></div>
              <div class="kpi__sub">${(msp.mandi_above_msp ? '+' : '') + FIX(msp.mandi_msp_gap_pct, 1)}% vs MSP (${INR2(msp.msp_inr_per_kg)}/kg)</div>
            </div>`
          : (mandi && mandi.current_price != null)
            ? `<div class="kpi">
              <div class="kpi__lbl">Mandi price</div>
              <div class="kpi__val">${TT(mandi.current_price, INR2(mandi.current_price))}<span style="font-size:.5em">/kg</span></div>
              <div class="kpi__sub"><span>No MSP for this crop</span> · <span>trend</span> <span data-no-translate>${esc(mandi.trend_direction || '—')}</span></div>
            </div>`
            : `<div class="kpi">
              <div class="kpi__lbl">Mandi price</div>
              <div class="kpi__val kpi__val--note">${cropId ? 'No local record' : 'Pick a crop'}</div>
              <div class="kpi__sub">${cropId ? '<a href="#" data-goto="arbitrage" style="color:var(--brand-deep);font-weight:600;">Check other mandis →</a>' : '<span>to see its price here</span>'}</div>
            </div>`;

        const pestStrip = alerts.length
          ? `<div class="farm-pests ${alertCls}">
              <div class="farm-pests__head">
                <span class="kpi__lbl">Pest &amp; disease watch</span>
                <a href="#" data-goto="pest" class="farm-pests__more">${alerts.length > 2 ? `${alerts.length - 2} <span>more</span> · ` : ''}<span>See full details →</span></a>
              </div>
              <div class="farm-pests__rows">${alertRows}</div>
            </div>`
          : `<div class="farm-pests kpi--good">
              <div class="farm-pests__head"><span class="kpi__lbl">Pest &amp; disease watch</span></div>
              <p class="farm-pests__clear">No alerts for this crop in this weather — all clear right now.</p>
            </div>`;

        out.innerHTML = `
          <div class="forecast" data-forecast></div>

          <div class="feature" style="margin-bottom:20px;">
            <div class="feature__head">
              <div class="feature__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 C9 8 7 12 7 15 a5 5 0 0 0 10 0 c0-3-2-7-5-13z"/></svg></div>
              <div>
                <h3>Choose your crop</h3>
                <p>${committed ? `You're set on <span data-no-translate>${cropLabel(committed)}</span>. Here's how it compares with today's other top matches.` : 'Ranked for your land, this season, and your budget — pick one to get started.'}</p>
              </div>
            </div>
            <div class="crop-options">
              ${top3.map((r, i) => {
          const isSelected = r.crop_id === committed;
          return `<button type="button" class="crop-option" data-crop-pick="${r.crop_id}" aria-pressed="${isSelected}">
                  <span class="crop-option__rank">${i + 1}</span>
                  <span class="crop-option__id">
                    <span class="crop-option__name">${cropLabel(r.crop_id)}</span>
                    <span class="crop-option__bar"><i style="--v:${Math.max(0, Math.min(1, (r.smart_score || 0) / bestScore))}"></i></span>
                  </span>
                  <span class="crop-option__stats"><b>${INR(r.expected_profit)}</b><small>ROI ${PCT(r.roi_percent)}</small></span>
                  ${isSelected
              ? `<span class="crop-option__check" title="Selected"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>`
              : `<span class="crop-option__go">Choose →</span>`}
                </button>`;
        }).join('')}
            </div>
            ${(committed && !committedInTop3) ? `<div class="kpi__sub" style="margin-top:12px;">Currently growing <b data-no-translate>${cropLabel(committed)}</b> · not in today's top matches</div>` : ''}
          </div>

          <div class="kpi-grid kpi-grid--farm">
            <div class="kpi ${!pick ? '' : pick.expected_profit < 0 ? 'kpi--bad' : 'kpi--good'}">
              <div class="kpi__lbl">${pick && pick.expected_profit < 0 ? 'Expected loss' : 'Profit'}</div>
              <div class="kpi__val">${pick ? TT(pick.expected_profit, INR(pick.expected_profit)) : '—'}</div>
              <div class="kpi__sub">${pick ? 'ROI ' + PCT(pick.roi_percent) + ' · ' + Math.round(pick.predicted_yield_kg_per_acre) + ' kg/ac' : '<span>Not available for this crop yet</span> · <a href="#" data-goto="simulate" style="color:var(--brand-deep);font-weight:600;">Run a full simulation →</a>'}</div>
            </div>
            <div class="kpi ${risk ? risk.cls : ''}">
              <div class="kpi__lbl">Money risk</div>
              <div class="kpi__val">${risk ? risk.text : '—'}</div>
              <div class="kpi__sub">${risk ? '<span>Weather and price swings</span> · ' + FIX(score.pillars.risk_resilience, 0) + '/100 <span>steady</span>' : 'Not available right now'}</div>
            </div>
            ${priceTile}
            <div class="kpi ${weather && rainCaution ? 'kpi--warn' : ''}">
              <div class="kpi__lbl">Season rain (avg)</div>
              <div class="kpi__val">${weather ? Math.round(weather.rainfall_mm) + ' mm' : '—'}</div>
              <div class="kpi__sub">${weather ? FIX(weather.avg_temp_c, 0) + '°C avg · ' : ''}<a href="#" data-goto="irrigation" style="color:var(--brand-deep);font-weight:600;">Watering plan →</a></div>
            </div>
          </div>
          ${pestStrip}

          <nav class="farm-next" aria-label="Next steps for this crop">
            <span class="kpi__lbl">Next for this crop</span>
            <a href="#" data-goto="calendar">Crop calendar</a>
            <a href="#" data-goto="fertilizer">Fertilizer mix</a>
            <a href="#" data-goto="sell">Best time to sell</a>
            <a href="#" data-goto="loan">Loan check</a>
            <a href="#" data-goto="expense">Season ledger</a>
          </nav>
          <div style="margin-top:14px;font-size:var(--fs-2xs);color:var(--ink-faint);">
            <span data-no-translate>${esc(placeName)} · <span style="text-transform:capitalize;">${esc(season)}</span> · ${area_acres} ac · ${INR(budget_per_acre)}/ac</span> —
            <a href="#" data-edit-profile style="color:var(--ink-soft);text-decoration:underline;">Change farm details</a>
          </div>`;

        $$('[data-crop-pick]', out).forEach(btn => btn.addEventListener('click', () => {
          if (btn.getAttribute('aria-pressed') === 'true') return;
          window.FarmState.setActiveCrop(btn.dataset.cropPick, cropLabel(btn.dataset.cropPick), { region_id, season, acres: area_acres });
        }));
        $$('[data-goto]', out).forEach(a => a.addEventListener('click', e => {
          e.preventDefault();
          document.querySelector(`.sidebar__btn[data-tool="${a.dataset.goto}"]`)?.click();
        }));
        $('[data-edit-profile]', out)?.addEventListener('click', e => { e.preventDefault(); window.MM?.profile?.openEditor?.(); });
        renderForecast($('[data-forecast]', out), region_id, seq);
      } catch (err) { if (seq === renderSeq) showError(out, err); }
    }

    document.querySelector('.sidebar__btn[data-tool="home"]')?.addEventListener('click', renderHome);

    // profile.set() and FarmState mutations both fire synchronously and
    // often in pairs (setup form: region+crop; plant CTA: crop alone) --
    // coalesce same-tick events into one re-render instead of fetching twice.
    let rerenderScheduled = false;
    const rerenderIfActive = () => {
      const btn = document.querySelector('.sidebar__btn[data-tool="home"]');
      if (!btn || !btn.classList.contains('active') || rerenderScheduled) return;
      rerenderScheduled = true;
      Promise.resolve().then(() => { rerenderScheduled = false; renderHome(); });
    };
    document.addEventListener('mm:profile-changed', rerenderIfActive);
    document.addEventListener('mm:plot-changed', rerenderIfActive);

    renderHome();
  })();

  /* ==========================================================
     TOOL 0: Farm Score — blends recommend + risk + NDVI + pest
     ========================================================== */
  const scoreForm = $('[data-form="score"]');
  if (scoreForm) scoreForm.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="score"]');
    showLoading(out, 'Blending farm signals…');
    try {
      const f = formToObj(e.target);
      const body = {
        region_id: f.region_id, season: f.season,
        area_acres: parseFloat(f.area_acres),
        budget_per_acre: parseFloat(f.budget_per_acre),
      };
      if (f.crop_id) body.crop_id = f.crop_id;
      if (f.lat) body.lat = parseFloat(f.lat);
      if (f.lon) body.lon = parseFloat(f.lon);

      const r = await api('/api/farm-score', { method: 'POST', body: JSON.stringify(body) });

      const gradeClass = r.farm_score >= 70 ? 'kpi--good' : 'kpi--warn';
      const PILLAR_LABELS = {
        profitability: 'Profitability', risk_resilience: 'Risk resilience', market_fit: 'Market fit',
        field_health: 'Field health (NDVI)', pest_pressure: 'Pest pressure (low = risk)',
      };
      const pillarBars = Object.entries(r.pillars).map(([key, val]) => `
        <div style="margin-bottom:.6rem;">
          <div style="display:flex;justify-content:space-between;font-size:.82rem;color:var(--ink-soft);margin-bottom:.25rem;">
            ${text(PILLAR_LABELS[key] || titleCase(key))}<span>${FIX(val, 0)}</span>
          </div>
          <div style="height:8px;border-radius:4px;background:var(--bg-soft,rgba(29,26,21,.08));overflow:hidden;">
            <div style="height:100%;width:${Math.max(0, Math.min(100, val))}%;background:var(--brand-deep);border-radius:4px;"></div>
          </div>
        </div>`).join('');

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi ${gradeClass}"><div class="kpi__lbl">Farm Score</div>
            <div class="kpi__val" style="font-size:2rem;">${NUM(escHtml(r.grade))}</div>
            <div class="kpi__sub">${NUM(`${FIX(r.farm_score, 0)} / 100`)}</div></div>
          <div class="kpi kpi--info"><div class="kpi__lbl">Best-fit crop</div>
            <div class="kpi__val" style="font-size:1.1rem;">${cropText(r.recommended_crop)}</div></div>
          <div class="kpi"><div class="kpi__lbl">Source</div>
            <div class="kpi__val" style="font-size:.95rem;">${text(({ ml_model: 'ML model', yield_model: 'Yield model', district_record: 'District record' })[r.prediction_source] || 'Heuristic')}</div></div>
        </div>
        <div style="margin-top:1rem;">${pillarBars}</div>
        ${r.top_alternatives && r.top_alternatives.length ? `
        <div style="margin-top:.8rem;font-size:.85rem;color:var(--ink-soft);">
          ${text('Also worth comparing:')} ${r.top_alternatives.map(cropText).join(', ')}
        </div>` : ''}
        <div class="alert alert--gold" style="margin-top:1rem;"><div class="alert__body">${text(r.disclaimer || '')}</div></div>`;
    } catch (err) { showError(out, err); }
  });

  /* ---------- Phase 2 recommendation evidence ----------
     Rows carry an 80% yield range and the profit at its two ends, where the
     district has a record (yield_basis says which record), plus the share of
     this season's sown area the crop already has here. A row without them is
     an estimate for a crop the district has no record of; say so. */
  const REC_SOURCE = {
    district_record: text('District yield record'),
    yield_model: text('Yield model on district record'),
    ml_model: text('Older yield model'),
    heuristic: text('Estimate: no yield record here'),
  };
  const recYieldRange = r => {
    const y = r.yield_range_kg_per_acre;
    return Array.isArray(y) && y.length === 2 ? `${Math.round(y[0]).toLocaleString('en-IN')}–${Math.round(y[1]).toLocaleString('en-IN')} kg/ac` : '';
  };
  const recProfitRange = r => {
    const p = r.profit_range;
    return Array.isArray(p) && p.length === 2 ? `${INR(p[0])} – ${INR(p[1])}` : '';
  };
  const recAdoption = r => {
    if (r.adoption_share == null) return '';
    const pct = r.adoption_share * 100;
    if (pct <= 0) return r.grown_in_state === false ? text('Not grown anywhere in this state on record') : text('Not grown in this district on record');
    return `${text('Grown on')} ${NUM(pct < 1 ? '<1%' : `${FIX(pct, pct < 10 ? 1 : 0)}%`)} ${text("of this season's area here")}`;
  };
  function recBasisLine(r, wide) {
    const b = r.yield_basis || {};
    const parts = [REC_SOURCE[r.prediction_source] || REC_SOURCE.heuristic];
    if (b.years_on_record) parts.push(`${NUM(b.years_on_record)} ${text('seasons on record')}${b.last_year ? ` (${text('last recorded')} ${NUM(b.last_year)})` : ''}`);
    const adopt = recAdoption(r);
    if (adopt) parts.push(adopt);
    const warn = r.grown_in_state === false || (r.adoption_share != null && r.adoption_share <= 0);
    return `<div class="mm-rec-basis${wide ? ' mm-rec-basis--wide' : ''}${warn ? ' mm-rec-basis--warn' : ''}">${parts.join(' · ')}</div>`;
  }
  // rf-honesty: which cost year a profit figure rests on (API `cost_basis`,
  // utils/cost_index.py). Shown under every profit figure in these tools.
  const costMonth = p => {
    const m = /^(\d{4})-(\d{2})/.exec(String(p || ''));
    return m ? `${MONTH_NAMES[+m[2]] || m[2]} ${m[1]}` : String(p || '');
  };
  function costBasisLine(b) {
    if (!b) return '';
    if (!b.survey_year) return `<p class="mm-basis mm-cost-basis">${text('Costs: as you entered them')}</p>`;
    return `<p class="mm-basis mm-cost-basis" title="${escHtml(b.index || '')}">${text('Costs:')} ${NUM(escHtml(b.survey_year))} ${text('cost-of-cultivation survey, indexed to')} ${NUM(escHtml(costMonth(b.indexed_to)))} ${text('prices (WPI)')}</p>`;
  }
  const REC_BADGE = {
    most_grown: () => `<span class="chip chip--green mm-badge">${text('Most grown here')}</span>`,
    most_profitable: () => `<span class="chip chip--gold mm-badge">${text('Most profitable')}</span>`,
  };
  const recBadges = r => (r.badges || []).map(b => (REC_BADGE[b] ? REC_BADGE[b]() : '')).join(' ');
  // The district record itself (full inputs), the same one the simulator's
  // benchmark reads; falls back to the budget-scaled range on older responses.
  const recDistrictRange = r => {
    const y = r.district_yield_range_kg_per_acre || r.yield_range_kg_per_acre;
    return Array.isArray(y) && y.length === 2 ? `${Math.round(y[0]).toLocaleString('en-IN')}–${Math.round(y[1]).toLocaleString('en-IN')} kg/ac` : '';
  };

  /* ==========================================================
     TOOL 1: Smart recommend — returns LIST directly
     ========================================================== */
  $('[data-form="recommend"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="recommend"]');
    showLoading(out, 'Running 3 ML models…');
    try {
      const f = formToObj(e.target);
      const body = {
        region_id: f.region_id, season: f.season,
        area_acres: parseFloat(f.area_acres),
        budget_per_acre: parseFloat(f.budget_per_acre)
      };
      let recommendationPlotId = window.FarmState?.getActiveId() || null;
      const recs = await api('/api/crop', { method: 'POST', body: JSON.stringify(body) });
      if (!Array.isArray(recs) || !recs.length) { out.innerHTML = '<div class="alert"><div class="alert__body"><strong>No recommendations returned.</strong></div></div>'; return; }
      const top = recs[0];
      const area = body.area_acres;

      // Every option loses money (ml/predict.py flags all_options_lose): say so
      // plainly, as the season planner does, instead of crowning the smallest
      // loss "Top pick" with a planting button and a sell link.
      if (top.all_options_lose) {
        const LOSS_REASONS = {
          budget_too_low: 'Your budget is below what these crops typically need, so each one is expected to lose money. Raise the budget or choose another season.',
          season_needs_irrigation: 'Every crop is expected to lose money here this season. Zaid crops need assured irrigation.',
          no_profitable_crop: 'Every crop is expected to lose money with these inputs. These are not recommendations.'
        };
        out.innerHTML = `
          <div class="alert alert--red" role="alert">${INFO_ICO}
            <div class="alert__body"><strong>${text(LOSS_REASONS[top.loss_reason] || LOSS_REASONS.no_profitable_crop)}</strong></div>
          </div>
          <div class="kpi-grid">
            <div class="kpi kpi--bad"><div class="kpi__lbl">${text('Smallest loss')}</div>
              <div class="kpi__val" style="font-size:1.3rem;">${cropLabel(top.crop_id)}</div>
              <div class="kpi__sub">${TT(top.expected_profit, INR(top.expected_profit))} · ${NUM(area)} ac</div></div>
          </div>
          ${top.reason ? `<p class="mm-basis">${escHtml(top.reason)}</p>` : ''}`;
        return;
      }

      // Committing to an alternative only used to update that row's own
      // button, while the "Ready to sell" CTA below kept pointing at
      // whichever crop the algorithm ranked #1 -- confusing if a farmer
      // deliberately picked a different one. Both re-render from whichever
      // rec was actually committed to, looked up by crop_id from `recs`.
      const sellCtaHtml = rec => `
        <div class="alert__body" style="color:var(--brand-deep);">
          <strong>🌾 Ready to sell?</strong> List ${cropLabel(rec.crop_id)} on the Marketplace once it's harvested — buyers can see it alongside real mandi price context.
        </div>
        <a class="btn btn-primary" style="flex-shrink:0;" href="marketplace.html?view=sell&crop_id=${encodeURIComponent(rec.crop_id)}&qty=${Math.max(1, Math.round(area * rec.predicted_yield_kg_per_acre / 100))}">Sell this produce →</a>`;

      // G-3 fix: the static wording used to have the crop name spliced
      // straight into the middle of both sentences, so the whole thing was
      // one text node per sentence that could never match a catalog entry
      // (there's no single string for "You're planting Jute." — one per
      // crop). Wrapping just the crop name in its own data-no-translate
      // span (the same mechanism i18n.js already uses for other dynamic
      // content) leaves the surrounding chrome as its own translatable text
      // node, and dropping the repeated crop name from the second sentence
      // avoids needing the same split twice.
      const plantingStatusHtml = cropId => `
        <div class="alert alert--green" style="margin-top:12px;">
          <div class="alert__body" style="color:var(--brand-deep);">
            <strong>✓ You're planting: <span data-no-translate>${cropLabel(cropId)}</span>.</strong>
            Fertilizer, irrigation, and the other tools on this dashboard will now default to this crop instead of asking you to pick a crop again.
          </div>
        </div>`;

      const alreadyCommitted = (typeof window.FarmState !== 'undefined' && window.FarmState.getActiveCrop)
        ? window.FarmState.getActiveCrop() : null;

      // rf-honesty: rank 1 is only a "Top pick" when no listed crop is expected
      // to earn twice as much (ml/predict.py annotate_picks). Otherwise the two
      // answers a farmer weighs are shown side by side, not one crowned.
      const isTopPick = top.top_pick !== false;
      const grownRec = recs.find(r => (r.badges || []).includes('most_grown'));
      const paysRec = recs.find(r => (r.badges || []).includes('most_profitable'));
      const pickKpis = isTopPick ? `
          <div class="kpi kpi--good"><div class="kpi__lbl">${text('Top pick')}</div>
            <div class="kpi__val" style="font-size:1.3rem;">${cropLabel(top.crop_id)}</div>
            <div class="kpi__sub">${text('Smart score')} ${NUM(FIX(top.smart_score, 1) + ' / 100')}</div></div>` : `
          ${grownRec ? `<div class="kpi kpi--info"><div class="kpi__lbl">${text('Most grown here')}</div>
            <div class="kpi__val" style="font-size:1.3rem;">${cropLabel(grownRec.crop_id)}</div>
            <div class="kpi__sub">${NUM(INR(grownRec.expected_profit))} · ROI ${NUM(PCT(grownRec.roi_percent))}</div></div>` : ''}
          ${paysRec ? `<div class="kpi kpi--good"><div class="kpi__lbl">${text('Most profitable')}</div>
            <div class="kpi__val" style="font-size:1.3rem;">${cropLabel(paysRec.crop_id)}</div>
            <div class="kpi__sub">${NUM(INR(paysRec.expected_profit))} · ROI ${NUM(PCT(paysRec.roi_percent))}</div></div>` : ''}`;
      const noPickNote = isTopPick ? '' : `
        <div class="alert alert--gold" style="margin-bottom:12px;">${INFO_ICO}
          <div class="alert__body"><strong>${text('No single top pick.')}</strong>
            ${text('A crop on this list is expected to earn at least twice as much as the first one. Weigh the higher profit against how few farms here grow it: fewer neighbours, seed dealers and buyers know it.')}</div>
        </div>`;

      out.innerHTML = `
        ${noPickNote}
        <div class="kpi-grid">
          ${pickKpis}
          <div class="kpi"><div class="kpi__lbl">${isTopPick ? text('Predicted yield') : `${text('Predicted yield')} · ${cropLabel(top.crop_id)}`}</div>
            <div class="kpi__val">${Math.round(top.predicted_yield_kg_per_acre)} <span style="font-size:.5em;color:var(--ink-faint)">kg/ac</span></div>
            <div class="kpi__sub">${text('On your budget')}</div>
            ${recDistrictRange(top) ? `<div class="kpi__sub">${text('District record, 8 seasons in 10 (full inputs):')} ${NUM(recDistrictRange(top))}</div>` : ''}</div>
          ${top.good_farm ? `
          <div class="kpi kpi--info"><div class="kpi__lbl">${text('Good farm')} (${NUM(area)} ac)</div>
            <div class="kpi__val">${TT(top.good_farm.expected_profit, INR(top.good_farm.expected_profit))}</div>
            <div class="kpi__sub">${NUM(Math.round(top.good_farm.yield_kg_per_acre))} kg/ac · ${text('well-managed field')}</div></div>` : ''}
        </div>
        ${window.MMEstimate ? window.MMEstimate.html(window.MMEstimate.fromRecommendation(top, {
          area,
          label: `${text('Profit')} · ${NUM(area)} ${text('acres')}${top.good_farm ? ` · ${text('Typical farm in this district')}` : ''}`,
          cardHref: 'dashboard.html?tool=ml', cardTool: 'ml',
        })) : `<div class="kpi kpi--good"><div class="kpi__lbl">Profit (${area} ac)</div>
            <div class="kpi__val">${TT(top.expected_profit, INR(top.expected_profit))}</div>
            ${recProfitRange(top) ? `<div class="kpi__sub">${text('8 seasons in 10:')} ${NUM(recProfitRange(top))}</div>` : ''}</div>`}
        ${recBasisLine(top, true)}
        ${costBasisLine(top.cost_basis)}

        <div id="mm-planting-status">${alreadyCommitted ? plantingStatusHtml(alreadyCommitted.crop_id) : ''}</div>

        ${top.budget_adequate === false ? `
        <div class="alert alert--gold" style="margin-top:12px;">
          <div class="alert__body">
            <strong>⚠ Budget below what ${cropLabel(top.crop_id)} typically needs.</strong>
            ${top.reason || 'Yield and ROI above are already scaled down to what this budget can realistically achieve — not the full-funding potential.'}
            ${top.potential_yield_kg_per_acre ? ` With adequate funding, yield could reach ~${Math.round(top.potential_yield_kg_per_acre)} kg/ac.` : ''}
          </div>
        </div>` : ''}

        ${top.saturation_label ? `
        <div class="alert alert--gold" style="margin-top:12px;">
          <div class="alert__body">
            <strong>📊 ${top.saturation_label}</strong>
          </div>
        </div>` : ''}

        ${area >= 3 ? `
        <div class="alert alert--gold" style="margin-top:12px;">
          <div class="alert__body">
            <strong>🌱 ${area} acres is enough to diversify.</strong>
            Spreading this land across a few crops instead of putting it all into ${cropLabel(top.crop_id)} can lower risk without giving up much profit.
            <a href="#" data-goto-tool="mix" style="color:var(--brand);font-weight:600;">See an optimal multi-crop mix →</a>
          </div>
        </div>` : ''}

        <div style="margin-top:12px;display:flex;align-items:center;justify-content:flex-end;gap:12px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost mm-commit-btn" style="flex-shrink:0;" id="mm-commit-crop-btn"
            data-crop-id="${top.crop_id}" data-crop-name="${CROP_LABELS[top.crop_id] || top.crop_id}"
            data-region-id="${body.region_id}" data-season="${body.season}" data-area="${area}"
            ${alreadyCommitted?.crop_id === top.crop_id ? 'disabled' : ''}>
            ${alreadyCommitted?.crop_id === top.crop_id ? '✓ Recorded — thanks, this helps other farmers nearby.' : "I'm planting this →"}
          </button>
        </div>

        <div id="mm-sell-cta" class="alert alert--green" style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:var(--brand-soft);border:1px solid color-mix(in srgb, var(--brand) 35%, transparent);">
          ${sellCtaHtml(alreadyCommitted ? (recs.find(r => r.crop_id === alreadyCommitted.crop_id) || top) : top)}
        </div>

        ${top.reasons ? `
        <div class="alert alert--green" style="margin-top: 16px; border:1px solid color-mix(in srgb, var(--brand) 35%, transparent); background: var(--brand-soft);">
          <div class="alert__body" style="color: var(--brand-deep);">
            <strong>Agronomic suitability & reasoning:</strong>
            <ul style="margin: 8px 0 0 16px; padding: 0;">
              ${top.reasons.map(r => `<li style="margin-bottom: 4px; font-size: 0.88rem; list-style-type: disc;">${r}</li>`).join('')}
            </ul>
          </div>
        </div>
        ` : ''}

        <div class="chart-grid">
          <div class="chart-box">
            <div class="chart-box__title">${text('Smart score comparison')}</div>
            <canvas data-chart="rec-bar"></canvas>
          </div>
          <div class="chart-box">
            <div class="chart-box__title">${text('Top 3 crops · multi-factor radar')}</div>
            <canvas data-chart="rec-radar"></canvas>
          </div>
        </div>

        <h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">${text("Ranked alternatives · pick the one you're planting")}</h4>
        ${recs.slice(0, 5).map((r, i) => `
          <div class="list-row" data-yield="${Math.round(r.predicted_yield_kg_per_acre)}">
            <div class="list-row__bullet">${i + 1}</div>
            <div class="list-row__name">${cropLabel(r.crop_id)} ${recBadges(r)}
              <small>${text('Yield')} ${NUM(`${Math.round(r.predicted_yield_kg_per_acre)} kg/ac`)} ${text('on your budget')} · ${text('Risk')} ${NUM(`${Math.round(r.risk_score)}/100`)} · ${text('Score')} ${NUM(FIX(r.smart_score, 1))}</small>
              ${recDistrictRange(r) ? `<small>${text('District record, 8 seasons in 10 (full inputs):')} ${NUM(recDistrictRange(r))}</small>` : ''}
              ${recBasisLine(r, false)}
              ${r.reasons ? `<div style="font-size: 0.76rem; color: var(--brand-deep); margin-top: 4px;">• ${r.reasons[0]}</div>` : ''}
              ${r.saturation_label ? `<div style="font-size: 0.76rem; color: var(--ink-soft); margin-top: 2px;">📊 ${r.saturation_label}</div>` : ''}
              <div style="margin-top:6px;">
                <button type="button" class="btn btn-ghost mm-commit-btn" style="padding:4px 10px;font-size:.72rem;"
                  data-crop-id="${r.crop_id}" data-crop-name="${CROP_LABELS[r.crop_id] || r.crop_id}"
                  data-region-id="${body.region_id}" data-season="${body.season}" data-area="${area}"
                  ${alreadyCommitted?.crop_id === r.crop_id ? 'disabled' : ''}>
                  ${alreadyCommitted?.crop_id === r.crop_id ? '✓ Planting this' : 'Choose this →'}
                </button>
              </div>
            </div>
            <div class="list-row__val">${INR(r.expected_profit)}<small>ROI ${NUM(PCT(r.roi_percent))}</small>${recProfitRange(r) ? `<small>${NUM(recProfitRange(r))}</small>` : ''}</div>
          </div>`).join('')}
        ${costBasisLine(top.cost_basis)}`;

      // Re-run the static-catalog i18n pass (see i18n.js) whenever this panel's
      // button text changes — it only translates DOM text present at the time
      // it runs, so newly-set textContent stays English until this fires.
      const retranslate = () => {
        if (window.AgriSimI18n && window.AgriSimI18n.getLanguage() !== 'en') window.AgriSimI18n.retranslate();
      };

      /* Every recommendation row (plus the top-pick banner button) shares this
         commit flow: record the pick for the regional-saturation signal, then
         remember it on the active plot so fertilizer/irrigation/other tools
         can default to it instead of asking the farmer to re-pick a crop. */
      const syncCommittedButtons = cropId => {
        out.querySelectorAll('.mm-commit-btn').forEach(b => {
          const isThis = b.dataset.cropId === cropId;
          b.disabled = isThis;
          b.textContent = isThis
            ? (b.id === 'mm-commit-crop-btn' ? '✓ Recorded — thanks, this helps other farmers nearby.' : '✓ Planting this')
            : (b.id === 'mm-commit-crop-btn' ? "I'm planting this →" : 'Choose this →');
        });

        const statusEl = out.querySelector('#mm-planting-status');
        if (statusEl) statusEl.innerHTML = plantingStatusHtml(cropId);

        const sellCtaEl = out.querySelector('#mm-sell-cta');
        if (sellCtaEl) sellCtaEl.innerHTML = sellCtaHtml(recs.find(r => r.crop_id === cropId) || top);

        retranslate();
      };

      out.querySelectorAll('.mm-commit-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const cropId = btn.dataset.cropId;
          const cropName = btn.dataset.cropName;
          out.querySelectorAll('.mm-commit-btn').forEach(b => { b.disabled = true; });
          btn.textContent = 'Recording…';
          retranslate();
          try {
            if ((window.FarmState?.getActiveId() || null) !== recommendationPlotId) {
              throw new Error('Your active plot changed. Run the recommendation again.');
            }
            await api('/api/commit-crop', {
              method: 'POST',
              body: JSON.stringify({
                region_id: btn.dataset.regionId,
                crop_id: cropId,
                season: btn.dataset.season,
                area_acres: parseFloat(btn.dataset.area),
                device_id: window.MM.deviceId(),
              }),
            });
            if (window.MMSeason) {
              window.MMSeason.saveRecommendation(recs.find(r => r.crop_id === cropId), body, recommendationPlotId);
              recommendationPlotId = window.FarmState.getActiveId();
            }
            syncCommittedButtons(cropId);
          } catch (err) {
            // Restore the pre-click state (the already-committed crop, if any,
            // stays disabled) and say why nothing happened.
            const current = window.FarmState?.getActiveCrop?.();
            out.querySelectorAll('.mm-commit-btn').forEach(b => { b.disabled = !!current && b.dataset.cropId === current.crop_id; });
            btn.textContent = btn.id === 'mm-commit-crop-btn' ? "I'm planting this →" : 'Choose this →';
            retranslate();
            window.MM?.toast?.(isLikelyOffline(err)
              ? "You're offline — your choice wasn't saved. Try again when connected."
              : (err instanceof HttpError ? friendlyHttpMessage(err) : "Couldn't save your choice. Please try again."), 4000);
          }
        });
      });

      retranslate();

      // Bar chart — smart score
      const top5 = recs.slice(0, 5);
      makeChart($('[data-chart="rec-bar"]'), {
        type: 'bar',
        data: {
          labels: top5.map(r => CROP_LABELS[r.crop_id]?.split(' ·')[0] || r.crop_id),
          datasets: [{
            label: 'Smart score',
            data: top5.map(r => r.smart_score),
            backgroundColor: top5.map((_, i) => i === 0 ? BRAND : i === 1 ? ACCENT : i === 2 ? SKY : '#b4a78f'),
            borderRadius: 8, borderSkipped: false
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, max: 100, grid: { color: 'rgba(29,26,21,.06)' } }, x: { grid: { display: false } } },
          plugins: { legend: { display: false } }
        }
      });

      // Radar — top 3 across 5 axes (normalised 0–100)
      const top3 = recs.slice(0, 3);
      const maxProfit = Math.max(...top3.map(r => r.expected_profit)) || 1;
      const maxYield = Math.max(...top3.map(r => r.predicted_yield_kg_per_acre)) || 1;
      const maxROI = Math.max(...top3.map(r => r.roi_percent)) || 1;
      const colors = [BRAND, ACCENT, SKY];
      makeChart($('[data-chart="rec-radar"]'), {
        type: 'radar',
        data: {
          labels: ['Smart score', 'ROI %', 'Yield', 'Low risk', 'Grown here'],
          datasets: top3.map((r, i) => ({
            label: CROP_LABELS[r.crop_id]?.split(' ·')[0] || r.crop_id,
            data: [
              r.smart_score,
              (r.roi_percent / maxROI) * 100,
              (r.predicted_yield_kg_per_acre / maxYield) * 100,
              100 - r.risk_score,
              // adoption prior: full at 5% of the district's area (ml/district_evidence.py)
              Math.min(100, Math.sqrt((r.adoption_share || 0) / 0.05) * 100)
            ],
            backgroundColor: colors[i] + '30',
            borderColor: colors[i],
            pointBackgroundColor: colors[i],
            borderWidth: 2
          }))
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { r: { min: 0, max: 100, ticks: { display: false }, grid: { color: 'rgba(29,26,21,.08)' }, pointLabels: { font: { size: 11 } } } },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, padding: 10 } } }
        }
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 2: Simulate (auto-fetches soil & weather)
     ========================================================== */
  // The simulator's price field started at a flat ₹22/kg whatever the crop
  // or district, while every other tool reads the district's latest mandi
  // price. Fill it from the same source until the visitor types their own.
  (function simulatePriceFromMandi() {
    const form = $('[data-form="simulate"]');
    if (!form || !form.mandi_price_per_kg) return;
    let typed = false;
    form.mandi_price_per_kg.addEventListener('input', () => { typed = true; });
    let seq = 0;
    const refresh = async () => {
      const crop = form.crop_id && form.crop_id.value, region = form.region_id && form.region_id.value;
      if (typed || !crop || !region) return;
      const mine = ++seq;
      try {
        const m = await api(`/api/market?region_id=${encodeURIComponent(region)}&crop_id=${encodeURIComponent(crop)}`);
        const p = Number(m && m.current_mandi_price_inr_per_kg);
        if (mine === seq && !typed && p > 0) form.mandi_price_per_kg.value = Math.round(p * 100) / 100;
      } catch (_) { /* offline: keep what is there */ }
    };
    form.addEventListener('change', (e) => { if (e.target.name === 'crop_id' || e.target.name === 'region_id') refresh(); });
    setTimeout(refresh, 1200); // after regions, crops and the saved profile have filled the form
  })();

  $('[data-form="simulate"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="simulate"]');
    showLoading(out, 'Simulating yield, cost & profit…');
    try {
      const f = formToObj(e.target);
      // Respect user overrides: if farm boundary exists, use its soil;
      // if weather override is on, skip the API call entirely.
      const override = (window.__agrisimWeatherOverride && window.__agrisimWeatherOverride()) || null;
      const farmSoil = (window.__agrisimFarmSoil && window.__agrisimFarmSoil()) || null;
      const [soilRaw, weatherRaw] = await Promise.all([
        farmSoil ? Promise.resolve(farmSoil) : api(`/api/soil/${f.region_id}`).catch(() => ({})),
        override ? Promise.resolve(override) : api(`/api/weather/${f.region_id}?season=${f.season}`).catch(() => ({}))
      ]);
      // CSV rows come back as all-strings — coerce numerics so the simulator can do math.
      const coerce = obj => {
        const out = {};
        Object.entries(obj || {}).forEach(([k, v]) => {
          if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) out[k] = Number(v);
          else out[k] = v;
        });
        return out;
      };
      const soil = coerce(soilRaw);
      const weather = coerce(weatherRaw);
      const body = {
        crop_id: f.crop_id, region_id: f.region_id,
        area_acres: parseFloat(f.area_acres),
        mandi_price_per_kg: parseFloat(f.mandi_price_per_kg),
        irrigation_level: parseFloat(f.irrigation_level),
        seed_variety: 'standard',
        soil, weather,
        input_plan: {
          seed_cost_per_acre: +f.seed_cost_per_acre,
          fertilizer_cost_per_acre: +f.fertilizer_cost_per_acre,
          labour_cost_per_acre: +f.labour_cost_per_acre,
          irrigation_cost_per_acre: +f.other_costs_per_acre * 0.5,
          pesticide_cost_per_acre: +f.other_costs_per_acre * 0.3,
          machinery_cost_per_acre: +f.other_costs_per_acre * 0.2,
        }
      };
      // Prepare bodies for Dry and Wet weather scenarios
      const dryBody = JSON.parse(JSON.stringify(body));
      dryBody.weather.rainfall_mm = Math.max(0, (body.weather.rainfall_mm || 600) * 0.5);
      const wetBody = JSON.parse(JSON.stringify(body));
      wetBody.weather.rainfall_mm = (body.weather.rainfall_mm || 600) * 1.5;

      const r = await api('/api/simulate', { method: 'POST', body: JSON.stringify(body) });

      // Run Dry/Wet simulations in parallel background
      const [rDry, rWet] = await Promise.all([
        api('/api/simulate', { method: 'POST', body: JSON.stringify(dryBody) }).catch(() => null),
        api('/api/simulate', { method: 'POST', body: JSON.stringify(wetBody) }).catch(() => null)
      ]);

      const area = body.area_acres;
      const yieldPerAc = r.yield_kg_per_acre || 0;
      const totalYield = r.total_yield_kg || yieldPerAc * area;
      const nut = r.nutrient_analysis || {};
      const water = r.water_efficiency || {};
      const sens = r.sensitivity || [];

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--good"><div class="kpi__lbl">${text('Total yield')}</div>
            <div class="kpi__val">${Math.round(totalYield)} <span style="font-size:.5em">kg</span></div>
            <div class="kpi__sub">${NUM(`${Math.round(yieldPerAc)} kg/ac`)}</div></div>
          <div class="kpi"><div class="kpi__lbl">${text('Revenue')}</div>
            <div class="kpi__val">${TT(r.revenue, INR(r.revenue || 0))}</div></div>
          <div class="kpi"><div class="kpi__lbl">${text('Total cost')}</div>
            <div class="kpi__val">${TT(r.total_cost, INR(r.total_cost || 0))}</div>
            <div class="kpi__sub">${text('Breakeven')} ${NUM(`₹${FIX(r.break_even_price_per_kg, 2)}/kg`)}</div></div>
          <div class="kpi kpi--good"><div class="kpi__lbl">${text('Profit')}</div>
            <div class="kpi__val">${TT(r.profit, INR(r.profit || 0))}</div>
            <div class="kpi__sub">ROI ${NUM(PCT(r.roi_percent || 0))}</div></div>
          <div class="kpi kpi--warn"><div class="kpi__lbl">${text('Risk score')}</div>
            <div class="kpi__val">${Math.round(r.risk_score || 0)}<span style="font-size:.5em;color:var(--ink-faint)">/100</span></div></div>
          <div class="kpi kpi--info"><div class="kpi__lbl">${text('Water / kg')}</div>
            <div class="kpi__val">${Math.round(water.water_per_kg_yield_liters || 0)} <span style="font-size:.5em">L</span></div>
            <div class="kpi__sub">${NUM(`${Math.round(water.irrigation_coverage_percent || 0)}%`)} ${text('covered')}</div></div>
        </div>
        ${costBasisLine(r.cost_basis || { survey_year: null })}

        <p class="tool-note">${text("What-if result for a well-managed field at the costs and price you entered. The benchmark below compares it with this district's yield record, the same record Smart recommend and Compare crops use.")}</p>

        <div class="chart-box" data-benchmark-card style="margin-top:14px;">
          <div class="chart-box__title">${text('Regional benchmark')}</div>
          <div data-benchmark-body class="benchmark-loading">${text("Comparing against this district's yield record…")}</div>
        </div>

        ${r.intelligence_report ? `
        <div class="alert alert--info" style="margin-top: 16px; border:1px solid color-mix(in srgb, var(--brand) 35%, transparent); background: var(--brand-soft);">
          <div class="alert__body" style="color: var(--brand-deep);">
            <strong>Yield Model Explainability Drivers:</strong>
            <div style="font-size: 0.95rem; margin-top: 4px; font-weight: 600;">${r.intelligence_report.uncertainty_range}</div>
            <ul style="margin: 8px 0 0 16px; padding: 0;">
              ${(r.intelligence_report.positive_influences || []).map(pi => `<li style="margin-bottom: 2px; font-size: 0.85rem; list-style: none;">✓ ${escHtml(pi)}</li>`).join('')}
              ${(r.intelligence_report.negative_influences || []).map(ni => `<li style="margin-bottom: 2px; font-size: 0.85rem; list-style: none;">⚠ ${escHtml(ni)}</li>`).join('')}
            </ul>
            <div style="font-size: 0.78rem; color: var(--ink-faint); margin-top: 8px; font-style: italic;">
              ${r.intelligence_report.explanation}
            </div>
          </div>
        </div>
        ` : ''}

        <div class="chart-grid">
          <div class="chart-box">
            <div class="chart-box__title">Cost breakdown per acre</div>
            <canvas data-chart="sim-cost"></canvas>
          </div>
          <div class="chart-box">
            <div class="chart-box__title">Revenue vs cost vs profit (total)</div>
            <canvas data-chart="sim-rev"></canvas>
          </div>
        </div>

        <div class="chart-box" style="margin-top: 14px;">
          <div class="chart-box__title">Yield comparison under climate scenarios (kg/acre)</div>
          <canvas data-chart="sim-climate-yield"></canvas>
        </div>

        ${(nut.n_deficit !== undefined) ? `
        <div class="chart-box">
          <div class="chart-box__title">Nutrient balance · available vs required (kg/ac)</div>
          <canvas data-chart="sim-nut"></canvas>
        </div>` : ''}

        ${sens.length ? `
        <div class="chart-box">
          <div class="chart-box__title">Sensitivity · profit at varying price × yield (${sens.length} cells)</div>
          ${renderSensitivityHeatmap(sens, r.profit)}
        </div>` : ''}`;

      // Cost doughnut from actual backend breakdown
      const cb = r.cost_breakdown_per_acre || body.input_plan;
      const costKeys = Object.keys(cb);
      makeChart($('[data-chart="sim-cost"]'), {
        type: 'doughnut',
        data: {
          labels: costKeys.map(k => k.replace(/_cost_per_acre|_per_acre/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())),
          datasets: [{
            data: costKeys.map(k => cb[k]),
            backgroundColor: [BRAND, ACCENT, SKY, '#7ca894', CLAY, '#8a8376'],
            borderWidth: 2, borderColor: '#fff'
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '62%',
          plugins: {
            legend: { position: 'right', labels: { boxWidth: 12, padding: 8, font: { size: 11 } } },
            tooltip: { callbacks: { label: c => c.label + ': ' + INR(c.parsed) + '/ac' } }
          }
        }
      });

      makeChart($('[data-chart="sim-rev"]'), {
        type: 'bar',
        data: {
          labels: ['Revenue', 'Total cost', 'Profit'],
          datasets: [{
            data: [r.revenue || 0, r.total_cost || 0, r.profit || 0],
            backgroundColor: [BRAND, CLAY, ACCENT], borderRadius: 8, borderSkipped: false
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(0) + 'K' } }, x: { grid: { display: false } } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => INR(c.parsed.y) } } }
        }
      });

      makeChart($('[data-chart="sim-climate-yield"]'), {
        type: 'bar',
        data: {
          labels: ['Dry Scenario (50% rain)', 'Normal Scenario (Actual)', 'Wet Scenario (+50% rain)'],
          datasets: [{
            label: 'Yield (kg/acre)',
            data: [
              Math.round((rDry && rDry.yield_kg_per_acre) || (yieldPerAc * 0.7)),
              Math.round(yieldPerAc),
              Math.round((rWet && rWet.yield_kg_per_acre) || (yieldPerAc * 1.15))
            ],
            backgroundColor: [CLAY, BRAND, SKY],
            borderRadius: 8,
            borderSkipped: false
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: {
              beginAtZero: true,
              grid: { color: 'rgba(29,26,21,.06)' },
              ticks: { callback: v => v + ' kg' }
            },
            x: { grid: { display: false } }
          },
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: c => c.parsed.y + ' kg/acre' } }
          }
        }
      });

      if (nut.n_deficit !== undefined) {
        makeChart($('[data-chart="sim-nut"]'), {
          type: 'bar',
          data: {
            labels: ['Nitrogen (N)', 'Phosphorus (P)', 'Potassium (K)'],
            datasets: [
              { label: 'Available in soil', data: [nut.n_available || 0, nut.p_available || 0, nut.k_available || 0], backgroundColor: BRAND, borderRadius: 6 },
              { label: 'Required by crop', data: [nut.n_required || 0, nut.p_required || 0, nut.k_required || 0], backgroundColor: ACCENT, borderRadius: 6 }
            ]
          },
          options: {
            responsive: true, maintainAspectRatio: false,
            scales: { y: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => v + ' kg' } }, x: { grid: { display: false } } },
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, padding: 10 } } }
          }
        });
      }

      // Regional benchmark — non-blocking; the KPIs above already stand on
      // their own if this fails or the user has re-submitted meanwhile.
      api('/api/benchmark', {
        method: 'POST',
        body: JSON.stringify({
          region_id: f.region_id,
          crop_id: f.crop_id,
          season: f.season,
          user_yield_kg_per_acre: yieldPerAc,
          user_profit_per_acre: (r.profit || 0) / (area || 1)
        })
      }).then(b => {
        const body = out.querySelector('[data-benchmark-body]');
        if (!body) return; // tool re-run or navigated away
        const yieldGood = (b.yield_vs_avg_pct || 0) >= 0;
        const isRecord = b.benchmark_source === 'district_record';
        const profitGood = (b.profit_vs_avg_pct || 0) >= 0;
        body.classList.remove('benchmark-loading');
        body.innerHTML = `
          <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr));">
            <div class="kpi ${yieldGood ? 'kpi--good' : 'kpi--warn'}">
              <div class="kpi__lbl">${text('Yield vs district record')}</div>
              <div class="kpi__val">${NUM(`${yieldGood ? '+' : ''}${FIX(b.yield_vs_avg_pct, 1)}%`)}</div>
              <div class="kpi__sub">${text('Typical:')} ${NUM(`${Math.round(b.regional_avg_yield || 0)} kg/ac`)}</div>
              ${isRecord ? `<div class="kpi__sub">${text('8 seasons in 10:')} ${NUM(`${Math.round(b.regional_min_yield).toLocaleString('en-IN')}–${Math.round(b.regional_max_yield).toLocaleString('en-IN')} kg/ac`)}</div>` : ''}
            </div>
            <div class="kpi ${profitGood ? 'kpi--good' : 'kpi--warn'}">
              <div class="kpi__lbl">${text('Profit vs district typical')}</div>
              <div class="kpi__val">${NUM(`${profitGood ? '+' : ''}${FIX(b.profit_vs_avg_pct, 1)}%`)}</div>
              <div class="kpi__sub">${text('Typical:')} ${NUM(`${INR(b.estimated_regional_avg_profit_per_acre || 0)}/ac`)}</div>
            </div>
            <div class="kpi kpi--info">
              <div class="kpi__lbl">${text('Yield percentile')}</div>
              <div class="kpi__val">${NUM(Math.round(b.yield_percentile || 0))}<span style="font-size:.5em;color:var(--ink-faint)"> / 100</span></div>
              <div class="kpi__sub">${NUM(b.data_points)} ${text('seasons on record')}</div>
            </div>
          </div>
          <p style="margin:10px 2px 0;font-size:.9rem;color:var(--ink-faint)">${isRecord
            ? text("Compared with this district's yield record at full inputs, the same record Smart recommend shows.")
            : text('No yield record for this crop in this district: compared with older yield history.')}</p>
          ${costBasisLine(b.cost_basis)}`;
      }).catch(() => {
        const body = out.querySelector('[data-benchmark-body]');
        const card = out.querySelector('[data-benchmark-card]');
        if (card) card.remove();
        else if (body) body.textContent = 'Regional benchmark unavailable right now.';
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 3: Rotation planner — top_rotations[]
     ========================================================== */
  $('[data-form="rotation"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="rotation"]');
    showLoading(out, 'Scoring kharif × rabi combinations…');
    try {
      const body = {
        region_id: formToObj(e.target).region_id,
        area_acres: parseFloat(formToObj(e.target).area_acres),
        budget_per_acre: parseFloat(formToObj(e.target).budget_per_acre)
      };
      const data = await api('/api/rotation-plan', { method: 'POST', body: JSON.stringify(body) });
      const plans = data.top_rotations || [];
      if (!plans.length) { out.innerHTML = '<div class="alert"><div class="alert__body"><strong>No rotation plans.</strong></div></div>'; return; }
      const rotName = p => `${cropText(p.kharif_crop)} → ${cropText(p.rabi_crop)}`;

      const best = data.best_rotation || plans[0];
      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--good"><div class="kpi__lbl">Best rotation</div>
            <div class="kpi__val" style="font-size:1.15rem;">${rotName(best)}</div>
            <div class="kpi__sub">${text('Score')} ${NUM(FIX(best.rotation_score || best.diversity_score || 0, 1))}</div></div>
          <div class="kpi"><div class="kpi__lbl">Annual profit</div>
            <div class="kpi__val">${TT(best.annual_profit, INR(best.annual_profit))}</div></div>
          <div class="kpi kpi--warn"><div class="kpi__lbl">Avg risk</div>
            <div class="kpi__val">${Math.round(best.avg_risk_score || 0)}<span style="font-size:.5em">/100</span></div></div>
        </div>

        <div class="chart-box">
          <div class="chart-box__title">Kharif vs rabi profit contribution (top 5)</div>
          <canvas data-chart="rot-bar"></canvas>
        </div>

        <h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">All rotations</h4>
        ${plans.slice(0, 5).map((p, i) => `
          <div class="list-row">
            <div class="list-row__bullet">${i + 1}</div>
            <div class="list-row__name">${rotName(p)}
              <small>${text('Risk')} ${NUM(Math.round(p.avg_risk_score || 0) + '/100')} · ${text('Score')} ${NUM(FIX(p.rotation_score || p.diversity_score || 0, 1))}</small></div>
            <div class="list-row__val">${INR(p.annual_profit)}<small>${text('per year')}</small></div>
          </div>`).join('')}`;

      // Stacked bar: kharif + rabi profit per rotation
      const top5 = plans.slice(0, 5);
      makeChart($('[data-chart="rot-bar"]'), {
        type: 'bar',
        data: {
          labels: top5.map(p => `${t(cropLabel(p.kharif_crop)).split(' ·')[0]}→${t(cropLabel(p.rabi_crop)).split(' ·')[0]}`),
          datasets: [
            { label: t('Kharif profit'), data: top5.map(p => p.kharif_profit), backgroundColor: BRAND, borderRadius: 6 },
            { label: t('Rabi profit'), data: top5.map(p => p.rabi_profit), backgroundColor: ACCENT, borderRadius: 6 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(0) + 'K' } } },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, padding: 10 } } }
        }
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     Phase 2 price tools: shared pieces
     /api/v1/districts/{id}/price-forecast gives 1/4/8/12/26-week prices with an
     80% range; each horizon says whether the model or a baseline produced it
     (ml/models/price/model_card.md). The model clears its gate on 38 of 165
     crop x horizon cells, so most horizons are "typical for this time of year"
     or "no expected change" -- the card has to say which, every time.
     ========================================================== */
  // Labels are stored already escaped by text(), so they render as-is.
  const FC_METHOD = {
    model: { label: text('Model forecast'), short: text('Model'), chip: 'chip--green' },
    seasonal: { label: text("Typical for this time of year (last year's pattern)"), short: text('Seasonal pattern'), chip: 'chip--gold' },
    mean: { label: text('Typical for this time of year (long-run average)'), short: text('Long-run average'), chip: 'chip--gold' },
    last: { label: text('No expected change (latest price)'), short: text('No change expected'), chip: '' },
  };
  const fcMethod = m => FC_METHOD[m] || FC_METHOD.last;
  const fmtWeek = iso => {
    const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    return isNaN(d) ? escHtml(iso) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const addWeeks = (iso, n) => {
    const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 7 * n);
    return d.toISOString().slice(0, 10);
  };
  const INFO_ICO = '<svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>';

  // Shown whenever the newest price on record is older than the freshness
  // limit: the forecast starts from that week, and a farmer must not read
  // "1 week ahead" as next week.
  // A one-shot reference district set by priceUnavailable's button: read and
  // cleared on the next run, so the farmer's own district is used after it.
  function takeRef(form, f) {
    const id = form.dataset.refDistrict;
    if (!id) return null;
    const ref = { id, name: form.dataset.refName || id, km: form.dataset.refKm };
    delete form.dataset.refDistrict; delete form.dataset.refName; delete form.dataset.refKm;
    form.dataset.refShown = '1';
    f.region_id = id;
    return ref;
  }
  function refNotice(ref) {
    if (!ref) return '';
    return `<div class="alert alert--gold mm-ref-notice" role="status">${INFO_ICO}
      <div class="alert__body"><strong>${text('Reference only: not your district')}</strong>
        <p>${text('These prices are from')} ${NUM(escHtml(ref.name))}${ref.km ? ` (${NUM(escHtml(ref.km))} ${text('km away')})` : ''}. ${text('Your own mandi may pay differently.')}</p></div></div>`;
  }

  function staleNotice(fresh) {
    if (!fresh || !fresh.stale) return '';
    const age = fresh.data_age_days;
    return `<div class="alert alert--gold mm-stale" role="status">${INFO_ICO}
      <div class="alert__body"><strong>${text('These prices are old')}</strong>
        <p>${text('Latest mandi price on record:')} ${NUM(fmtWeek(fresh.data_through))}${age != null ? ` (${NUM(age)} ${text('days old')})` : ''}.
        ${text('Every forecast below counts forward from that week, not from today.')}</p></div></div>`;
  }

  // 404: the district has no price for this crop. 503: no price model on
  // this deployment. Both are honest answers, not failures. On a 404 the
  // crops this district does have prices for are offered as one-tap retries.
  function priceUnavailable(out, err, form) {
    if (!(err instanceof HttpError && (err.status === 404 || err.status === 503))) return false;
    const f = formToObj(form);
    const missing = err.status === 404;
    // A reference run that also came back empty does not offer another.
    const wasRef = !!form.dataset.refShown;
    delete form.dataset.refShown;
    out.innerHTML = `<div class="alert alert--gold">${INFO_ICO}<div class="alert__body">
      <strong>${missing ? text('No recent mandi prices for this crop here') : text('Price forecasts are not available right now')}</strong>
      <p>${missing ? `${NUM(escHtml(cropLabel(f.crop_id)))} · ${text('Pick a crop this district trades:')}` : text('Please try again later.')}</p>
      ${missing ? '<div class="mm-crop-chips" data-price-crops></div>' : ''}
      ${missing && !wasRef ? '<div class="mm-ref" data-price-ref hidden></div>' : ''}</div></div>`;
    if (!missing) return true;
    // Phase 4.7, partial coverage: the nearest district that does price this
    // crop, offered as a reference and labelled as someone else's mandi.
    const refBox = $('[data-price-ref]', out);
    if (refBox && window.MMResults) {
      window.MMResults.nearestWithPrices(f.region_id, f.crop_id).then(near => {
        if (!near || !refBox.isConnected) return;
        const name = `${near.district.district_name}, ${near.district.state_name}`;
        refBox.innerHTML = `<p>${text('Nearest district with prices for this crop:')} <strong>${NUM(escHtml(name))}</strong> · ${NUM(near.km)} ${text('km away')}</p>
          <button type="button" class="btn btn-ghost btn--sm" data-ref-run>${text('Show it as a reference')}</button>`;
        refBox.hidden = false;
        $('[data-ref-run]', refBox).addEventListener('click', () => {
          form.dataset.refDistrict = near.district.district_id;
          form.dataset.refName = name;
          form.dataset.refKm = String(near.km);
          form.requestSubmit();
        });
      }).catch(() => {});
    }
    const box = $('[data-price-crops]', out);
    api(`/api/v1/districts/${encodeURIComponent(f.region_id)}/price-forecast/crops`).then(r => {
      if (!box || !box.isConnected) return;
      const crops = ((r && r.crops) || [])
        .filter(c => form.crop_id.querySelector(`option[value="${CSS.escape(c.crop_id)}"]`)).slice(0, 12);
      if (!crops.length) { box.innerHTML = `<span>${text('None on record for this district yet.')}</span>`; return; }
      box.innerHTML = crops.map(c => `<button type="button" class="chip chip--btn" data-crop="${escHtml(c.crop_id)}">${NUM(escHtml(cropLabel(c.crop_id)))}</button>`).join('');
      $$('[data-crop]', box).forEach(btn => btn.addEventListener('click', () => {
        form.crop_id.value = btn.dataset.crop;
        form.requestSubmit();
      }));
    }).catch(() => { if (box) box.hidden = true; });
    return true;
  }

  /* ==========================================================
     TOOL 4: Price forecast -- weekly, with 80% ranges
     ========================================================== */
  $('[data-form="forecast"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="forecast"]');
    showLoading(out, 'Forecasting mandi prices…');
    const f = formToObj(e.target);
    const ref = takeRef(e.target, f);
    if (!ref) delete e.target.dataset.refShown;
    try {
      const q = `crop_id=${encodeURIComponent(f.crop_id)}`;
      const base = `/api/v1/districts/${encodeURIComponent(f.region_id)}`;
      const [fc, hist] = await Promise.all([
        api(`${base}/price-forecast?${q}`),
        api(`${base}/prices?${q}`).catch(() => null),
      ]);
      const hz = (fc.horizons || []).slice().sort((a, b) => a.horizon_weeks - b.horizon_weeks);
      if (!hz.length) throw new HttpError(404, 'no horizons');
      const p0 = fc.latest_price_inr_kg;
      const origin = fc.origin_week;
      const nModel = hz.filter(h => h.method === 'model').length;
      const pick = w => hz.find(h => h.horizon_weeks === w);
      const tiles = [4, 12, 26].map(pick).filter(Boolean);

      out.innerHTML = `
        ${refNotice(ref)}
        ${staleNotice(fc.freshness)}
        <div class="kpi-grid">
          <div class="kpi"><div class="kpi__lbl">${text('Latest price')}</div>
            <div class="kpi__val">${TT(p0, INR2(p0))}<span style="font-size:.5em">/kg</span></div>
            <div class="kpi__sub">${text('Week of')} ${NUM(fmtWeek(origin))}</div></div>
          ${tiles.map(h => {
            const m = fcMethod(h.method);
            const d = p0 ? ((h.price_inr_kg - p0) / p0) * 100 : 0;
            return `<div class="kpi ${h.method === 'model' ? 'kpi--info' : ''}">
              <div class="kpi__lbl">${NUM(h.horizon_weeks)} ${text('weeks ahead')}</div>
              <div class="kpi__val">${TT(h.price_inr_kg, INR2(h.price_inr_kg))}<span style="font-size:.5em">/kg</span></div>
              <div class="kpi__sub">${NUM(`${INR2(h.low_inr_kg)} – ${INR2(h.high_inr_kg)}`)}
                ${Math.abs(d) >= 0.5 ? NUM(` · ${d > 0 ? '+' : ''}${FIX(d, 1)}%`) : ''}</div>
              <div class="kpi__sub"><span class="chip ${m.chip}">${m.short}</span></div></div>`;
          }).join('')}
        </div>

        <div class="chart-box">
          <div class="chart-box__title">${text('Weekly mandi price and forecast')} · ${NUM(escHtml(cropLabel(f.crop_id)))}</div>
          <canvas data-chart="fcst-band"></canvas>
          <p class="mm-chart-note">${text('Shaded band: 8 in 10 past forecasts for this crop and horizon landed inside it.')}</p>
        </div>

        <h4 class="mm-subhead">${text('Week by week')}</h4>
        ${hz.map(h => {
          const m = fcMethod(h.method);
          return `<div class="list-row">
            <div class="list-row__bullet" aria-hidden="true">${NUM(h.horizon_weeks)}</div>
            <div class="list-row__name">${NUM(h.horizon_weeks)} ${(h.horizon_weeks === 1 ? text('week ahead') : text('weeks ahead'))} · ${NUM(fmtWeek(h.week))}
              <small><span class="chip ${m.chip}" style="margin-top:4px;">${m.label}</span></small></div>
            <div class="list-row__val">${INR2(h.price_inr_kg)}<small>${NUM(`${INR2(h.low_inr_kg)} – ${INR2(h.high_inr_kg)}`)}</small></div>
          </div>`;
        }).join('')}
        <p class="mm-basis">
          ${nModel
            ? `${text('The price model is used for')} ${NUM(`${nModel} / ${hz.length}`)} ${text('of these horizons; it beat simple rules for them in testing.')}`
            : text('For this crop the price model did not beat simple rules in testing, so every horizon uses one.')}
          ${text('Prices: Agmarknet, via India Data Portal.')}
          ${fc.model_version ? `${text('Model version')} ${NUM(escHtml(fc.model_version))}.` : ''}
        </p>`;

      // One weekly axis: recorded prices up to the origin, then the horizons.
      // Half a year of history: enough to see the recent trend without
      // stretching the forecast into a sliver.
      const since = addWeeks(origin, -26);
      const rows = ((hist && hist.rows) || [])
        .filter(r => r.week && r.week >= since && r.week <= origin && isFinite(r.price_inr_kg))
        .sort((a, b) => a.week.localeCompare(b.week));
      const firstWeek = rows.length ? rows[0].week : origin;
      const lastWeek = addWeeks(origin, hz[hz.length - 1].horizon_weeks);
      const weeks = [];
      for (let w = firstWeek, i = 0; w <= lastWeek && i < 120; w = addWeeks(w, 1), i++) weeks.push(w);
      const at = new Map(weeks.map((w, i) => [w, i]));
      const blank = () => weeks.map(() => null);
      const histData = blank(), mid = blank(), lo = blank(), hi = blank();
      rows.forEach(r => { if (at.has(r.week)) histData[at.get(r.week)] = r.price_inr_kg; });
      const o = at.get(origin);
      if (o != null) { histData[o] = p0; mid[o] = lo[o] = hi[o] = p0; }
      hz.forEach(h => {
        const i = at.get(addWeeks(origin, h.horizon_weeks));
        if (i != null) { mid[i] = h.price_inr_kg; lo[i] = h.low_inr_kg; hi[i] = h.high_inr_kg; }
      });
      const isHorizon = weeks.map((_, i) => mid[i] != null && i !== o);
      const RANGE = t('80% range');
      makeChart($('[data-chart="fcst-band"]'), {
        type: 'line',
        data: {
          labels: weeks.map(w => fmtWeek(w).replace(/ \d{4}$/, '')),
          datasets: [
            { label: RANGE, data: hi, borderColor: 'transparent', backgroundColor: ACCENT + '33', pointRadius: 0, spanGaps: true, fill: '+1', tension: 0.25 },
            { label: '_low', data: lo, borderColor: 'transparent', pointRadius: 0, spanGaps: true, fill: false, tension: 0.25 },
            { label: t('Forecast (middle estimate)'), data: mid, borderColor: ACCENT, backgroundColor: ACCENT, borderWidth: 2.5, borderDash: [6, 4],
              pointRadius: isHorizon.map(x => (x ? 4 : 0)), spanGaps: true, fill: false, tension: 0.25 },
            // Bridge a missing week or three, never a season with no trading.
            { label: t('Mandi price (weekly)'), data: histData, borderColor: BRAND, backgroundColor: BRAND, borderWidth: 2.5, pointRadius: 2, spanGaps: 4, fill: false, tension: 0.25 },
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          scales: {
            y: { beginAtZero: false, ticks: { callback: v => '₹' + v } },
            x: { grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 8, maxRotation: 0 } }
          },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 12, padding: 10, filter: l => !l.text.startsWith('_') } },
            tooltip: {
              filter: c => c.dataset.label !== '_low' && c.parsed.y != null && !(c.dataset.label === RANGE && !isHorizon[c.dataIndex]),
              callbacks: {
                label: c => c.dataset.label === RANGE
                  ? `${RANGE}: ${INR2(lo[c.dataIndex])} – ${INR2(hi[c.dataIndex])}`
                  : `${c.dataset.label}: ${INR2(c.parsed.y)}/kg`
              }
            }
          }
        }
      });
    } catch (err) { if (!priceUnavailable(out, err, e.target)) showError(out, err); }
  });

  /* ==========================================================
     TOOL 5: MSP vs Market
     ========================================================== */
  $('[data-form="msp"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="msp"]');
    showLoading(out);
    try {
      const f = formToObj(e.target);
      const r = await api(`/api/msp-vs-market/${f.region_id}/${f.crop_id}`);
      const gap = r.mandi_msp_gap_pct || 0;
      const cls = r.mandi_above_msp ? 'chip--green' : 'chip--red';

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi"><div class="kpi__lbl">MSP ${NUM(`(${escHtml(r.msp_year)})`)}</div>
            <div class="kpi__val">${TT(r.msp_inr_per_kg, INR2(r.msp_inr_per_kg))}<span style="font-size:.5em">/kg</span></div></div>
          <div class="kpi kpi--info"><div class="kpi__lbl">Current mandi</div>
            <div class="kpi__val">${TT(r.current_mandi_price, INR2(r.current_mandi_price))}<span style="font-size:.5em">/kg</span></div>
            <div class="kpi__sub"><span class="chip ${cls}">${NUM(`${r.mandi_above_msp ? '+' : ''}${FIX(gap, 1)}%`)} ${text('vs MSP')}</span></div></div>
          <div class="kpi"><div class="kpi__lbl">6-month avg</div>
            <div class="kpi__val">${TT(r.avg_mandi_6m, INR2(r.avg_mandi_6m))}<span style="font-size:.5em">/kg</span></div></div>
        </div>
        <div class="chart-box">
          <div class="chart-box__title">Price comparison</div>
          <canvas data-chart="msp-bar"></canvas>
        </div>
        <div class="alert alert--${r.mandi_above_msp ? 'green' : 'gold'}">
          <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          <div class="alert__body"><strong>Recommendation</strong><p>${text(r.recommendation || '')}</p></div>
        </div>`;

      makeChart($('[data-chart="msp-bar"]'), {
        type: 'bar',
        data: {
          labels: ['MSP', t('6-month avg'), t('Current mandi')],
          datasets: [{
            data: [r.msp_inr_per_kg, r.avg_mandi_6m, r.current_mandi_price],
            backgroundColor: [CLAY, SKY, BRAND], borderRadius: 8, borderSkipped: false
          }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          scales: { x: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + v } }, y: { grid: { display: false } } },
          plugins: { legend: { display: false } }
        }
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 6: Sell advice -- sell now or hold, net of storage and interest
     /api/v1/districts/{id}/sell-advice holds only when the middle estimate
     beats selling now after carrying costs; the low end of each range is
     shown beside it so the farmer sees what holding risks.
     ========================================================== */
  $('[data-form="sell"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="sell"]');
    showLoading(out);
    const f = formToObj(e.target);
    const ref = takeRef(e.target, f);
    if (!ref) delete e.target.dataset.refShown;
    try {
      const qs = new URLSearchParams({
        crop_id: f.crop_id,
        quantity_kg: String(parseFloat(f.quantity_kg) || 1000),
        storage_inr_kg_month: String(Math.max(0, parseFloat(f.storage_inr_kg_month) || 0)),
        interest_pct_year: String(Math.max(0, parseFloat(f.interest_pct_year) || 0)),
      });
      const r = await api(`/api/v1/districts/${encodeURIComponent(f.region_id)}/sell-advice?${qs}`);
      const opts = r.options || [];
      const now = opts.find(o => o.action === 'sell_now') || opts[0];
      if (!now) throw new HttpError(404, 'no options');
      const holds = opts.filter(o => o.action !== 'sell_now');
      const best = opts.find(o => o.action === r.recommendation) || now;
      const hold = best !== now;
      const qty = r.assumptions ? r.assumptions.quantity_kg : parseFloat(f.quantity_kg);
      const weeksLbl = w => `${NUM(w)} ${w === 1 ? text('week') : text('weeks')}`;
      const vsNow = n => {
        const d = n - now.net_inr;
        return NUM(`${d >= 0 ? '+' : '−'}${INR(Math.abs(d))}`);
      };
      // Of the hold options, the one whose low end is best: what a cautious
      // farmer would compare against selling now.
      const safest = holds.slice().sort((a, b) => b.low_net_inr - a.low_net_inr)[0];

      out.innerHTML = `
        ${refNotice(ref)}
        ${staleNotice(r.freshness)}
        <div class="kpi-grid">
          <div class="kpi ${hold ? 'kpi--warn' : 'kpi--good'}"><div class="kpi__lbl">${text('Advice')}</div>
            <div class="kpi__val" style="font-size:1.3rem;">${hold ? `${text('Hold')} ${weeksLbl(best.weeks)}` : text('Sell now')}</div>
            <div class="kpi__sub">${NUM(qty.toLocaleString('en-IN'))} kg · ${NUM(escHtml(cropLabel(f.crop_id)))}</div></div>
          <div class="kpi"><div class="kpi__lbl">${text('If you sell now')}</div>
            <div class="kpi__val">${TT(now.net_inr, INR(now.net_inr))}</div>
            <div class="kpi__sub">${NUM(INR2(now.price_inr_kg))}/kg · ${text('week of')} ${NUM(fmtWeek(r.origin_week))}</div></div>
          ${hold ? `
          <div class="kpi kpi--info"><div class="kpi__lbl">${text('Hold')} ${weeksLbl(best.weeks)}: ${text('middle estimate')}</div>
            <div class="kpi__val">${TT(best.net_inr, INR(best.net_inr))}</div>
            <div class="kpi__sub">${vsNow(best.net_inr)} ${text('vs selling now, after storage and interest')}</div></div>
          <div class="kpi ${best.low_net_inr < now.net_inr ? 'kpi--bad' : 'kpi--good'}"><div class="kpi__lbl">${text('If prices fall')}</div>
            <div class="kpi__val">${TT(best.low_net_inr, INR(best.low_net_inr))}</div>
            <div class="kpi__sub">${vsNow(best.low_net_inr)} ${text('vs selling now (low end of the range)')}</div></div>`
          : safest ? `
          <div class="kpi"><div class="kpi__lbl">${text('Safest hold')} · ${weeksLbl(safest.weeks)}</div>
            <div class="kpi__val">${TT(safest.net_inr, INR(safest.net_inr))}</div>
            <div class="kpi__sub">${text('If prices fall:')} ${NUM(INR(safest.low_net_inr))} (${vsNow(safest.low_net_inr)})</div></div>` : ''}
        </div>

        ${r.storage_limited ? `
        <div class="alert alert--gold">${INFO_ICO}
          <div class="alert__body"><strong>${r.max_storage_weeks === 0
            ? text('Must be sold within days of harvest; holding is not an option.')
            : `${text('Keeps without cold storage:')} ${weeksLbl(r.max_storage_weeks)}`}</strong>
            <p>${text('Longer holds are not shown: the price forecast says nothing about produce that has spoiled.')}</p></div>
        </div>` : ''}

        <div class="alert ${hold ? 'alert--gold' : 'alert--green'}">${INFO_ICO}
          <div class="alert__body"><strong>${hold ? `${text('Holding')} ${weeksLbl(best.weeks)} ${text('looks better on the middle estimate')}` : text('Selling now looks best')}</strong>
            <p>${hold
              ? `${text('After storage and interest you would expect')} ${NUM(INR(best.net_inr - now.net_inr))} ${text('more than selling now.')}
                 ${best.low_net_inr < now.net_inr
                   ? `${text('But if prices land at the low end of the range you would get')} ${NUM(INR(now.net_inr - best.low_net_inr))} ${text('less. Hold only if you can carry that loss.')}`
                   : text('Even the low end of the range beats selling now.')}`
              : text('No holding period beats today’s price on the middle estimate, once storage and interest are paid.')}</p></div>
        </div>

        <div class="chart-box">
          <div class="chart-box__title">${text('What you would take home')} · ${NUM(qty.toLocaleString('en-IN'))} kg</div>
          <canvas data-chart="sell-range"></canvas>
          <p class="mm-chart-note">${text('Bar: 8 in 10 past forecasts landed in this range. Dot: middle estimate.')}</p>
        </div>

        <h4 class="mm-subhead">${text('Every option')}</h4>
        ${opts.map(o => {
          const isNow = o === now;
          const m = isNow ? null : fcMethod(o.method);
          return `<div class="list-row${o === best ? ' list-row--pick' : ''}">
            <div class="list-row__bullet" aria-hidden="true">${NUM(o.weeks)}</div>
            <div class="list-row__name">${isNow ? text('Sell now') : `${text('Hold')} ${weeksLbl(o.weeks)}`}
              <small>${NUM(`${INR2(o.price_inr_kg)}/kg`)}${isNow ? '' : ` · ${text('storage + interest')} ${NUM(`${INR2(o.carry_cost_inr_kg)}/kg`)}`}</small>
              ${m ? `<small><span class="chip ${m.chip}" style="margin-top:4px;">${m.label}</span></small>` : ''}</div>
            <div class="list-row__val">${INR(o.net_inr)}${isNow ? '' : `<small>${text('If prices fall:')} ${NUM(INR(o.low_net_inr))}</small>`}</div>
          </div>`;
        }).join('')}
        <p class="mm-basis">${text('Assumes')} ${NUM(INR2(r.assumptions ? r.assumptions.storage_inr_kg_month : f.storage_inr_kg_month))}${text('/kg a month for storage and')} ${NUM(`${FIX(r.assumptions ? r.assumptions.interest_pct_year : f.interest_pct_year, 1)}%`)} ${text('a year interest on the money you wait for.')}</p>`;

      const labels = opts.map(o => (o === now ? t('Now') : `${o.weeks} ${(o.weeks === 1 ? t('wk') : t('wks'))}`));
      makeChart($('[data-chart="sell-range"]'), {
        type: 'bar',
        data: {
          labels,
          datasets: [
            { type: 'line', label: t('Middle estimate'), data: opts.map(o => o.net_inr), showLine: false,
              pointRadius: 6, pointHoverRadius: 7, pointBackgroundColor: opts.map(o => (o === best ? BRAND_D : INK)), pointBorderColor: '#fff', pointBorderWidth: 2 },
            { label: t('80% range'), data: opts.map(o => [o.low_net_inr, o.high_net_inr === o.low_net_inr ? o.low_net_inr + 1 : o.high_net_inr]),
              backgroundColor: opts.map(o => (o === best ? BRAND + '55' : ACCENT + '44')), borderRadius: 6, borderSkipped: false, barPercentage: 0.55 },
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          scales: {
            y: { beginAtZero: false, ticks: { callback: v => '₹' + (Math.abs(v) >= 1e5 ? FIX(v / 1e5, 1) + 'L' : FIX(v / 1000, 0) + 'K') } },
            x: { grid: { display: false } }
          },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 12, padding: 10, usePointStyle: true } },
            tooltip: { callbacks: { label: c => {
              const o = opts[c.dataIndex];
              return c.datasetIndex === 0 ? `${c.dataset.label}: ${INR(o.net_inr)}` : `${c.dataset.label}: ${INR(o.low_net_inr)} – ${INR(o.high_net_inr)}`;
            } } }
          }
        }
      });
    } catch (err) { if (!priceUnavailable(out, err, e.target)) showError(out, err); }
  });

  /* ==========================================================
     TOOL 7: Arbitrage — cheapest_market / costliest_market / opportunities
     ========================================================== */
  $('[data-form="arbitrage"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="arbitrage"]');
    showLoading(out);
    try {
      const f = formToObj(e.target);
      // rf-honesty: nearby mandis only, net of freight and mandi charges, gaps
      // too big to be the same grade flagged, and the age of the prices said
      // up front (engine/features.py cross_mandi_arbitrage).
      const prof = (window.MM && window.MM.profile && window.MM.profile.get && window.MM.profile.get()) || {};
      const arbQs = new URLSearchParams({ max_distance_km: 300 });
      // The farm's own district first: pairs that start where the farmer sells.
      const farmRegion = prof.region_id || (savedFarm && savedFarm.region_id);
      if (farmRegion) arbQs.set('region_id', farmRegion);
      const r = await api(`/api/arbitrage/${encodeURIComponent(f.crop_id)}?${arbQs}`);
      const opps = r.opportunities || [];
      const mine = prof.region_id ? opps.filter(o => o.buy_region === prof.region_id) : [];
      const real = opps.filter(o => !o.likely_grade_mismatch);
      const grade = opps.filter(o => o.likely_grade_mismatch);
      const best = real.find(o => o.net_margin_inr_per_kg > 0) || null;
      const A = r.assumptions || {};

      if (r.message && !opps.length) {
        out.innerHTML = `<div class="alert alert--gold"><svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          <div class="alert__body"><strong>${text('Not enough mandi data for this crop')}</strong><p>${text('Need at least 2 mandis quoting this crop in the same month for arbitrage analysis.')}</p></div></div>`;
        return;
      }

      const staleBanner = r.stale ? `
        <div class="alert alert--red" role="alert">${INFO_ICO}
          <div class="alert__body"><strong>${text('These prices are old.')}</strong>
            <p>${text('Prices are from')} ${NUM(escHtml(costMonth(r.data_through)))}${r.data_age_days != null ? ` (${NUM(r.data_age_days)} ${text('days ago')})` : ''}.</p>
            <p>${text("Today's gap may be different: check both mandis' current price before moving any produce.")}</p></div>
        </div>` : '';

      const oppRow = op => `
          <div class="alert ${op.likely_grade_mismatch ? 'alert--gold' : (op.net_margin_inr_per_kg > 0 ? 'alert--green' : '')}">
            <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 17l10-10M17 7v10h-10"/></svg>
            <div class="alert__body">
              <strong>${NUM(escHtml(op.buy_market))} → ${NUM(escHtml(op.sell_market))}</strong>
              <p>${NUM(INR2(op.buy_price) + '/kg')} → ${NUM(INR2(op.sell_price) + '/kg')} · ${NUM(op.distance_km + ' km')} · ${text('Gross gap')} ${NUM(`${INR2(op.price_gap_per_kg)} (${FIX(op.gap_pct, 1)}%)`)}</p>
              <p>${text('Freight')} ${NUM(INR2(op.freight_inr_per_kg))} · ${text('Handling')} ${NUM(INR2(op.handling_inr_per_kg))} · ${text('Mandi charges')} ${NUM(INR2(op.market_charges_inr_per_kg))} → ${text('Net')}
                <span class="chip ${op.net_margin_inr_per_kg > 0 ? 'chip--green' : 'chip--red'}">${NUM(`${op.net_margin_inr_per_kg > 0 ? '+' : ''}${INR2(op.net_margin_inr_per_kg)}/kg`)}</span></p>
              ${op.likely_grade_mismatch ? `<p><strong>${text('Likely a different grade or variety, not an opportunity.')}</strong> ${text('Gaps above 30% between mandis in the same month usually mean the two are quoting different qualities.')}</p>` : ''}
            </div></div>`;

      out.innerHTML = `
        ${staleBanner}
        <div class="kpi-grid">
          <div class="kpi ${best ? 'kpi--good' : 'kpi--warn'}"><div class="kpi__lbl">${text('Best net gain nearby')}</div>
            <div class="kpi__val" style="font-size:1.1rem;">${best ? NUM(`${INR2(best.net_margin_inr_per_kg)}/kg`) : text('None')}</div>
            <div class="kpi__sub">${best ? `${NUM(escHtml(best.buy_market))} → ${NUM(escHtml(best.sell_market))}` : text('No same-grade gap pays for the trip')}</div></div>
          <div class="kpi"><div class="kpi__lbl">${text('Highest price, any distance')}</div>
            <div class="kpi__val" style="font-size:1.1rem;">${NUM(escHtml((r.costliest_market || {}).market || '—'))}</div>
            <div class="kpi__sub">${NUM(INR2((r.costliest_market || {}).price || 0) + '/kg')}</div></div>
          <div class="kpi"><div class="kpi__lbl">${text('Lowest price, any distance')}</div>
            <div class="kpi__val" style="font-size:1.1rem;">${NUM(escHtml((r.cheapest_market || {}).market || '—'))}</div>
            <div class="kpi__sub">${NUM(INR2((r.cheapest_market || {}).price || 0) + '/kg')}</div></div>
          <div class="kpi kpi--info"><div class="kpi__lbl">${text('Mandis compared')}</div>
            <div class="kpi__val">${NUM(r.regions_compared)}</div>
            <div class="kpi__sub">${text('Prices from')} ${NUM(escHtml(costMonth(r.data_through || r.as_of)))}</div></div>
        </div>

        ${mine.length ? `<p class="mm-basis">${text('Pairs starting in your district are listed first.')}</p>` : ''}
        <h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">${text('Nearby mandis, after costs')} (${NUM(`≤ ${FIX(r.max_distance_km, 0)} km`)})</h4>
        ${real.length ? [...mine.filter(o => !o.likely_grade_mismatch), ...real.filter(o => !mine.includes(o))].map(oppRow).join('')
          : `<p class="mm-basis">${text('No two mandis within this distance quote this crop in the same month.')}</p>`}
        ${grade.length ? `<h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">${text('Gaps too big to be the same grade')}</h4>${grade.map(oppRow).join('')}` : ''}

        <div class="alert"><div class="alert__body" style="font-size:.82rem;">
          <p>${text('Net gain takes off freight, handling and mandi charges. These are assumptions, not quotes:')}</p>
          <ul style="margin:6px 0 0 16px;padding:0;">
            <li>${text('Freight')}: ${NUM(`₹${FIX(A.freight_inr_per_quintal_km, 2)}`)} ${text('per quintal per km of road (₹4 per tonne-km, the upper half of quoted full-truck rates)')}</li>
            <li>${text('Distance: straight line between district centres × 1.3')}</li>
            <li>${text('Handling')}: ${NUM(INR2(A.handling_inr_per_kg) + '/kg')}</li>
            <li>${text('Mandi charges')}: ${NUM(`${FIX(A.market_charges_pct, 0)}%`)} ${text('of the sale price (market fee and commission agent)')}</li>
          </ul>
          <p>${text('A part load or a tractor-trolley costs more than a full truck, so the real gain is usually smaller.')}</p>
          ${r.pairs_beyond_radius ? `<p>${NUM(r.pairs_beyond_radius)} ${text('pairs further apart are not shown.')}</p>` : ''}
        </div></div>`;
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 8: Crop calendar — calendar is a DICT of named activities
     ========================================================== */
  $('[data-form="calendar"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="calendar"]');
    showLoading(out);
    try {
      const f = formToObj(e.target);
      const r = await api(`/api/crop-calendar/${f.crop_id}?season=${f.season}`);
      const cal = r.calendar || null;
      if (!cal) {
        out.innerHTML = `<div class="alert alert--gold"><svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          <div class="alert__body"><strong>${text('No calendar data yet for this crop')}</strong><p>${cropText(f.crop_id)} · ${text('Calendar data for this crop is not ready yet. Meanwhile, the irrigation schedule shows the season week by week.')} <a href="#" data-goto-tool="irrigation" style="color:var(--brand);font-weight:600;">${text('Open the irrigation schedule')}</a></p></div></div>`;
        return;
      }
      const LABELS = {
        nursery: 'Nursery preparation', land_preparation: 'Land preparation',
        sowing: 'Sowing', sowing_transplant: 'Sowing / transplanting', sowing_window: 'Sowing window',
        first_fertilizer: 'First fertilizer', second_fertilizer: 'Second fertilizer', third_fertilizer: 'Third fertilizer',
        basal_fertilizer: 'Basal fertilizer', top_dress_fertilizer: 'Top-dress fertilizer',
        critical_irrigation: 'Critical irrigation', pest_watch: 'Pest watch',
        flowering: 'Flowering', harvest_window: 'Harvest window', harvest: 'Harvest',
        duration_days: 'Total duration'
      };
      const entries = Object.entries(cal).filter(([k, v]) => k !== 'duration_days' && v);

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--info"><div class="kpi__lbl">Duration</div>
            <div class="kpi__val">${NUM(cal.duration_days || '—')} <span style="font-size:.5em">${text('days')}</span></div></div>
          <div class="kpi"><div class="kpi__lbl">Sowing</div>
            <div class="kpi__val" style="font-size:1.05rem;">${NUM(localMonths(cal.sowing_transplant || cal.sowing_window || cal.sowing || '—'))}</div></div>
          <div class="kpi kpi--good"><div class="kpi__lbl">Harvest</div>
            <div class="kpi__val" style="font-size:1.05rem;">${NUM(localMonths(cal.harvest_window || cal.harvest || '—'))}</div></div>
        </div>
        <div class="timeline">
          ${entries.map(([k, v]) => `
            <div class="timeline__item">
              <div class="timeline__date">${text(LABELS[k] || titleCase(k))}</div>
              <div class="timeline__title">${/^[A-Z][a-z]{2} \d/.test(String(v)) ? NUM(localMonths(v)) : escHtml(v)}</div>
            </div>`).join('')}
        </div>`;
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 9: Irrigation — weekly_schedule[], priority field
     ========================================================== */
  // The sowing date shipped as 15 Jun 2025, so the schedule planned a
  // season already over. Default to this season's usual start instead
  // (the current one while sowing is under way, else the next), unless the
  // visitor has picked a date.
  (function defaultSowingDate() {
    const input = $('[data-form="irrigation"] [name="sowing_date"]');
    if (!input) return;
    const START = { kharif: [5, 15], rabi: [10, 1], zaid: [2, 1] }; // [month index, day]
    let touched = false;
    input.addEventListener('input', () => { touched = true; });
    const apply = () => {
      if (touched) return;
      const season = (window.MM?.profile?.get?.() || {}).season || 'kharif';
      const [m, d] = START[season] || START.kharif;
      const today = new Date();
      let start = new Date(today.getFullYear(), m, d);
      if (today - start > 60 * 864e5) start = new Date(today.getFullYear() + 1, m, d);
      const pad = n => String(n).padStart(2, '0');
      input.value = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    };
    apply();
    document.addEventListener('mm:profile-changed', apply);
  })();

  $('[data-form="irrigation"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="irrigation"]');
    showLoading(out);
    try {
      const f = formToObj(e.target);
      const q = new URLSearchParams({ sowing_date: f.sowing_date, rainfall_mm: f.rainfall_mm, irrigation_level: f.irrigation_level }).toString();
      const r = await api(`/api/irrigation?crop_id=${f.crop_id}&${q}`);
      const schedule = r.weekly_schedule || [];
      const criticalCount = schedule.filter(s => (s.priority || '').toLowerCase() === 'high').length;

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--info"><div class="kpi__lbl">Total water need</div>
            <div class="kpi__val">${NUM(Math.round(r.total_water_requirement_mm || 0))} <span style="font-size:.5em">mm</span></div></div>
          <div class="kpi"><div class="kpi__lbl">Rainfall</div>
            <div class="kpi__val">${Math.round(r.total_seasonal_rainfall_mm || 0)} <span style="font-size:.5em">mm</span></div></div>
          <div class="kpi kpi--good"><div class="kpi__lbl">Irrigation needed</div>
            <div class="kpi__val">${Math.round(r.total_irrigation_needed_mm || 0)} <span style="font-size:.5em">mm</span></div></div>
          <div class="kpi kpi--warn"><div class="kpi__lbl">Critical weeks</div>
            <div class="kpi__val">${criticalCount}<span style="font-size:.5em;color:var(--ink-faint)">/${schedule.length}</span></div></div>
        </div>

        ${r.reasons ? `
        <div class="alert alert--green" style="margin-top: 16px; border:1px solid color-mix(in srgb, var(--brand) 35%, transparent); background: var(--brand-soft);">
          <div class="alert__body" style="color: var(--brand-deep);">
            <strong>Why this much water:</strong>
            <ul style="margin: 8px 0 0 16px; padding: 0;">
              ${irrigationReasons(r).map(reason => `<li style="margin-bottom: 2px; font-size: 0.85rem; list-style-type: disc;">${reason}</li>`).join('')}
            </ul>
          </div>
        </div>
        ` : ''}

        <div class="chart-box">
          <div class="chart-box__title">Water need vs rainfall · week by week</div>
          <canvas data-chart="irr-bar"></canvas>
        </div>

        <h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">Weekly schedule</h4>
        ${schedule.map(s => {
        const high = (s.priority || '').toLowerCase() === 'high';
        return `<div class="list-row" style="${high ? 'background:var(--accent-soft);' : ''}">
            <div class="list-row__bullet" style="background:${high ? 'var(--accent)' : 'var(--sky)'};">${s.week}</div>
            <div class="list-row__name">${text('Week')} ${NUM(s.week)} · ${text(s.growth_stage || '')}
              <small>${NUM(localMonths(s.date_range))} · ${text('Need')} ${NUM(Math.round(s.water_need_mm) + ' mm')} · ${text('Rain')} ${NUM(Math.round(s.expected_rainfall_mm) + ' mm')}</small></div>
            <div class="list-row__val">${NUM(Math.round(s.irrigation_required_mm) + ' mm')}<small>${text(titleCase(s.priority || ''))}</small></div>
          </div>`;
      }).join('')}`;

      makeChart($('[data-chart="irr-bar"]'), {
        type: 'bar',
        data: {
          labels: schedule.map(s => String(s.week)),
          datasets: [
            { label: t('Water need'), data: schedule.map(s => s.water_need_mm), backgroundColor: BRAND, borderRadius: 4 },
            { label: t('Rainfall'), data: schedule.map(s => s.expected_rainfall_mm), backgroundColor: SKY, borderRadius: 4 },
            { label: t('Irrigation required'), data: schedule.map(s => s.irrigation_required_mm), backgroundColor: ACCENT, borderRadius: 4 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => v + 'mm' } }, x: { grid: { display: false } } },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, padding: 10 } } }
        }
      });
    } catch (err) { showError(out, err); }
  });

  // The backend's reasons embed numbers in English sentences ("The crop
  // requires 1200.0mm of water…"), which no catalog key can match. Build
  // the numeric lines here from the response's own totals; the advice line
  // (no numbers) is a fixed sentence the catalog translates.
  function irrigationReasons(r) {
    const mm = v => NUM(Math.round(Number(v) || 0) + ' mm');
    const lines = [
      `${text('Water the crop needs this season:')} ${mm(r.total_water_requirement_mm)}`,
      `${text('Rain expected this season:')} ${mm(r.total_seasonal_rainfall_mm)}`,
      `${text('Water to give by irrigation:')} ${mm(r.total_irrigation_needed_mm)}`,
    ];
    (r.reasons || []).filter(s => !/\d/.test(s)).forEach(s => lines.push(text(s)));
    return lines;
  }

  /* ==========================================================
     TOOL 10: Fertilizer — deficit_npk dict, recommendations[]
     ========================================================== */
  $('[data-form="fertilizer"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="fertilizer"]');
    showLoading(out);
    try {
      const f = formToObj(e.target);
      const r = await api(`/api/fertilizer?crop_id=${f.crop_id}&n_kg_per_acre=${f.n}&p_kg_per_acre=${f.p}&k_kg_per_acre=${f.k}`);
      const def = r.deficit_npk || {};
      const recs = r.recommendations || [];
      const deficitN = def.n_kg_per_acre ?? def.n ?? 0;
      const deficitP = def.p_kg_per_acre ?? def.p ?? 0;
      const deficitK = def.k_kg_per_acre ?? def.k ?? 0;

      out.innerHTML = `
        <div class="kpi-grid">
          ${[['N', deficitN], ['P', deficitP], ['K', deficitK]].map(([k, gap]) => {
        // Backend convention: gap > 0 means the soil is SHORT by `gap` kg/ac (deficit);
        // gap <= 0 means the soil already meets or exceeds the crop requirement.
        const deficit = gap > 0;
        const mag = Math.round(Math.abs(gap));
        return `<div class="kpi ${deficit ? 'kpi--warn' : 'kpi--good'}">
              <div class="kpi__lbl">${text(`${k} ${deficit ? 'deficit' : 'status'}`)}</div>
              <div class="kpi__val">${TT(gap, (deficit ? '−' : '+') + mag)} <span style="font-size:.5em">kg/ac</span></div>
              <div class="kpi__sub">${deficit ? `${text('Needs')} ${NUM(mag + ' kg/ac')}` : text('Sufficient')}</div>
            </div>`;
      }).join('')}
          <div class="kpi kpi--info"><div class="kpi__lbl">Total cost</div>
            <div class="kpi__val">${INR(r.total_fertilizer_cost_per_acre)}</div>
            <div class="kpi__sub">${text('per acre')}</div></div>
        </div>

        ${r.reasons ? `
        <div class="alert alert--green" style="margin-top: 16px; border:1px solid color-mix(in srgb, var(--brand) 35%, transparent); background: var(--brand-soft);">
          <div class="alert__body" style="color: var(--brand-deep);">
            <strong>How and when to apply:</strong>
            <ul style="margin: 8px 0 0 16px; padding: 0;">
              ${r.reasons.map(reason => `<li style="margin-bottom: 2px; font-size: 0.85rem; list-style-type: disc;">${text(reason)}</li>`).join('')}
            </ul>
          </div>
        </div>
        ` : ''}

        ${recs.length ? `<div class="chart-box">
          <div class="chart-box__title">Fertilizer cost breakdown</div>
          <canvas data-chart="fert-doughnut"></canvas>
        </div>` : ''}

        <h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">Application plan</h4>
        ${recs.length ? recs.map(f => `
          <div class="list-row">
            <div class="list-row__bullet">✓</div>
            <div class="list-row__name">${text(f.fertilizer)} <span class="chip">${NUM(escHtml(f.grade))}</span>
              <small>${NUM(escHtml(f.nutrient_supplied))} · ${/\d/.test(f.application_timing || '') ? NUM(escHtml(f.application_timing)) : text(f.application_timing || '')}</small></div>
            <div class="list-row__val">${NUM(Math.round(f.quantity_kg_per_acre) + ' kg')}<small>${INR(f.cost_inr)}/ac</small></div>
          </div>`).join('') : '<div class="alert alert--green"><svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg><div class="alert__body"><strong>Soil is balanced</strong><p>No major fertilizer needed.</p></div></div>'}

        <div class="alert"><div class="alert__body"><p style="font-size:.82rem;">${text(r.note || '')}</p></div></div>`;

      if (recs.length) {
        makeChart($('[data-chart="fert-doughnut"]'), {
          type: 'doughnut',
          data: {
            labels: recs.map(f => t(f.fertilizer).split(' (')[0]),
            datasets: [{ data: recs.map(f => f.cost_inr), backgroundColor: [BRAND, ACCENT, SKY, CLAY, '#7ca894'], borderWidth: 2, borderColor: '#fff' }]
          },
          options: {
            responsive: true, maintainAspectRatio: false, cutout: '62%',
            plugins: { legend: { position: 'right', labels: { boxWidth: 12, padding: 8 } }, tooltip: { callbacks: { label: c => c.label + ': ' + INR(c.parsed) + '/ac' } } }
          }
        });
      }
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 11: Pest alerts — alerts[] with pest_disease/risk_level/severity
     ========================================================== */
  $('[data-form="pest"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="pest"]');
    showLoading(out);
    try {
      const f = formToObj(e.target);
      const r = await api(`/api/pest-alerts/${f.crop_id}?avg_temp_c=${f.avg_temp_c}&rainfall_mm=${f.rainfall_mm}`);
      const alerts = r.alerts || [];
      const esc = escHtml;

      if (!alerts.length) {
        out.innerHTML = `<div class="alert alert--green">
          <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg>
          <div class="alert__body"><strong>No active pest risk</strong><p>${text("This weather doesn't trigger any known pest rule for this crop.")} ${NUM(`${escHtml(f.avg_temp_c)}°C · ${escHtml(f.rainfall_mm)} mm`)} · ${cropText(f.crop_id)}</p></div></div>`;
        return;
      }

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--warn"><div class="kpi__lbl">Total alerts</div>
            <div class="kpi__val">${r.total_alerts || alerts.length}</div></div>
          <div class="kpi kpi--${r.high_risk_count > 0 ? 'warn' : 'good'}"><div class="kpi__lbl">High risk</div>
            <div class="kpi__val">${r.high_risk_count || 0}</div></div>
          <div class="kpi"><div class="kpi__lbl">Conditions</div>
            <div class="kpi__val" style="font-size:1.1rem;">${r.temperature_c}°C · ${r.rainfall_mm}mm</div></div>
        </div>

        ${alerts.map(a => {
        const sev = (a.severity || a.risk_level || '').toLowerCase();
        const cls = sev.includes('high') ? 'alert--red' : sev.includes('moderate') || sev.includes('medium') ? 'alert--gold' : 'alert--green';
        const chipCls = cls === 'alert--red' ? 'chip--red' : cls === 'alert--gold' ? 'chip--gold' : 'chip--green';
        return `<div class="alert ${cls}">
            <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"/></svg>
            <div class="alert__body">
              <strong>${text(a.pest_disease || '')} <span class="chip ${chipCls}">${text(titleCase(String(a.risk_level || a.severity || '').toLowerCase()))}</span></strong>
              <p>${esc(a.description || '')}</p>
              <p style="font-size:.82rem;margin-top:4px;color:var(--ink-faint);"><strong>Trigger:</strong> ${esc(a.trigger || '')} · <strong>Now:</strong> ${esc(a.current_conditions || '')}</p>
              ${a.management || a.treatment ? `<p style="margin-top:6px;"><strong>Action:</strong> ${esc(a.management || a.treatment)}</p>` : ''}
            </div></div>`;
      }).join('')}`;
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 12: Loan — debt_service_coverage_ratio, kcc_note
     ========================================================== */
  $('[data-form="loan"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="loan"]');
    showLoading(out);
    try {
      const f = formToObj(e.target);
      const body = {
        total_cost: +f.total_cost, expected_profit: +f.expected_profit,
        loan_amount: +f.loan_amount, interest_rate_annual: +f.interest_rate_annual,
        tenure_months: +f.tenure_months
      };
      const r = await api('/api/loan-calculator', { method: 'POST', body: JSON.stringify(body) });
      const v = (r.verdict || '').toLowerCase();
      const cls = v.includes('safe') ? 'kpi--good' : v.includes('moderate') ? 'kpi--warn' : 'kpi--info';
      const dscr = r.debt_service_coverage_ratio || 0;
      // "SAFE — Crop revenue comfortably covers…": a one-word verdict for the
      // tile and the sentence after it, each a catalog key of its own.
      const [verdictHead, ...verdictRest] = String(r.verdict || '').split('—');
      const verdictBody = verdictRest.join('—').trim();

      // Build repayment schedule (principal + interest over tenure)
      const n = r.tenure_months, P = r.loan_amount, emi = r.emi;
      const monthlyRate = (r.interest_rate_annual_pct || 0) / 12 / 100;
      let balance = P;
      const principalArr = [], interestArr = [], balanceArr = [];
      for (let i = 0; i < n; i++) {
        const int = balance * monthlyRate;
        const prin = emi - int;
        balance = Math.max(0, balance - prin);
        principalArr.push(prin); interestArr.push(int); balanceArr.push(balance);
      }

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi ${cls}"><div class="kpi__lbl">Verdict</div>
            <div class="kpi__val" style="font-size:1.1rem;">${verdictHead ? text(titleCase(verdictHead.toLowerCase())) : '—'}</div>
            <div class="kpi__sub">DSCR ${NUM(FIX(dscr, 2))}</div></div>
          <div class="kpi"><div class="kpi__lbl">Monthly EMI</div>
            <div class="kpi__val">${INR(r.emi)}</div></div>
          <div class="kpi"><div class="kpi__lbl">Total repayment</div>
            <div class="kpi__val">${INR(r.total_repayment)}</div></div>
          <div class="kpi kpi--warn"><div class="kpi__lbl">Total interest</div>
            <div class="kpi__val">${INR(r.total_interest)}</div></div>
          <div class="kpi kpi--good"><div class="kpi__lbl">Breakeven</div>
            <div class="kpi__val">${NUM(escHtml(r.breakeven_months))} <span style="font-size:.5em">${text('months')}</span></div></div>
        </div>

        <div class="chart-grid">
          <div class="chart-box">
            <div class="chart-box__title">Principal vs interest per month</div>
            <canvas data-chart="loan-stack"></canvas>
          </div>
          <div class="chart-box">
            <div class="chart-box__title">Outstanding balance</div>
            <canvas data-chart="loan-balance"></canvas>
          </div>
        </div>

        <div class="alert alert--${cls === 'kpi--good' ? 'green' : 'gold'}">
          <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>
          <div class="alert__body"><strong>${verdictHead ? text(titleCase(verdictHead.toLowerCase())) : ''}</strong><p>${text(verdictBody)}</p><p>${text(r.kcc_note || '')}</p></div>
        </div>`;

      const labels = Array.from({ length: n }, (_, i) => 'M' + (i + 1));
      makeChart($('[data-chart="loan-stack"]'), {
        type: 'bar',
        data: {
          labels,
          datasets: [
            { label: t('Principal'), data: principalArr, backgroundColor: BRAND, borderRadius: 4 },
            { label: t('Interest'), data: interestArr, backgroundColor: ACCENT, borderRadius: 4 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(1) + 'K' } } },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, padding: 10 } } }
        }
      });
      makeChart($('[data-chart="loan-balance"]'), {
        type: 'line',
        data: {
          labels,
          datasets: [{
            label: t('Outstanding balance'), data: balanceArr, borderColor: CLAY,
            backgroundColor: CLAY + '20', borderWidth: 2.5, tension: 0.3, fill: true, pointRadius: 0
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(0) + 'K' } }, x: { grid: { display: false } } },
          plugins: { legend: { display: false } }
        }
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 12b: Season ledger — localStorage only, no backend call.
     /api/expense/* used to do this server-side, keyed by a client-supplied
     farm_id with no auth (anyone could read/write anyone else's expenses),
     so it's disabled in backend/main.py until real tenant-scoped storage
     exists. Entries live in this browser, the same way the Farm Profile and
     the disease-scan log (mittimantra_disease_logs, below) already do.

     Every expense and harvest sale is tagged with the plot and season it
     belongs to, so several plots (FarmState) and several seasons each keep
     their own books, and the season closes the loop the planning tools
     open: what the plan expected vs. what was actually spent and earned.
     ========================================================== */
  const EXPENSE_KEY = 'mm_expenses';
  const HARVEST_KEY = 'mm_harvests';
  const EXPENSE_CATEGORY_LABELS = {
    seeds: 'Seeds', fertilizer: 'Fertilizer', pesticide: 'Pesticide',
    labor: 'Labor', irrigation: 'Irrigation', equipment: 'Equipment', other: 'Other'
  };

  // Which books are open: the active plot, and the season from the farm
  // profile. Rabi sown in Oct-Dec is harvested Jan-Apr, so a rabi entry made
  // before June belongs to the season that started the previous year.
  function ledgerScope() {
    const profile = (window.MM && window.MM.profile && window.MM.profile.get()) || {};
    const requested = new URLSearchParams(location.search).get('ledger_season');
    const historical = /^(kharif|rabi|zaid)-20\d{2}$/.test(requested || '') ? requested.split('-') : null;
    const season = historical ? historical[0] : (profile.season || 'kharif').toLowerCase();
    const now = new Date();
    const year = historical ? Number(historical[1]) : (season === 'rabi' && now.getMonth() < 5) ? now.getFullYear() - 1 : now.getFullYear();
    const plotId = (window.FarmState && window.FarmState.getActiveId && window.FarmState.getActiveId()) || 'default';
    return { plot_id: plotId, season_key: `${season}-${year}`, season, year };
  }
  function seasonLabel(sc) {
    const name = sc.season.charAt(0).toUpperCase() + sc.season.slice(1);
    return sc.season === 'rabi' ? `${name} ${sc.year}–${String(sc.year + 1).slice(2)}` : `${name} ${sc.year}`;
  }
  const inScope = (x, sc) => x.plot_id === sc.plot_id && x.season_key === sc.season_key;

  function readList(key) {
    try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; }
    catch (_) { return []; }
  }
  function writeList(key, list) {
    try { localStorage.setItem(key, JSON.stringify(list)); } catch (_) { }
  }
  // Entries logged before the ledger was scoped carry no plot/season, and
  // entries logged before any plot existed sit under 'default' (committing a
  // crop or drawing a farm creates the first plot). Adopt both into whichever
  // books are open the first time they're read, once, so nothing vanishes.
  function loadScoped(key) {
    const list = readList(key);
    const sc = ledgerScope();
    const orphan = x => !x.plot_id || !x.season_key || (x.plot_id === 'default' && sc.plot_id !== 'default');
    if (list.some(orphan)) {
      list.forEach(x => {
        if (!orphan(x)) return;
        if (!x.plot_id || x.plot_id === 'default') x.plot_id = sc.plot_id;
        x.season_key = x.season_key || sc.season_key;
      });
      writeList(key, list);
    }
    return list;
  }
  const loadAllExpenses = () => loadScoped(EXPENSE_KEY);
  const loadAllSales = () => loadScoped(HARVEST_KEY);
  const nextId = list => list.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1;

  function ledgerBudget() {
    const profile = (window.MM && window.MM.profile && window.MM.profile.get()) || {};
    const areaAcres = +(savedFarm && savedFarm.acres) || +profile.area_acres || 0;
    const perAcre = +profile.budget_per_acre || 0;
    return { areaAcres, perAcre, total: areaAcres * perAcre };
  }

  let ledgerSeq = 0;
  function renderExpenses() {
    const out = $('[data-out="expense"]');
    if (!out) return;
    const seq = ++ledgerSeq;
    const sc = ledgerScope();
    const byDateDesc = (a, b) => (b.date || '').localeCompare(a.date || '') || b.id - a.id;
    const expenses = loadAllExpenses().filter(x => inScope(x, sc)).sort(byDateDesc);
    const sales = loadAllSales().filter(x => inScope(x, sc)).sort(byDateDesc);
    const plotName = (savedFarm && savedFarm.name) || '';
    const scopeLine = `<p class="ledger__scope"><b>${escHtml(seasonLabel(sc))}</b>${plotName ? ' · ' + escHtml(plotName) : ''} — change the season or plot in the “My farm” bar to open other books.</p>`;

    if (!expenses.length && !sales.length) {
      const items = ['Total spend vs. your farm budget', 'Harvest sales and actual profit', 'Planned vs. actual for the season'];
      out.innerHTML = `${scopeLine}<div class="tool__empty">
           <div class="tool__empty__ico">${SPARK_SVG}</div>
           <div>
             <div class="tool__empty__label">What you'll get</div>
             <ul>${items.map(t => `<li>${CHECK_SVG}<span>${t}</span></li>`).join('')}</ul>
             <p class="tool__empty__hint">Add your first expense or harvest sale above.</p>
           </div>
         </div>`;
      return;
    }

    const spent = expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const revenue = sales.reduce((s, h) => s + (Number(h.qty_kg) || 0) * (Number(h.price_per_kg) || 0), 0);
    const soldKg = sales.reduce((s, h) => s + (Number(h.qty_kg) || 0), 0);
    const actual = revenue - spent;
    const budget = ledgerBudget();
    const variance = budget.total - spent;

    const byCategory = {};
    expenses.forEach(e => { byCategory[e.category] = (byCategory[e.category] || 0) + (Number(e.amount) || 0); });
    const catKeys = Object.keys(byCategory).sort((a, b) => byCategory[b] - byCategory[a]);

    const spentSub = budget.total
      ? (variance >= 0 ? `${INR(variance)} left of ${INR(budget.total)} budget` : `${INR(-variance)} over the ${INR(budget.total)} budget`)
      : `${expenses.length} ${expenses.length === 1 ? 'entry' : 'entries'}`;

    out.innerHTML = `
      ${scopeLine}
      <div class="kpi-grid">
        <div class="kpi ${budget.total && variance < 0 ? 'kpi--warn' : ''}"><div class="kpi__lbl">Total spent</div><div class="kpi__val">${INR(spent)}</div>
          <div class="kpi__sub">${spentSub}</div></div>
        <div class="kpi"><div class="kpi__lbl">Harvest sales</div><div class="kpi__val">${INR(revenue)}</div>
          <div class="kpi__sub">${soldKg ? Math.round(soldKg).toLocaleString('en-IN') + ' kg sold' : 'No sales recorded yet'}</div></div>
        <div class="kpi ${sales.length ? (actual >= 0 ? 'kpi--good' : 'kpi--bad') : ''}"><div class="kpi__lbl">${actual >= 0 ? 'Actual profit' : 'Actual loss'}</div>
          <div class="kpi__val">${sales.length ? INR(Math.abs(actual)) : '—'}</div>
          <div class="kpi__sub">${sales.length ? 'Sales minus spend so far' : 'Shows once you record a sale'}</div></div>
        <div class="kpi kpi--info" data-ledger-plan><div class="kpi__lbl">Planned profit</div>
          <div class="kpi__val">…</div><div class="kpi__sub">Checking your plan</div></div>
      </div>

      ${catKeys.length ? `<div class="chart-grid">
        <div class="chart-box">
          <div class="chart-box__title">Spend by category</div>
          <canvas data-chart="expense-cat"></canvas>
        </div>
      </div>` : ''}

      ${sales.map(h => `
        <div class="alert alert--green" data-harvest-row="${h.id}">
          <div class="alert__body">
            <strong>Sale — ${INR((Number(h.qty_kg) || 0) * (Number(h.price_per_kg) || 0))}</strong>
            <span>${escHtml(h.date || '')} · ${Number(h.qty_kg).toLocaleString('en-IN')} kg × ${INR2(h.price_per_kg)}/kg${h.note ? ' · ' + escHtml(h.note) : ''}</span>
          </div>
          <button type="button" class="btn btn-ghost" data-harvest-delete="${h.id}">Delete</button>
        </div>`).join('')}
      ${expenses.map(e => `
        <div class="alert" data-expense-row="${e.id}">
          <div class="alert__body">
            <strong>${escHtml(EXPENSE_CATEGORY_LABELS[e.category] || e.category)} — ${INR(e.amount)}</strong>
            <span>${escHtml(e.date || '')}${e.note ? ' · ' + escHtml(e.note) : ''}</span>
          </div>
          <button type="button" class="btn btn-ghost" data-expense-delete="${e.id}">Delete</button>
        </div>`).join('')}`;

    if (catKeys.length) makeChart($('[data-chart="expense-cat"]'), {
      type: 'bar',
      data: {
        labels: catKeys.map(k => EXPENSE_CATEGORY_LABELS[k] || k),
        datasets: [{ label: 'Spend', data: catKeys.map(k => byCategory[k]), backgroundColor: BRAND, borderRadius: 4 }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: { y: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(0) + 'K' } }, x: { grid: { display: false } } },
        plugins: { legend: { display: false } }
      }
    });

    fillPlannedProfit($('[data-ledger-plan]', out), sc, budget, sales.length ? actual : null, seq);
  }

  // The plan's number is what the recommender expected for the crop this
  // plot is committed to, at this farm's area and budget -- the same figure
  // My Farm shows. Without a committed crop there is no plan to compare with,
  // and the tile says so rather than picking one.
  async function fillPlannedProfit(tile, sc, budget, actual, seq) {
    if (!tile) return;
    const setTile = (val, sub) => {
      if (seq !== ledgerSeq) return;
      tile.querySelector('.kpi__val').innerHTML = val;
      tile.querySelector('.kpi__sub').innerHTML = sub;
    };
    const plan = window.MMSeason?.latest(window.FarmState?.load(), sc.season_key);
    if (!plan) { setTile('—', 'No original estimate saved. Create a season plan to start tracking.'); return; }
    const planned = plan.prediction.expected_profit;
    const gap = actual == null ? '' : ` · ${INR(actual - planned)} compared with the saved estimate`;
    setTile(INR(planned), `${escHtml(plan.crop_name)} · v${plan.version}${gap}`);
  }

  $('[data-form="expense"]')?.addEventListener('submit', e => {
    e.preventDefault();
    const f = formToObj(e.target);
    const amount = +f.amount;
    if (!f.category || !(amount > 0)) {
      window.MM?.toast?.('Pick a category and enter an amount above ₹0.', 3500);
      return;
    }
    const sc = ledgerScope();
    const entries = loadAllExpenses();
    entries.push({
      id: nextId(entries),
      plot_id: sc.plot_id,
      season_key: sc.season_key,
      category: f.category,
      amount: Math.round(amount * 100) / 100,
      date: f.date || new Date().toLocaleDateString('en-CA'),  // local YYYY-MM-DD
      note: (f.note || '').slice(0, 200)
    });
    writeList(EXPENSE_KEY, entries);
    e.target.reset();
    renderExpenses();
  });

  $('[data-form="harvest"]')?.addEventListener('submit', e => {
    e.preventDefault();
    const f = formToObj(e.target);
    const qty = +f.qty_kg, price = +f.price_per_kg;
    if (!(qty > 0) || !(price > 0)) {
      window.MM?.toast?.('Enter the quantity sold and the price per kg, both above 0.', 3500);
      return;
    }
    const sc = ledgerScope();
    const sales = loadAllSales();
    sales.push({
      id: nextId(sales),
      plot_id: sc.plot_id,
      season_key: sc.season_key,
      qty_kg: Math.round(qty * 100) / 100,
      price_per_kg: Math.round(price * 100) / 100,
      date: f.date || new Date().toLocaleDateString('en-CA'),
      note: (f.note || '').slice(0, 200)
    });
    writeList(HARVEST_KEY, sales);
    e.target.reset();
    renderExpenses();
  });

  $('[data-out="expense"]')?.addEventListener('click', e => {
    const exp = e.target.closest('[data-expense-delete]');
    if (exp) {
      writeList(EXPENSE_KEY, loadAllExpenses().filter(x => x.id !== (+exp.dataset.expenseDelete)));
      renderExpenses();
      return;
    }
    const sale = e.target.closest('[data-harvest-delete]');
    if (sale) {
      writeList(HARVEST_KEY, loadAllSales().filter(x => x.id !== (+sale.dataset.harvestDelete)));
      renderExpenses();
    }
  });

  // savedFarm is refreshed by the dashboard's own mm:plot-changed listener;
  // defer a tick so the ledger reads the new plot, not the previous one.
  const rerenderLedger = () => setTimeout(renderExpenses, 0);
  document.addEventListener('mm:plot-changed', rerenderLedger);
  document.addEventListener('mm:profile-changed', rerenderLedger);

  renderExpenses();

  /* ==========================================================
     TOOL 13: Govt schemes — eligible_schemes[]
     ========================================================== */
  $('[data-form="schemes"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="schemes"]');
    if (!out) return;
    showLoading(out);
    try {
      const f = formToObj(e.target);
      const q = new URLSearchParams({
        crop_id: f.crop_id || 'all',
        season: f.season || 'all',
        area_acres: f.area_acres || 3,
        region_id: 'all'
      }).toString();
      const r = await api(`/api/government-schemes?${q}`);
      const schemes = r.eligible_schemes || [];
      const esc = escHtml;
      if (!schemes.length) {
        out.innerHTML = `<div class="alert"><div class="alert__body"><strong>No matching schemes</strong><p>Try widening the filters.</p></div></div>`;
        return;
      }
      out.innerHTML = `
        <div style="margin-bottom:16px;"><span class="chip chip--green">${NUM(escHtml(r.total_matched))} ${text('eligible schemes')}</span></div>
        ${r.as_of ? `<p class="mm-asof"><span>Scheme details as of</span> ${esc(new Date(r.as_of + 'T00:00:00').toLocaleDateString(document.documentElement.lang === 'en' ? 'en-IN' : document.documentElement.lang + '-IN', { day: 'numeric', month: 'short', year: 'numeric' }))}. <span>Check the official site before you apply.</span></p>` : ''}
        ${schemes.map(s => `
          <div class="alert alert--green">
            <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M9 15l2 2 4-4"/></svg>
            <div class="alert__body">
              <strong>${text(s.scheme_name)} ${(s.benefit_type_label || s.benefit_type) ? `<span class="chip chip--gold">${text(s.benefit_type_label || s.benefit_type)}</span>` : ''}</strong>
              <p>${text(s.description || '')}</p>
              ${(s.benefit_label || s.benefit_value) ? `<p style="margin-top:4px;"><strong>Benefit:</strong> ${/^₹[\d,]+$/.test(String(s.benefit_label || s.benefit_value)) ? NUM(esc(s.benefit_label || s.benefit_value)) : text(s.benefit_label || s.benefit_value)}</p>` : ''}
              ${(s.url || s.application_url) ? `<p style="margin-top:6px;"><a href="${esc(s.url || s.application_url)}" target="_blank" rel="noopener" style="color:var(--brand);font-weight:600;">${text('Apply →')}</a></p>` : ''}
            </div></div>`).join('')}`;
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 15: Strategy templates
     ========================================================== */
  $('[data-form="templates"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="templates"]');
    if (!out) return;
    showLoading(out, 'Loading templates…');
    try {
      const profile = formToObj(e.target).profile;
      const url = profile ? `/api/strategy-templates?profile=${profile}` : '/api/strategy-templates';
      const list = await api(url);
      const esc = escHtml;
      if (!Array.isArray(list) || !list.length) {
        out.innerHTML = '<div class="alert"><div class="alert__body"><strong>No templates found.</strong></div></div>';
        return;
      }
      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--good"><div class="kpi__lbl">Templates</div>
            <div class="kpi__val">${NUM(list.length)}</div>
            <div class="kpi__sub">${text(({ small: 'Small / marginal', medium: 'Medium', large: 'Large' })[profile] || 'All profiles')}</div></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;">
          ${list.map(t => {
        const c = t.config || {};
        return `<div style="background:var(--bg-soft);padding:18px;border-radius:var(--r-md);display:flex;flex-direction:column;gap:10px;">
              <div>
                <div style="font-family:var(--font-display, 'Fraunces', Georgia, serif);font-size:1.15rem;font-weight:600;line-height:1.2;">${text(t.name || t.template_id)}</div>
              </div>
              <p style="font-size:.9rem;color:var(--ink-soft);margin:0;flex:1;">${text(t.description || '')}</p>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${c.crop_id ? `<span class="chip chip--green">${cropText(c.crop_id)}</span>` : ''}
                ${c.season ? `<span class="chip">${text(titleCase(c.season))}</span>` : ''}
                ${c.area_acres ? `<span class="chip">${NUM(escHtml(c.area_acres))} ${text('acres')}</span>` : ''}
                ${c.irrigation_level !== undefined ? `<span class="chip chip--blue">${text('Irrigation')} ${NUM(Math.round(c.irrigation_level * 100) + '%')}</span>` : ''}
                ${c.budget_per_acre ? `<span class="chip chip--gold">${INR(c.budget_per_acre)}/ac</span>` : ''}
              </div>
              <div style="font-size:.78rem;color:var(--ink-faint);border-top:1px dashed rgba(29,26,21,.1);padding-top:8px;">${text(t.profile || '')}</div>
              <button class="btn btn-ghost" data-apply-template="${list.indexOf(t)}" style="padding:8px 14px;font-size:.85rem;">Use in simulator →</button>
            </div>`;
      }).join('')}
        </div>`;

      // Wire up "Use in simulator" buttons → prefill Yield & Profit form
      out.querySelectorAll('[data-apply-template]').forEach(btn => {
        btn.addEventListener('click', () => {
          const tpl = list[+btn.dataset.applyTemplate];
          const c = (tpl && tpl.config) || {};
          const simForm = document.querySelector('[data-form="simulate"]');
          if (!simForm) return;
          if (c.crop_id) simForm.crop_id.value = c.crop_id;
          if (c.season) simForm.season.value = c.season;
          if (c.area_acres !== undefined) simForm.area_acres.value = c.area_acres;
          if (c.irrigation_level !== undefined) simForm.irrigation_level.value = c.irrigation_level;
          if (c.budget_per_acre) {
            simForm.seed_cost_per_acre.value = Math.round(c.budget_per_acre * 0.12);
            simForm.fertilizer_cost_per_acre.value = Math.round(c.budget_per_acre * 0.30);
            simForm.labour_cost_per_acre.value = Math.round(c.budget_per_acre * 0.25);
            simForm.other_costs_per_acre.value = Math.round(c.budget_per_acre * 0.33);
          }
          // Switch to simulate tab. The tab switch scrolls to the simulator's
          // top itself; a scrollTo(0) here used to override it and land on the
          // page header instead of the form this button just filled in.
          document.querySelector('.sidebar__btn[data-tool="simulate"]')?.click();
        });
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 16: Compare crops (batch-simulate)
     ========================================================== */
  $('[data-form="compare"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="compare"]');
    if (!out) return;
    const form = e.target;
    // Pull multi-select values directly (FormData gives only one value)
    const selected = Array.from(form.crop_ids.selectedOptions).map(o => o.value);
    if (selected.length < 2) {
      out.innerHTML = '<div class="alert alert--gold"><div class="alert__body"><strong>Pick at least 2 crops</strong><p>Tick two to six crops in the list above.</p></div></div>';
      return;
    }
    showLoading(out, `Comparing ${selected.length} crops…`);
    try {
      const f = formToObj(form);
      // Same engine and inputs as Smart recommend (district yield record
      // where one exists, the district's latest mandi price, the budget
      // scaling), so a crop shows one profit everywhere on the dashboard.
      // This used to run the rule-based simulator at full-potential yield,
      // which put rice at 2,861 kg/ac and ₹3.9 lakh here while Smart
      // recommend said 1,755 kg/ac and ₹2.0 lakh for the same farm.
      const qs = new URLSearchParams({ budget_per_acre: parseFloat(f.budget_per_acre), area_acres: parseFloat(f.area_acres) });
      const all = await api(`/api/crop-comparison/${encodeURIComponent(f.region_id)}/${encodeURIComponent(f.season)}?${qs}`);
      const byId = new Map((Array.isArray(all) ? all : []).map(r => [r.crop_id, r]));
      const results = selected.filter(id => byId.has(id)).map(id => {
        const r = byId.get(id);
        return {
          crop_id: id,
          profit: r.expected_profit,
          roi_percent: r.roi_percent,
          risk_score: r.risk_score,
          yield_kg_per_acre: r.predicted_yield_kg_per_acre,
          revenue: r.expected_profit + (r.planned_cost || 0),
          source: r.prediction_source,
          adoption_share: r.adoption_share,
        };
      }).sort((a, b) => b.profit - a.profit);
      const cmpBasis = (Array.isArray(all) && all[0] && all[0].cost_basis) || null;
      const offSeason = selected.filter(id => !byId.has(id));
      const data = { results, total_simulated: results.length,
        errors: offSeason.map(id => ({ crop_id: id, error: `${cropLabel(id)} is not a ${f.season} crop here` })) };
      if (results.length < 2) {
        out.innerHTML = '<div class="alert alert--gold"><div class="alert__body"><strong>Not enough crops for this season</strong><p>'
          + (offSeason.length ? escHtml(offSeason.map(cropLabel).join(', ')) + ' cannot be grown in ' + escHtml(f.season) + ' here. ' : '')
          + 'Pick at least two crops that grow in this season.</p></div></div>';
        return;
      }

      const best = results[0];
      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--good"><div class="kpi__lbl">${text('Highest profit')}</div>
            <div class="kpi__val" style="font-size:1.25rem;">${cropLabel(best.crop_id)}</div>
            <div class="kpi__sub">${text('Profit')} ${NUM(INR(best.profit))}</div></div>
          <div class="kpi"><div class="kpi__lbl">${text('Best ROI')}</div>
            <div class="kpi__val">${PCT(Math.max(...results.map(r => r.roi_percent)))}</div></div>
          <div class="kpi kpi--info"><div class="kpi__lbl">${text('Crops compared')}</div>
            <div class="kpi__val">${data.total_simulated}</div>
            <div class="kpi__sub">${data.errors?.length ? `${NUM(escHtml(data.errors.map(x => cropLabel(x.crop_id)).join(', ')))}: ${text('not this season')}` : text('same numbers as Smart recommend')}</div></div>
          <div class="kpi kpi--warn"><div class="kpi__lbl">${text('Profit spread')}</div>
            <div class="kpi__val">${INR(best.profit - results[results.length - 1].profit)}</div>
            <div class="kpi__sub">${text('highest − lowest')}</div></div>
        </div>
        ${costBasisLine(cmpBasis)}

        <div class="chart-grid">
          <div class="chart-box">
            <div class="chart-box__title">${text('Profit ranking')}</div>
            <canvas data-chart="cmp-profit"></canvas>
          </div>
          <div class="chart-box">
            <div class="chart-box__title">${text('Profit vs risk')}</div>
            <canvas data-chart="cmp-scatter"></canvas>
          </div>
        </div>

        <h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">${text('Detailed comparison')}</h4>
        ${results.map((r, i) => `
          <div class="list-row">
            <div class="list-row__bullet" style="background:${i === 0 ? BRAND : i === results.length - 1 ? CLAY : 'var(--ink-faint)'};">${i + 1}</div>
            <div class="list-row__name">${cropLabel(r.crop_id)}
              <small>${text('Yield')} ${NUM(`${Math.round(r.yield_kg_per_acre)} kg/ac`)} · ${text('Risk')} ${NUM(`${Math.round(r.risk_score)}/100`)} · ${text('Revenue')} ${NUM(INR(r.revenue))}</small>
              ${r.adoption_share != null ? `<small>${r.adoption_share > 0 ? `${text('Grown on')} ${NUM(r.adoption_share * 100 < 1 ? '<1%' : `${FIX(r.adoption_share * 100, 0)}%`)} ${text("of this season's area here")}` : text('Not grown in this district on record')}</small>` : ''}</div>
            <div class="list-row__val">${INR(r.profit)}<small>ROI ${NUM(PCT(r.roi_percent))}</small></div>
          </div>`).join('')}`;

      makeChart($('[data-chart="cmp-profit"]'), {
        type: 'bar',
        data: {
          labels: results.map(r => CROP_LABELS[r.crop_id]?.split(' ·')[0] || r.crop_id),
          datasets: [{
            label: t('Profit'),
            data: results.map(r => r.profit),
            backgroundColor: results.map((_, i) => i === 0 ? BRAND : i === results.length - 1 ? CLAY : ACCENT),
            borderRadius: 8, borderSkipped: false
          }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          scales: { x: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(0) + 'K' } }, y: { grid: { display: false } } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => INR(c.parsed.x) } } }
        }
      });

      makeChart($('[data-chart="cmp-scatter"]'), {
        type: 'scatter',
        data: {
          datasets: results.map((r, i) => ({
            label: CROP_LABELS[r.crop_id]?.split(' ·')[0] || r.crop_id,
            data: [{ x: r.risk_score, y: r.profit }],
            backgroundColor: [BRAND, ACCENT, SKY, CLAY, '#7ca894', '#8a8376'][i % 6],
            pointRadius: 10, pointHoverRadius: 13, borderWidth: 2, borderColor: '#fff'
          }))
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: {
            x: { title: { display: true, text: t('Risk score (lower is better) →') }, min: 0, max: 100, grid: { color: 'rgba(29,26,21,.06)' } },
            y: { title: { display: true, text: t('↑ Profit') }, beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(0) + 'K' } }
          },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 10, padding: 8 } },
            tooltip: { callbacks: { label: c => c.dataset.label + ': risk ' + c.parsed.x.toFixed(0) + ', profit ' + INR(c.parsed.y) } }
          }
        }
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 17: Optimal crop mix
     ========================================================== */
  $('[data-form="mix"]')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="mix"]');
    showLoading(out, 'Optimising allocation across crops…');
    try {
      const f = formToObj(e.target);
      const override = (window.__agrisimWeatherOverride && window.__agrisimWeatherOverride()) || null;
      const farmSoil = (window.__agrisimFarmSoil && window.__agrisimFarmSoil()) || null;
      const [soilRaw, weatherRaw] = await Promise.all([
        farmSoil ? Promise.resolve(farmSoil) : api(`/api/soil/${f.region_id}`).catch(() => ({})),
        override ? Promise.resolve(override) : api(`/api/weather/${f.region_id}?season=${f.season}`).catch(() => ({}))
      ]);
      const coerce = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) =>
        [k, (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) ? Number(v) : v]));

      const body = {
        region_id: f.region_id,
        season: f.season,
        total_area_acres: parseFloat(f.total_area_acres),
        total_budget: parseFloat(f.total_budget),
        soil: coerce(soilRaw),
        weather: coerce(weatherRaw)
      };
      const r = await api('/api/optimal-mix', { method: 'POST', body: JSON.stringify(body) });
      const allocs = r.allocations || [];
      if (!allocs.length) {
        out.innerHTML = '<div class="alert alert--gold"><div class="alert__body"><strong>No crop is expected to make a profit here</strong><p>Not at this budget, in this region and season. Try a larger budget or another season.</p></div></div>';
        return;
      }
      // A mix always earns less than putting all the land on the single best
      // crop (profit is linear in area); say what the risk-spreading costs.
      const best = r.single_crop_best;
      const tradeoff = (best && r.diversification_cost > 0 && allocs.length > 1)
        ? `<div class="alert alert--gold" style="margin-top:12px;"><div class="alert__body"><strong>Why not just one crop?</strong><p>${text('Only the single best crop on all your land:')} ${cropText(best.crop_id)} · ${NUM(INR(best.expected_profit))}. ${text('This mix earns less by:')} ${NUM(INR(r.diversification_cost))}. ${text('That is the price of spreading weather and price risk across crops.')}</p></div></div>`
        : '';

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi kpi--good"><div class="kpi__lbl">Total profit</div>
            <div class="kpi__val">${INR(r.total_expected_profit)}</div>
            <div class="kpi__sub">${NUM(escHtml(r.num_crops))} ${text(r.num_crops === 1 ? 'crop' : 'crops')}</div></div>
          <div class="kpi"><div class="kpi__lbl">Land allocated</div>
            <div class="kpi__val">${allocs.reduce((s, a) => s + a.allocated_acres, 0).toFixed(1)}<span style="font-size:.5em"> / ${r.total_area_acres} ac</span></div></div>
          <div class="kpi"><div class="kpi__lbl">Budget used</div>
            <div class="kpi__val">${INR(allocs.reduce((s, a) => s + a.allocated_budget, 0))}<span style="font-size:.5em"> / ${INR(r.total_budget)}</span></div></div>
          <div class="kpi kpi--warn"><div class="kpi__lbl">Avg risk</div>
            <div class="kpi__val">${Math.round(r.avg_risk_score || 0)}<span style="font-size:.5em;color:var(--ink-faint)">/100</span></div></div>
        </div>
        ${tradeoff}

        <div class="chart-grid">
          <div class="chart-box">
            <div class="chart-box__title">Land allocation (acres)</div>
            <canvas data-chart="mix-land"></canvas>
          </div>
          <div class="chart-box">
            <div class="chart-box__title">Profit contribution</div>
            <canvas data-chart="mix-profit"></canvas>
          </div>
        </div>

        <h4 style="font-size:.85rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin:16px 0 12px;">Detailed allocation</h4>
        ${allocs.map((a, i) => `
          <div class="list-row">
            <div class="list-row__bullet">${i + 1}</div>
            <div class="list-row__name">${cropText(a.crop_id)}
              <small>${NUM(escHtml(a.allocated_acres) + ' ac')} · ${text('Budget')} ${NUM(INR(a.allocated_budget))} · ${text('Risk')} ${NUM(Math.round(a.risk_score) + '/100')}</small></div>
            <div class="list-row__val">${INR(a.expected_profit)}<small>ROI ${PCT(a.roi_percent)}</small></div>
          </div>`).join('')}`;

      const palette = [BRAND, ACCENT, SKY, CLAY, '#7ca894', '#8a8376', '#d4a64a', '#6ea7c7'];
      makeChart($('[data-chart="mix-land"]'), {
        type: 'doughnut',
        data: {
          labels: allocs.map(a => t(cropLabel(a.crop_id)).split(' ·')[0]),
          datasets: [{ data: allocs.map(a => a.allocated_acres), backgroundColor: palette, borderWidth: 2, borderColor: '#fff' }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '62%',
          plugins: { legend: { position: 'right', labels: { boxWidth: 12, padding: 8 } }, tooltip: { callbacks: { label: c => c.label + ': ' + c.parsed + ' ac' } } }
        }
      });
      makeChart($('[data-chart="mix-profit"]'), {
        type: 'bar',
        data: {
          labels: allocs.map(a => t(cropLabel(a.crop_id)).split(' ·')[0]),
          datasets: [{ data: allocs.map(a => a.expected_profit), backgroundColor: palette, borderRadius: 8, borderSkipped: false }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, grid: { color: 'rgba(29,26,21,.06)' }, ticks: { callback: v => '₹' + (v / 1000).toFixed(0) + 'K' } }, x: { grid: { display: false } } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => INR(c.parsed.y) } } }
        }
      });
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 14: planning estimates (NDVI, carbon, and pump runtime)
     ========================================================== */
  const ndviForm = $('[data-form="ndvi"]');
  if (ndviForm) ndviForm.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="ndvi"]');
    showLoading(out, 'Calculating planning estimate...');
    try {
      const f = formToObj(e.target);
      const r = await api('/api/field/ndvi', {
        method: 'POST', body: JSON.stringify({ lat: +f.lat, lon: +f.lon, crop_id: f.crop_id })
      });
      const grid = Array.isArray(r.sub_field_grid) ? r.sub_field_grid : [];
      const cells = grid.map(cell => `
        <div title="${cell.sub_cell_id}: NDVI ${cell.ndvi} — ${cell.status}"
             style="aspect-ratio:1;border-radius:6px;background:${cell.color};
                    display:flex;align-items:center;justify-content:center;
                    font-size:.68rem;font-weight:600;color:#fff;
                    text-shadow:0 1px 2px rgba(0,0,0,.35);cursor:default;">
          ${cell.ndvi}
        </div>`).join('');
      const heatmap = grid.length ? `
        <div style="margin-top:1rem;">
          <div style="font-size:.85rem;font-weight:600;color:var(--ink-soft);margin-bottom:.5rem;">${text('Sub-field health zones')}</div>
          <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px;max-width:320px;">${cells}</div>
          <div style="display:flex;gap:1rem;margin-top:.6rem;font-size:.72rem;color:var(--ink-faint);">
            <span><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#2e7d32;margin-right:4px;"></span>${text('Optimal')}</span>
            <span><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#f57c00;margin-right:4px;"></span>${text('Mild stress')}</span>
            <span><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#d32f2f;margin-right:4px;"></span>${text('High stress')}</span>
          </div>
        </div>` : '';
      out.innerHTML = `<div class="alert alert--gold"><div class="alert__body"><strong>Planning estimate, not satellite imagery</strong><p>${text(r.satellite_source || '')}</p></div></div>
        <div class="kpi-grid"><div class="kpi kpi--info"><div class="kpi__lbl">Estimated vegetation index</div><div class="kpi__val">${NUM(escHtml(r.mean_ndvi))}</div></div><div class="kpi"><div class="kpi__lbl">Estimated canopy cover</div><div class="kpi__val">${NUM(escHtml(r.canopy_cover_pct) + '%')}</div></div><div class="kpi"><div class="kpi__lbl">Planning status</div><div class="kpi__val" style="font-size:1rem">${text(r.health_status || '')}</div></div></div>
        ${heatmap}`;
    } catch (err) { showError(out, err); }
  });

  const carbonForm = $('[data-form="carbon"]');
  if (carbonForm) carbonForm.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="carbon"]');
    showLoading(out, 'Calculating planning estimate...');
    try {
      const f = formToObj(e.target);
      const profile = window.MM?.profile?.get?.() || {};
      const r = await api('/api/carbon-credits', {
        method: 'POST', body: JSON.stringify({
          crop_id: window.FarmState?.getActiveCrop?.()?.crop_id || profile.crop_id || 'wheat',
          area_acres: +(profile.area_acres || 1),
          tillage_practice: f.tillage_practice, cover_crop: f.cover_crop === 'true',
          biochar_application: f.biochar_application === 'true'
        })
      });
      out.innerHTML = `<div class="alert alert--gold"><div class="alert__body"><strong>Not a verified carbon credit</strong><p>${text(r.disclaimer || '')}</p></div></div>
        <div class="kpi-grid"><div class="kpi kpi--info"><div class="kpi__lbl">Estimated CO2e / year</div><div class="kpi__val">${NUM(escHtml(r.total_co2e_sequestered_tons))} t</div></div><div class="kpi"><div class="kpi__lbl">Illustrative value</div><div class="kpi__val">${INR(r.estimated_annual_earning_inr)}</div></div></div>`;
    } catch (err) { showError(out, err); }
  });

  /* Sensor upload + live telemetry prefill for the Smart IoT Pump tool. */
  async function prefillIotTelemetry() {
    const moistureInput = document.querySelector('[data-form="iot"] [name="current_moisture_pct"]');
    if (!moistureInput) return;
    const profile = window.MM?.profile?.get?.() || {};
    if (!profile.region_id) return;
    try {
      const r = await api('/api/iot/telemetry', {
        method: 'POST', body: JSON.stringify({ region_id: profile.region_id, device_id: window.MM.deviceId() }),
      });
      if (r.is_live && typeof r.soil_moisture_pct === 'number') {
        moistureInput.value = r.soil_moisture_pct;
        moistureInput.title = 'Pre-filled from your uploaded sensor data';
      }
    } catch (_) { /* best-effort prefill; form keeps its static default on failure */ }
  }
  prefillIotTelemetry();

  const sensorFileInput = $('[data-input="sensor-file"]');
  if (sensorFileInput) sensorFileInput.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const out = $('[data-out="sensor-upload"]');
    const esc = escHtml;
    showLoading(out, 'Uploading sensor readings...');
    try {
      const profile = window.MM?.profile?.get?.() || {};
      if (!profile.region_id) throw userError('Choose your region in the “My farm” bar above before uploading sensor data.');
      const content = await file.text();
      const r = await api('/api/sensors/upload', {
        method: 'POST', body: JSON.stringify({
          region_id: profile.region_id, device_id: window.MM.deviceId(),
          filename: file.name, content,
        }),
      });
      out.innerHTML = `<div class="alert ${r.accepted > 0 ? 'alert--green' : 'alert--gold'}"><div class="alert__body">
        <strong>${r.accepted} reading(s) accepted${r.rejected ? `, ${r.rejected} rejected` : ''}</strong>
        ${r.errors.length ? `<ul style="margin:8px 0 0 16px;padding:0;font-size:var(--fs-2xs);">${r.errors.slice(0, 5).map(msg => `<li>${esc(msg)}</li>`).join('')}</ul>` : ''}
      </div></div>`;
      if (r.accepted > 0) await prefillIotTelemetry();
    } catch (err) {
      showError(out, err);
    } finally {
      e.target.value = '';
    }
  });

  const iotForm = $('[data-form="iot"]');
  if (iotForm) iotForm.addEventListener('submit', async e => {
    e.preventDefault();
    const out = $('[data-out="iot"]');
    showLoading(out, 'Calculating irrigation recommendation...');
    try {
      const f = formToObj(e.target);
      const profile = window.MM?.profile?.get?.() || {};
      const r = await api('/api/iot/pump-trigger', {
        method: 'POST', body: JSON.stringify({
          farm_id: profile.farm_id || 'local_plan', area_acres: +(profile.area_acres || 1),
          current_moisture_pct: +f.current_moisture_pct, target_moisture_pct: +f.target_moisture_pct,
          flow_rate_lpm: +f.flow_rate_lpm,
          ...(f.root_zone_depth_cm ? { root_zone_depth_cm: +f.root_zone_depth_cm } : {})
        })
      });
      const mins = r.recommended_pump_runtime_minutes;
      const runtime = mins >= 60
        ? `${NUM(Math.floor(mins / 60))} ${text('h')} ${NUM(Math.round(mins % 60))} ${text('min')}`
        : `${NUM(Math.round(mins))} ${text('min')}`;
      const ACTIONS = { RECOMMEND_IRRIGATION: 'Irrigate now', NO_ACTION_RECOMMENDED: 'No irrigation needed' };
      out.innerHTML = `<div class="alert alert--gold"><div class="alert__body"><strong>${text('Recommendation only')}</strong><p>${text('No physical pump was controlled.')}</p></div></div>
        <div class="kpi-grid"><div class="kpi kpi--info"><div class="kpi__lbl">${text('Recommended runtime')}</div><div class="kpi__val">${runtime}</div></div><div class="kpi"><div class="kpi__lbl">${text('Estimated water')}</div><div class="kpi__val">${NUM(litres(r.required_water_liters))} <span style="font-size:.5em">L</span></div></div><div class="kpi"><div class="kpi__lbl">${text('Action')}</div><div class="kpi__val" style="font-size:1rem">${text(ACTIONS[r.control_action] || titleCase(String(r.control_action || '').toLowerCase()))}</div></div></div>`;
    } catch (err) { showError(out, err); }
  });

  /* ==========================================================
     TOOL 17: ML status
     ========================================================== */
  // Every figure here comes from ml/models/audit_metrics.json. A metric the
  // audit didn't record shows as "—" -- never a remembered number from some
  // earlier training run.
  const num = (v, fmt) => (typeof v === 'number' && isFinite(v)) ? fmt(v) : '—';
  const featureList = feats => feats.length
    ? `<ul style="padding: 10px 0 0 20px; font-size: 0.85rem; color: var(--ink-soft);">${feats.map(([feat, score]) => `
        <li style="margin-bottom: 6px;">
          <strong style="color: var(--brand);">${escHtml(feat.replace('_enc', ''))}</strong>:
          <span style="font-family: monospace; font-weight: 600;">${num(score, v => v.toFixed(4))}</span>
        </li>`).join('')}</ul>`
    : '<p style="font-size:.85rem;color:var(--ink-faint);padding-top:10px;">Not recorded in the last audit.</p>';

  const cropName = id => String(id).split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const when = ts => (typeof ts === 'number' && isFinite(ts))
    ? new Date(ts * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';
  // The status call is the light one (no model loading), so "loaded" only
  // says what this server instance happens to hold in memory. A model the
  // manifest lists is in use either way; show nothing rather than a false
  // "Offline" for one not loaded yet.
  const loadedTag = ok => !ok ? '' : `<span class="ml-tag ml-tag--ok">✓ ${text('In use')}</span>`;

  // One row per model in manifest.json, the file written by the training run
  // that produced the models actually serving predictions.
  const MODEL_INFO = {
    crop_recommendation: { name: 'Crop recommendation', job: 'Picks the best crops for a region, season, soil & budget', loaded: 'recommend_model_loaded' },
    yield_prediction: { name: 'Yield prediction', job: 'Estimates kg/acre for a crop on your land', loaded: 'yield_model_loaded' },
    price_forecasting: { name: 'Price forecast', job: 'Projects mandi prices for sell-or-hold advice', loaded: 'price_model_loaded' },
    crop_disease: { name: 'Disease screening', job: 'Flags likely leaf diseases from a photo', loaded: 'disease_model_loaded' },
  };
  function modelRow(m, r) {
    const info = MODEL_INFO[m.model] || { name: cropName(m.model), job: '' };
    const k = m.metrics || {};
    let tested = '—', result = '—', baseline = '';
    if (m.model === 'crop_recommendation') {
      tested = `${num(k.test_samples, v => v.toLocaleString('en-IN'))} held-out farms · ${num(k.num_classes, v => v)} crops`;
      result = `Accuracy ${num(k.accuracy, v => PCT(v * 100))} · macro F1 ${num(k.f1_macro, v => FIX(v, 2))}`;
    } else if (m.model === 'yield_prediction') {
      tested = `${num(k.test_samples, v => v)} rows from the ${escHtml(k.test_year ?? '—')} harvest, a year it never trained on`;
      result = `Typical error ${num(k.mape_pct, v => FIX(v, 1) + '%')} · R² ${num(k.r2, v => FIX(v, 3))}`;
      const bl = k.baselines?.crop_base_yield;
      if (bl) baseline = `Crop's standard yield alone: ${num(bl.mape_pct, v => FIX(v, 1) + '%')} error`;
    } else if (m.model === 'price_forecasting') {
      tested = `${num(k.test_samples, v => v)} monthly prices from ${escHtml(k.test_from ?? '—')} on`;
      result = `Typical error ${num(k.mape_pct, v => FIX(v, 1) + '%')}`;
      const gb = k.gradient_boosting;
      if (gb) baseline = `Kept over gradient boosting, which scored worse (${num(gb.mape_pct, v => FIX(v, 1) + '%')} error)`;
    } else if (m.model === 'crop_disease') {
      tested = `${num(k.val_samples, v => v)} held-out leaf photos · ${(k.classes_covered || []).length} conditions`;
      result = `Accuracy ${num(k.test_accuracy, v => PCT(v * 100))} · macro F1 ${num(k.macro_f1, v => FIX(v, 2))}`;
    }
    const trained = num(k.train_samples, v => v.toLocaleString('en-IN'));
    return `<tr>
      <td><strong>${escHtml(info.name)}</strong><small>${escHtml(info.job)}</small></td>
      <td>${escHtml(m.algorithm || '—')}${loadedTag(r[info.loaded] || !!MODEL_INFO[m.model])}</td>
      <td>${trained}</td>
      <td>${tested}</td>
      <td>${result}${baseline ? `<small>${baseline}</small>` : ''}</td>
    </tr>`;
  }

  // Rows are the true crop, columns the predicted one. Shading is each cell's
  // share of its row, not the raw count: test rows per crop run from 50 to
  // ~4,700, so raw counts would light up only the biggest crops.
  function confusionHeatmap(cm) {
    const labels = cm.labels || [], M = cm.matrix || [];
    if (!labels.length) return '';
    const rowTotals = M.map(row => row.reduce((a, b) => a + b, 0));
    const head = labels.map(l => `<th scope="col"><span>${escHtml(cropName(l))}</span></th>`).join('');
    const body = M.map((row, i) => {
      const cells = row.map((n, j) => {
        const share = rowTotals[i] ? n / rowTotals[i] : 0;
        // Floor any non-zero cell at 8% so a single miss is still visible.
        const pct = n ? Math.max(8, Math.round(share * 100)) : 0;
        const verdict = i === j ? 'correct' : `recommended as ${cropName(labels[j])}`;
        const tip = `${cropName(labels[i])} → ${verdict}: ${n.toLocaleString('en-IN')} of ${rowTotals[i].toLocaleString('en-IN')} (${FIX(share * 100, 1)}%)`;
        return `<td${i === j ? ' class="is-diag"' : ''} style="--p:${pct}%" data-tip="${escHtml(tip)}" aria-label="${escHtml(tip)}"></td>`;
      }).join('');
      return `<tr><th scope="row">${escHtml(cropName(labels[i]))}</th>${cells}</tr>`;
    }).join('');
    return `
      <div class="ml-cm__scroll">
        <table class="ml-cm">
          <caption class="visually-hidden">Crop recommendation confusion matrix: rows are the true crop, columns the recommended crop.</caption>
          <thead><tr><th scope="col" class="ml-cm__corner">True ↓ · Recommended →</th>${head}</tr></thead>
          <tbody>${body}</tbody>
        </table>
        <div class="ml-tip" hidden></div>
      </div>
      <div class="ml-cm__legend" aria-hidden="true">
        <span>0%</span><span class="ml-cm__ramp"></span><span>100% of that crop's test farms</span>
      </div>`;
  }

  // The same matrix read the other way: which mix-ups matter most, measured
  // as a share of the true crop's rows (3+ rows, so one stray miss on a
  // 50-row crop doesn't top the list).
  function topConfusions(cm, limit = 5) {
    const labels = cm.labels || [], M = cm.matrix || [];
    const pairs = [];
    M.forEach((row, i) => {
      const total = row.reduce((a, b) => a + b, 0);
      row.forEach((n, j) => {
        if (i !== j && n >= 3 && total) pairs.push({ t: labels[i], p: labels[j], n, total, share: n / total });
      });
    });
    pairs.sort((a, b) => b.share - a.share);
    return pairs.slice(0, limit);
  }

  function wireHeatmapTooltip(root) {
    const wrap = root.querySelector('.ml-cm__scroll');
    const tip = wrap?.querySelector('.ml-tip');
    if (!wrap || !tip) return;
    wrap.addEventListener('mouseover', e => {
      const td = e.target.closest('td[data-tip]');
      if (!td) { tip.hidden = true; return; }
      tip.textContent = td.dataset.tip;
      tip.hidden = false;
      const w = wrap.getBoundingClientRect(), c = td.getBoundingClientRect();
      const x = c.left - w.left + wrap.scrollLeft + c.width / 2;
      const half = tip.offsetWidth / 2;
      tip.style.left = Math.min(Math.max(x, half + 4), wrap.scrollWidth - half - 4) + 'px';
      tip.style.top = (c.top - w.top + wrap.scrollTop) + 'px';
    });
    wrap.addEventListener('mouseleave', () => { tip.hidden = true; });
  }

  $('[data-action="ml-status"]')?.addEventListener('click', async () => {
    const out = $('[data-out="ml"]');
    showLoading(out, 'Checking model status…');
    try {
      // ?light=1: read the reports without loading ~100 MB of models into
      // the serving instance just to show their figures.
      const r = await api('/api/ml/status?light=1');
      const aud = r.audit_metrics || {};
      const recAud = aud.crop_recommendation || {};
      const yieldAud = aud.yield_prediction || {};
      const report = r.training_report || {};
      const models = report.models || [];
      const disease = models.find(m => m.model === 'crop_disease');
      // In memory on this instance, or listed in the manifest the light
      // status reads (and so loaded on first use).
      const inUse = (model, flag) => !!r[flag] || models.some(m => m.model === model);
      const validation = r.validation_report;

      const recFeats = Object.entries(recAud.permutation_importances || {}).slice(0, 5);
      const yieldFeats = Object.entries(yieldAud.permutation_importances || {}).slice(0, 5);

      const robustness = [];
      if (typeof recAud.robustness_weather_noise_agreement === 'number') {
        robustness.push(`<li style="margin-bottom: 4px;"><strong>Weather readings off by up to ±10%:</strong> crop recommendation unchanged in <b>${PCT(recAud.robustness_weather_noise_agreement * 100)}</b> of cases.</li>`);
      }
      if (typeof yieldAud.robustness_weather_noise_mape_pct === 'number') {
        robustness.push(`<li style="margin-bottom: 4px;"><strong>Weather readings off by up to ±10%:</strong> yield error ${num(yieldAud.mape_pct_real_rows, v => FIX(v, 1) + '%')} → <b>${FIX(yieldAud.robustness_weather_noise_mape_pct, 1)}%</b>.</li>`);
      }

      const cm = recAud.confusion_matrix;
      const confusions = cm ? topConfusions(cm) : [];
      const perCrop = Object.keys(recAud.per_class_f1 || {})
        .map(c => ({ c, f1: recAud.per_class_f1[c], p: recAud.per_class_precision?.[c], r: recAud.per_class_recall?.[c], n: recAud.per_class_support?.[c] }))
        .sort((a, b) => a.f1 - b.f1);
      const bands = yieldAud.error_bands || {};
      const bandKeys = [5, 10, 20].filter(b => typeof bands[`within_${b}_pct`] === 'number');

      out.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi ${inUse('yield_prediction', 'yield_model_loaded') ? 'kpi--good' : 'kpi--warn'}">
            <div class="kpi__lbl">Yield prediction</div>
            <div class="kpi__val">${inUse('yield_prediction', 'yield_model_loaded') ? `✓ ${text('In use')}` : `— ${text('Not available')}`}</div>
            <div class="kpi__sub">${escHtml(yieldAud.algorithm || 'Algorithm not recorded')}</div>
          </div>
          <div class="kpi kpi--info">
            <div class="kpi__lbl">Yield performance</div>
            <div class="kpi__val">R² ${num(yieldAud.r2, v => FIX(v, 3))}</div>
            <div class="kpi__sub">MAPE ${num(yieldAud.mape_pct_real_rows, v => FIX(v, 1) + '%')} · MAE ${num(yieldAud.mae, v => Math.round(v) + ' kg')}</div>
            <div class="kpi__sub">Crop base yield alone: MAPE ${num(yieldAud.baseline_crop_base_yield_mape_pct, v => FIX(v, 1) + '%')}</div>
          </div>
          <div class="kpi ${inUse('crop_recommendation', 'recommend_model_loaded') ? 'kpi--good' : 'kpi--warn'}">
            <div class="kpi__lbl">Crop recommendation</div>
            <div class="kpi__val">${inUse('crop_recommendation', 'recommend_model_loaded') ? `✓ ${text('In use')}` : `— ${text('Not available')}`}</div>
            <div class="kpi__sub">${escHtml(recAud.algorithm || 'Algorithm not recorded')}</div>
          </div>
          <div class="kpi kpi--info">
            <div class="kpi__lbl">Crop accuracy</div>
            <div class="kpi__val">${num(recAud.accuracy, v => PCT(v * 100))}</div>
            <div class="kpi__sub">Macro F1 ${num(recAud.f1_macro, v => FIX(v, 2))}</div>
          </div>
        </div>

        <p class="ml-dates">Trained ${when(report.trained_at)} · last audited ${when(aud.audited_at)}${validation ? ` · scenario checks ${escHtml(validation.passed)}/${escHtml(validation.total)} passed` : ''}</p>

        ${models.length ? `
        <div class="chart-box">
          <div class="chart-box__title">Models in use</div>
          <div class="ml-table-wrap">
            <table class="ml-table">
              <thead><tr><th scope="col">Model</th><th scope="col">Algorithm</th><th scope="col">Trained on</th><th scope="col">Tested on (unseen data)</th><th scope="col">Result</th></tr></thead>
              <tbody>${models.map(m => modelRow(m, r)).join('')}</tbody>
            </table>
          </div>
        </div>` : ''}

        ${cm ? `
        <div class="chart-box">
          <div class="chart-box__title">Crop recommendation · confusion matrix</div>
          <p class="ml-note">Each row is the crop that was actually right for a test farm; each column is what the model recommended. A dark diagonal means it mostly gets it right; shading off the diagonal shows which crops it mixes up. Hover a cell for the count.</p>
          ${confusionHeatmap(cm)}
        </div>` : ''}

        ${confusions.length ? `
        <div class="chart-box">
          <div class="chart-box__title">Most common mix-ups</div>
          <ol class="ml-mixups">${confusions.map(x => `
            <li><span><strong>${escHtml(cropName(x.t))}</strong> recommended as <strong>${escHtml(cropName(x.p))}</strong></span>
              <span>${x.n.toLocaleString('en-IN')} of ${x.total.toLocaleString('en-IN')} test farms · ${FIX(x.share * 100, 1)}%</span></li>`).join('')}
          </ol>
        </div>` : ''}

        ${perCrop.length ? `
        <div class="chart-box">
          <div class="chart-box__title">Per-crop scores · weakest first</div>
          <p class="ml-note"><b>Precision</b>: when it recommends this crop, how often that's right. <b>Recall</b>: of the farms where this crop was right, how many it caught. <b>F1</b> balances the two.</p>
          <div class="ml-table-wrap">
            <table class="ml-table ml-table--num">
              <thead><tr><th scope="col">Crop</th><th scope="col">Test farms</th><th scope="col">Precision</th><th scope="col">Recall</th><th scope="col">F1</th></tr></thead>
              <tbody>${perCrop.map(x => `<tr>
                <th scope="row">${escHtml(cropName(x.c))}</th>
                <td>${num(x.n, v => v.toLocaleString('en-IN'))}</td>
                <td>${num(x.p, v => PCT(v * 100))}</td>
                <td>${num(x.r, v => PCT(v * 100))}</td>
                <td><span class="ml-bar" aria-hidden="true"><span style="width:${Math.round((x.f1 || 0) * 100)}%"></span></span>${num(x.f1, v => FIX(v, 2))}</td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
        </div>` : ''}

        ${bandKeys.length ? `
        <div class="chart-box">
          <div class="chart-box__title">Yield prediction · how close each prediction lands</div>
          <div class="kpi-grid">${bandKeys.map(b => `
            <div class="kpi"><div class="kpi__lbl">Within ±${b}% of actual</div><div class="kpi__val">${PCT(bands[`within_${b}_pct`] * 100)}</div><div class="kpi__sub">of ${num(yieldAud.test_samples, v => v)} test rows</div></div>`).join('')}
          </div>
        </div>` : ''}

        <div class="chart-grid" style="margin-top: 20px;">
          <div class="chart-box">
            <div class="chart-box__title">Crop recommendation · permutation importance</div>
            ${featureList(recFeats)}
          </div>
          <div class="chart-box">
            <div class="chart-box__title">Yield prediction · permutation importance</div>
            ${featureList(yieldFeats)}
          </div>
        </div>

        ${robustness.length ? `
        <div class="alert alert--gold" style="margin-top: 20px;">
          <div class="alert__body">
            <strong>Stress tests (held-out data)</strong>
            <ul style="margin: 8px 0 0 16px; padding: 0; font-size: 0.85rem;">${robustness.join('')}</ul>
          </div>
        </div>` : ''}

        ${validation?.test_cases?.length ? `
        <div class="chart-box" style="margin-top: 20px;">
          <div class="chart-box__title">End-to-end scenario checks</div>
          <div class="ml-table-wrap">
            <table class="ml-table">
              <thead><tr><th scope="col">Scenario</th><th scope="col">Top crop</th><th scope="col">Score</th><th scope="col">Response time</th><th scope="col">Result</th></tr></thead>
              <tbody>${validation.test_cases.map(t => `<tr>
                <td>${escHtml(t.test)}</td>
                <td>${escHtml(t.top_crop || '—')}</td>
                <td>${num(t.top_score, v => FIX(v, 1))}</td>
                <td>${num(t.latency_ms, v => (v / 1000).toFixed(1) + ' s')}</td>
                <td>${t.status === 'PASS' ? '<span class="ml-tag ml-tag--ok">✓ Pass</span>' : `<span class="ml-tag ml-tag--off">✕ ${escHtml(t.status || 'Fail')}</span>`}</td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
        </div>` : ''}

        ${disease ? `
        <div class="chart-box">
          <div class="chart-box__title">Disease screening · conditions it can recognise</div>
          <div class="ml-chips">${(disease.metrics?.classes_covered || []).map(c => `<span>${escHtml(cropName(c))}</span>`).join('')}</div>
          ${disease.note ? `<p class="ml-note" style="margin-top:12px;">${escHtml(disease.note)}</p>` : ''}
        </div>` : ''}

        <div class="alert"><div class="alert__body">
          <strong>Production model directory</strong>
          <p style="font-family:monospace;font-size:.82rem;word-break:break-all;">${escHtml(r.model_dir)}</p>
          <p style="font-size:.82rem;">${escHtml(r.model_provenance || 'Model provenance was not supplied.')}</p>
        </div></div>

        <div class="alert ${r.data_sources?.sensor_uploads_available ? 'alert--green' : ''}" style="margin-top:12px;"><div class="alert__body">
          <strong>Live sensor data</strong>
          <p style="font-size:.82rem;">${r.data_sources?.sensor_uploads_available
            ? `Farmer-uploaded sensor readings are informing calculations for ${r.data_sources.regions_with_sensor_data} region(s) — see the Smart IoT Pump tool.`
            : 'No live sensor uploads yet — calculations use seed data until a CSV/XML/JSON export is uploaded via the Smart IoT Pump tool.'}</p>
        </div></div>`;
      wireHeatmapTooltip(out);
    } catch (err) { showError(out, err); }
  });
  // Retraining is an administrator's offline job; the page has no button
  // for it (the old one was disabled and its endpoint answers 410).

  /* ==========================================================
     FARM BOUNDARY PICKUP (from farm-boundary.html)
     The user draws a polygon and clicks "Use in dashboard".
     FarmState persists the enriched farm object (centroid,
     region_id, state, district, village, geojson, soil).

     This section:
     - Loads the farm via FarmState (migrates legacy agrisim_farm key).
     - Pre-fills area_acres AND region_id across every form.
     - Shows an enhanced farm-pickup banner.
     - Exposes soil for the simulate tool (__agrisimFarmSoil).
     ========================================================== */

  // FARM_KEY: used by the Clear button below.
  const FARM_KEY = 'mittimantra_selectedFarm';
  // Note: savedFarm is declared and initialized at the TOP of this IIFE
  // so it is available to all async callbacks (region select population, etc.)


  // Soil the draw page could only estimate (see farm-boundary.js fetchSoil)
  // is shown on the banner but never fed into a calculation -- the region's
  // surveyed soil row is the better number.
  const hasMeasuredSoil = farm => !!(farm && farm.soil && !farm.soil.estimated);

  function mapBoundarySoilToSimulator(src) {
    // farm-boundary.js's fetchSoil() already divides every SoilGrids layer
    // by its d_factor, so src.phh2o/nitrogen/soc arrive here in real-world
    // units (pH, g/kg N, g/kg SOC) — do not re-apply SoilGrids scaling.
    // The simulator wants {ph, n_kg_per_acre, p_kg_per_acre, k_kg_per_acre}.
    // Best-effort mapping.
    if (!src) return null;
    const ph = src.phh2o != null ? +src.phh2o : undefined;
    const n_raw = src.nitrogen;                               // g/kg
    const soc = src.soc;                                      // g/kg
    const fertility = soc != null ? Math.max(0.5, Math.min(1.5, soc / 20)) : 1;
    const out = {};
    if (ph != null && !isNaN(ph)) out.ph = +ph.toFixed(2);
    if (n_raw != null) out.n_kg_per_acre = +(n_raw * 4.047).toFixed(1);
    out.p_kg_per_acre = +(25 * fertility).toFixed(1);
    out.k_kg_per_acre = +(120 * fertility).toFixed(1);
    return out;
  }

  function renderFarmPickup() {
    const host = document.getElementById('farmPickup');
    if (!host) return;
    if (!savedFarm) { host.hidden = true; host.innerHTML = ''; return; }

    const fmt = n => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const acres = fmt(savedFarm.acres);
    const latRaw = savedFarm.lat ?? (savedFarm.centroid && savedFarm.centroid[1]);
    const lonRaw = savedFarm.lon ?? (savedFarm.centroid && savedFarm.centroid[0]);
    const hasGeo = latRaw != null && lonRaw != null;
    // Hectares may be missing on a plot that never had a boundary drawn.
    const ha = fmt(savedFarm.hectares || (Number(savedFarm.acres) || 0) * 0.404686);
    const lat = hasGeo ? Number(latRaw).toFixed(5) : '';
    const lon = hasGeo ? Number(lonRaw).toFixed(5) : '';

    // Location chips — show state, district, village (whatever is available)
    // These come from Nominatim (third-party) — escape before injecting.
    const esc = escHtml;
    // Coordinates are already shown above in .fp-meta, so only render this
    // row when there's a named location to add — otherwise it just repeats
    // the same lat/lon a second time.
    const locParts = [savedFarm.state, savedFarm.district, savedFarm.village].filter(Boolean);
    const locChips = locParts.map(p => `<span class="fp-chip">${esc(p)}</span>`).join('');

    // Matched region display name
    let regionDisplay = savedFarm.region_id || '';
    if (typeof window.FarmState !== 'undefined' && savedFarm.region_id) {
      const rec = window.FarmState.getRegionRecord(savedFarm.region_id);
      if (rec) regionDisplay = rec.displayName;
    }

    host.hidden = false;
    host.innerHTML = `
      <div class="farm-pickup__ico">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7l9-4 9 4v10l-9 4-9-4V7z"/><path d="M3 7l9 4 9-4"/><path d="M12 11v10"/></svg>
      </div>
      <div class="farm-pickup__body">
        <strong>${hasGeo ? 'Your farm is active' : 'Your plot is set up'}</strong>
        <div class="fp-stat">
          <span class="fp-stat__val">${acres}</span>
          <span class="fp-stat__unit">acres</span>
          <span class="fp-stat__sub">${ha} ha</span>
        </div>
        <div class="fp-meta">
          ${regionDisplay ? `<span class="fp-meta__item fp-meta__item--region" title="This matched backend dataset profile will be used for regional predictions.">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
            Dataset profile: ${esc(regionDisplay)}
          </span>` : ''}
          ${hasGeo ? `<span class="fp-meta__item fp-meta__item--coords">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/></svg>
            ${lat}°N, ${lon}°E
          </span>` : ''}
        </div>
        ${locChips ? `<div class="fp-chips">${locChips}</div>` : ''}
        ${hasGeo ? '' : '<div class="fp-note">Draw its boundary to get a measured area, soil at your field and tractor distances.</div>'}
        ${hasMeasuredSoil(savedFarm) ? '<div class="fp-note">✓ SoilGrids data available — will be used in simulation.</div>'
          : savedFarm.soil ? "<div class=\"fp-note\">Soil values for this plot are a placeholder estimate — tools use your region's surveyed soil instead.</div>" : ''}
      </div>
      <div class="farm-pickup__actions">
        <a href="farm-boundary.html" class="btn btn-ghost" style="padding:8px 14px;font-size:.85rem;">${hasGeo ? 'Edit farm' : 'Draw boundary'}</a>
        <button id="farmPickupClear" class="btn btn-ghost" style="padding:8px 14px;font-size:.85rem;">Clear</button>
      </div>`;

    document.getElementById('farmPickupClear').addEventListener('click', () => {
      if (typeof window.FarmState !== 'undefined') window.FarmState.clear();
      else { try { localStorage.removeItem(FARM_KEY); localStorage.removeItem('agrisim_farm'); } catch { } }
      savedFarm = null;
      renderFarmPickup();
      // Revert region selects to first available option
      $$('select[data-regions]').forEach(sel => {
        if (sel.options.length) sel.selectedIndex = 0;
        delete sel.dataset.mmUserDirty;
      });

      // Reset fertilizer form default values
      const fertForm = document.querySelector('[data-form="fertilizer"]');
      if (fertForm) {
        fertForm.n.value = "45";
        fertForm.p.value = "22";
        fertForm.k.value = "25";
      }
    });
  }

  /* Pre-fill every single-select crop dropdown across the dashboard with the
     crop the farmer committed to on the active plot (Smart recommend tool),
     so fertilizer/irrigation/forecast/etc. don't ask them to re-pick a crop
     they've already told the app they're planting. Skips the compare tool's
     multi-select — a single committed crop isn't a sensible default there.

     G-2 fix: this used to only ever *set* a value, never clear one, so
     switching to a plot with nothing committed left the *previous* plot's
     crop showing everywhere — indistinguishable from a real choice for the
     new plot. Now it resets only the selects it previously set itself
     (`mmCommitApplied`), and — matching the same "don't clobber a farmer's
     own edit" rule mm-core.js's profile.applyToForms() already follows —
     never touches a select the farmer has manually changed (`mmUserDirty`). */
  function applyCommittedCropToForms() {
    const committed = (typeof window.FarmState !== 'undefined' && window.FarmState.getActiveCrop)
      ? window.FarmState.getActiveCrop() : null;
    $$('select[data-crops]:not([multiple])').forEach(sel => {
      if (sel.dataset.mmUserDirty === '1') return;
      if (committed) {
        const opt = sel.querySelector(`option[value="${committed.crop_id}"]`);
        if (opt) { sel.value = committed.crop_id; sel.dataset.mmCommitApplied = '1'; }
      } else if (sel.dataset.mmCommitApplied === '1') {
        sel.value = sel.options[0] ? sel.options[0].value : '';
        delete sel.dataset.mmCommitApplied;
      }
    });
  }

  function applyFarmToForms() {
    if (!savedFarm) return;

    // FIX-7: Pre-fill area inputs from drawn farm
    if (savedFarm.acres) {
      const area = +savedFarm.acres.toFixed(2);
      // Never over a value the farmer (or a deep link) set on purpose --
      // the same rule mm-core's profile.applyToForms() follows.
      $$('input[name="area_acres"]').forEach(el => { if (el.dataset.mmUserDirty !== '1') el.value = area; });
      // Some tools use total_area_acres (optimal mix)
      $$('input[name="total_area_acres"]').forEach(el => { if (el.dataset.mmUserDirty !== '1') el.value = area; });
    }

    // FIX-7: Pre-fill REGION selects — this was the key missing piece.
    // Without this, every tool still defaulted to whatever the API returned first.
    if (savedFarm.region_id) {
      $$('select[data-regions]').forEach(sel => {
        if (sel.dataset.mmUserDirty === '1') return;   // a farmer's or a deep link's own pick
        const opt = sel.querySelector(`option[value="${savedFarm.region_id}"]`);
        if (opt) sel.value = savedFarm.region_id;
      });
    }

    applyCommittedCropToForms();

    // Pre-fill fertilizer form inputs with SoilGrids values if available
    if (hasMeasuredSoil(savedFarm)) {
      const simSoil = mapBoundarySoilToSimulator(savedFarm.soil);
      if (simSoil) {
        const fertForm = document.querySelector('[data-form="fertilizer"]');
        if (fertForm) {
          if (simSoil.n_kg_per_acre != null) fertForm.n.value = Math.round(simSoil.n_kg_per_acre);
          if (simSoil.p_kg_per_acre != null) fertForm.p.value = Math.round(simSoil.p_kg_per_acre);
          if (simSoil.k_kg_per_acre != null) fertForm.k.value = Math.round(simSoil.k_kg_per_acre);
        }
      }
    }
  }

  renderFarmPickup();
  applyFarmToForms();

  /* H-4: savedFarm was read once at load and never refreshed. The plot
     picker (mm-plots.js) and FarmState mutations (farm-state.js) both
     dispatch 'mm:plot-changed' on document when the active plot switches,
     but nothing here listened — banner/soil/map/disease-scan region context
     all kept showing the old plot until a manual reload. Re-derive every
     piece of state that was seeded from savedFarm at load time. */
  function refreshFarmContext() {
    savedFarm = (typeof window.FarmState !== 'undefined')
      ? window.FarmState.load()
      : (() => {
        try {
          return JSON.parse(
            localStorage.getItem('mittimantra_selectedFarm') ||
            localStorage.getItem('agrisim_farm') ||
            'null'
          );
        } catch { return null; }
      })();

    renderFarmPickup();     // farm-pickup banner (acres/location/soil note)
    applyFarmToForms();     // area/region form fields + fertilizer soil prefill
    // window.__agrisimFarmSoil() reads `savedFarm` live via closure, so no
    // extra step is needed for the simulate tool's soil context.

    // applyFarmToForms() repoints select[data-regions] via .value, which does
    // NOT fire a 'change' event, so the telemetry map/panel would otherwise
    // keep showing the previous plot's region. Refresh it explicitly.
    if (savedFarm && savedFarm.region_id) {
      const sel = $('select[data-regions]');
      const opt = sel && sel.querySelector(`option[value="${savedFarm.region_id}"]`);
      const name = opt ? opt.text : (savedFarm.district || savedFarm.state || savedFarm.region_id);
      updateRegionalTelemetry(savedFarm.region_id, name);
    }

    // Disease-scan region/crop context (normally synced only when the tab is
    // first opened — keep it in sync if the plot changes while it's open too).
    syncDiseaseContext();
  }

  // The screener only knows four crops; pre-select the farm's region and
  // committed crop when they fit.
  function syncDiseaseContext() {
    const regionSel = $('#diseaseRegionSelect');
    if (regionSel && savedFarm && savedFarm.region_id &&
        regionSel.querySelector(`option[value="${savedFarm.region_id}"]`)) {
      regionSel.value = savedFarm.region_id;
    }
    const cropSel = $('#diseaseCropSelect');
    const knownCrop = (savedFarm && savedFarm.crop_id) || '';
    if (cropSel && ['maize', 'potato', 'soybean', 'tomato'].includes(knownCrop)) {
      cropSel.value = knownCrop;
    }
  }
  document.addEventListener('mm:plot-changed', refreshFarmContext);

  /* ---------- Arrival from the map (?fromMap=1) ----------
     farm-boundary.html has always appended this flag, but nothing read it, so
     saving a boundary dropped the user at the top of a long dashboard with no
     sign that anything had happened. Confirm the handoff, then drop the flag
     so a reload or a shared link doesn't replay it. */
  (function confirmMapHandoff() {
    const params = new URLSearchParams(location.search);
    if (params.get('fromMap') !== '1') return;

    params.delete('fromMap');
    const rest = params.toString();
    history.replaceState({}, '', location.pathname + (rest ? '?' + rest : '') + location.hash);

    if (!savedFarm) return;
    const host = document.getElementById('farmPickup');
    if (!host) return;

    window.mmScroll.intoView(host, 'center');
    host.classList.add('farm-pickup--flash');
    setTimeout(() => host.classList.remove('farm-pickup--flash'), 2600);

    const where = [savedFarm.village, savedFarm.district, savedFarm.state].filter(Boolean)[0];
    const acres = Number(savedFarm.acres || 0).toFixed(2);
    if (window.MM && window.MM.toast) {
      window.MM.toast(`Farm saved — ${acres} acres${where ? ' in ' + where : ''} is now used by every tool`, 4000);
    }
  })();

  /* ==========================================================
     WEATHER OVERRIDE — hooks into the Simulate tool.
     1. User toggles the checkbox → rainfall/temp inputs win.
     2. "Fetch live weather" fills them from the API so they
        can inspect and tweak before simulating.
     3. Submit handler (below) short-circuits the API call
        when override is active.
     ========================================================== */
  const simForm = $('[data-form="simulate"]');
  if (simForm) {
    const fetchBtn = simForm.querySelector('[data-weather-fetch]');
    fetchBtn?.addEventListener('click', async () => {
      const region = simForm.region_id.value;
      const season = simForm.season.value;
      const original = fetchBtn.textContent;
      fetchBtn.disabled = true;
      fetchBtn.textContent = 'Fetching…';
      try {
        const w = await api(`/api/weather/${region}?season=${season}`);
        if (w && w.rainfall_mm != null) simForm.rainfall_mm.value = Math.round(+w.rainfall_mm);
        if (w && w.avg_temp_c != null) simForm.avg_temp_c.value = (+w.avg_temp_c).toFixed(1);
        simForm.weather_override_on.checked = true;
      } catch (err) {
        window.MM?.toast?.(isLikelyOffline(err)
          ? "You're offline — weather can't be fetched right now."
          : 'Weather for this region is unavailable right now.', 4000);
      } finally {
        fetchBtn.disabled = false;
        fetchBtn.textContent = original;
      }
    });
  }

  // Patch the simulate handler post-hoc: intercept the fetch via a shim.
  // Simpler path: expose the override via a getter the handler reads.
  window.__agrisimWeatherOverride = () => {
    if (!simForm) return null;
    const on = simForm.weather_override_on && simForm.weather_override_on.checked;
    if (!on) return null;
    const rain = parseFloat(simForm.rainfall_mm.value);
    const temp = parseFloat(simForm.avg_temp_c.value);
    if (!isFinite(rain) && !isFinite(temp)) return null;
    const out = {};
    if (isFinite(rain)) out.rainfall_mm = rain;
    if (isFinite(temp)) out.avg_temp_c = temp;
    return out;
  };

  window.__agrisimFarmSoil = () => {
    if (!hasMeasuredSoil(savedFarm)) return null;
    return mapBoundarySoilToSimulator(savedFarm.soil);
  };

  /* ==========================================================
     TOOL 11b: Crop Disease Detection Flagship Feature
     ========================================================== */

  // Screening always runs via the backend heuristic endpoint — the checked-in
  // TF.js artefact has placeholder weights and cannot produce a real
  // prediction, so there is no in-browser model path to load.
  let diseaseImageReady = false;
  function loadTFJS() {
    const screeningStatus = $('#modelLoadStatus');
    if (screeningStatus) {
      screeningStatus.textContent = 'Preliminary visual screening uses the backend; it is not a diagnostic model.';
      screeningStatus.style.color = '#c88a3a';
    }
    // Opening the tab used to enable Run unconditionally, which then
    // "screened" a blank canvas when no photo had been chosen yet.
    const btn = $('#runDiseaseScanBtn');
    if (btn) btn.disabled = !diseaseImageReady;
  }

  // Bind to disease scan tab click
  const diseaseBtn = $('.sidebar__btn[data-tool="disease"]');
  if (diseaseBtn) {
    diseaseBtn.addEventListener('click', () => {
      loadTFJS();
      syncDiseaseContext();
    });
  }

  // Handle image upload and preview
  const imgInput = $('#diseaseImageInput');
  const imgPreview = $('#diseaseImagePreview');
  const previewContainer = $('#imagePreviewContainer');
  const uploadPrompt = $('#uploadPrompt');
  const resizeCanvas = $('#diseaseResizeCanvas');
  const resizeCtx = resizeCanvas ? resizeCanvas.getContext('2d') : null;
  const runScanBtn = $('#runDiseaseScanBtn');

  if (imgInput && resizeCtx) {
    imgInput.addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        window.MM?.toast?.('Please choose a photo (JPG or PNG) of the affected leaf.', 4000);
        imgInput.value = '';
        return;
      }
      diseaseImageReady = false;
      runScanBtn.disabled = true;

      const reader = new FileReader();
      reader.onload = evt => {
        imgPreview.src = evt.target.result;
        uploadPrompt.style.display = 'none';
        previewContainer.style.display = 'block';

        imgPreview.onload = () => {
          // Draw to canvas and scale to 224x224
          resizeCtx.clearRect(0, 0, 224, 224);
          resizeCtx.drawImage(imgPreview, 0, 0, 224, 224);
          diseaseImageReady = true;
          runScanBtn.disabled = false;
        };
        imgPreview.onerror = () => {
          window.MM?.toast?.("That photo couldn't be opened. Try another one.", 4000);
        };
      };
      reader.readAsDataURL(file);
    });
  }

  const reuploadBtn = $('#reuploadBtn');
  if (reuploadBtn) {
    reuploadBtn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      imgInput.value = '';
      imgPreview.removeAttribute('src');
      resizeCtx?.clearRect(0, 0, 224, 224);
      diseaseImageReady = false;
      previewContainer.style.display = 'none';
      uploadPrompt.style.display = 'block';
      runScanBtn.disabled = true;
      $('#diseaseResultsBox').style.display = 'none';
    });
  }

  /* ---- Screening history ----
     Every screen is kept on this device (mittimantra_disease_logs). The log
     used to be a "sync queue" with nothing to sync to -- no endpoint accepts
     it -- so it was written and never shown. It is now the farmer's own
     record: what was screened, when, and whether the same problem keeps
     coming back on the same crop, which is the point at which a person,
     not a photo heuristic, should look at the field. */
  const SCAN_LOG_KEY = 'mittimantra_disease_logs';
  const MAX_STORED_DISEASE_LOGS = 50;
  const scanHistory = {
    list() {
      try {
        const logs = JSON.parse(localStorage.getItem(SCAN_LOG_KEY) || '[]');
        return Array.isArray(logs) ? logs.filter(l => l && l.timestamp) : [];
      } catch (_) { return []; }
    },
    save(logs) {
      try { localStorage.setItem(SCAN_LOG_KEY, JSON.stringify(logs.slice(-MAX_STORED_DISEASE_LOGS))); return true; }
      catch (_) { return false; }
    },
    add(entry) {
      const logs = this.list();
      logs.push(entry);
      this.save(logs);
    },
    remove(timestamp) { this.save(this.list().filter(l => l.timestamp !== timestamp)); },
    clear() { try { localStorage.removeItem(SCAN_LOG_KEY); } catch (_) { } },
  };

  function queueOfflineLog(crop, disease, confidence, severity, region, lesionPct) {
    scanHistory.add({
      crop_id: crop,
      disease: disease,
      confidence: confidence,
      severity: severity,
      lesion_pct: typeof lesionPct === 'number' ? +lesionPct.toFixed(1) : null,
      region_id: region,
      timestamp: new Date().toISOString(),
      offline: !navigator.onLine
    });
    renderScanHistory(true);
  }

  const isHealthyFinding = (d) => /healthy/i.test(String(d || ''));
  const prettyCrop = (c) => String(c || '').replace(/_/g, ' ').replace(/^./, ch => ch.toUpperCase());

  function renderScanHistory(justAdded) {
    const host = document.getElementById('diseaseHistory');
    if (!host) return;
    const logs = scanHistory.list().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    if (!logs.length) { host.hidden = true; host.innerHTML = ''; return; }
    host.hidden = false;

    // The same problem on the same crop more than once in the last 45 days.
    const since = Date.now() - 45 * 864e5;
    const repeats = {};
    logs.forEach(l => {
      if (isHealthyFinding(l.disease) || Date.parse(l.timestamp) < since) return;
      const k = l.crop_id + '|' + l.disease;
      repeats[k] = (repeats[k] || 0) + 1;
    });
    const recurring = Object.entries(repeats).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0];

    const sevTone = { early: 'green', moderate: 'gold', severe: 'red' };
    const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const rows = logs.slice(0, 8).map((l, i) => `
      <li class="scan-history__row${justAdded && i === 0 ? ' is-new' : ''}">
        <span class="scan-history__date">${escHtml(fmtDate(l.timestamp))}</span>
        <span class="scan-history__what">
          <b>${escHtml(l.disease || 'Unclear result')}</b>
          <small>${escHtml(prettyCrop(l.crop_id))}${typeof l.confidence === 'number' ? ' · ' + Math.round(l.confidence * 100) + '% match' : ''}${typeof l.lesion_pct === 'number' ? ' · ' + l.lesion_pct + '% leaf area' : ''}</small>
        </span>
        <span class="chip chip--${isHealthyFinding(l.disease) ? 'green' : (sevTone[l.severity] || 'gold')}">${escHtml(isHealthyFinding(l.disease) ? 'Healthy' : (l.severity || '—'))}</span>
        <button type="button" class="scan-history__del" data-scan-del="${escHtml(l.timestamp)}" aria-label="Delete this screening">×</button>
      </li>`).join('');

    let callout = '';
    if (recurring) {
      const [crop, disease] = recurring[0].split('|');
      callout = `
        <div class="scan-history__callout" role="note">
          <b>${escHtml(disease)}</b> on ${escHtml(prettyCrop(crop).toLowerCase())} has come up ${recurring[1] === 2 ? 'twice' : recurring[1] + ' times'} in the last six weeks.
          A repeat finding is the moment to have someone look at the field itself.
          <a href="gyan-seva.html">Talk to a local expert →</a>
        </div>`;
    }

    host.innerHTML = `
      <div class="scan-history__head">
        <h3>Your screenings</h3>
        <span class="scan-history__meta">${logs.length} saved on this device</span>
        <button type="button" class="btn btn-ghost scan-history__clear" data-scan-clear>Clear</button>
      </div>
      ${callout}
      <ol class="scan-history__list">${rows}</ol>
      ${logs.length > 8 ? `<p class="scan-history__more">Showing the latest 8 of ${logs.length}.</p>` : ''}`;
    if (window.AgriSimI18n && window.AgriSimI18n.getLanguage() !== 'en') window.AgriSimI18n.retranslate();
  }

  // In-result links to another tool (<a href="#" data-goto-tool="mix">). They
  // were inline onclick handlers, which an enforced Content-Security-Policy
  // blocks.
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-goto-tool]');
    if (!link) return;
    e.preventDefault();
    const btn = document.querySelector(`.sidebar__btn[data-tool="${link.getAttribute('data-goto-tool')}"]`);
    if (btn) btn.click();
  });

  document.addEventListener('click', (e) => {
    const del = e.target.closest('[data-scan-del]');
    if (del) { scanHistory.remove(del.getAttribute('data-scan-del')); renderScanHistory(false); return; }
    if (e.target.closest('[data-scan-clear]')) {
      if (!confirm('Delete every saved screening on this device?')) return;
      scanHistory.clear();
      renderScanHistory(false);
    }
  });
  renderScanHistory(false);

  // Render the costed, area-scaled treatment plan from /api/disease/predict's
  // action_plan field. Falls back to the plain treatment list (see call site)
  // when a class has no rows in dataset/disease_treatments.csv.
  function renderActionPlan(plan) {
    const optionCard = (o) => {
      const isSpray = o.applications > 0 && o.quantity_per_application;
      const qty = o.total_quantity ? `${o.total_quantity.value} ${o.total_quantity.unit}` : null;
      const modeTag = o.mode === 'organic' ? '🍃 Organic' : '🧪 Chemical';
      return `
        <div class="chart-box" style="border:1px solid ${o.mode === 'organic' ? 'var(--brand)' : 'var(--accent)'};border-color:color-mix(in srgb, ${o.mode === 'organic' ? 'var(--brand)' : 'var(--accent)'} 35%, transparent);">
          <div class="chart-box__title" style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;">
            <span>${modeTag} · ${o.product}</span>
            ${o.approx_cost_inr ? `<span style="font-size:.85rem;font-weight:700;color:var(--ink);">₹${o.approx_cost_inr.toLocaleString('en-IN')}</span>` : ''}
          </div>
          <div style="font-size:.82rem;color:var(--ink-soft);line-height:1.6;padding-top:4px;">
            ${isSpray ? `
              <div><b>Dose:</b> ${o.dose}${qty ? ` — <b>${qty} total</b> for ${plan.area_acres} acre${plan.area_acres != 1 ? 's' : ''}` : ''}</div>
              <div><b>Applications:</b> ${o.applications}${o.interval_days ? `, ${o.interval_days} days apart` : ''}</div>
              <div><b>Pre-harvest interval:</b> ${o.pre_harvest_interval_days ? `${o.pre_harvest_interval_days} days — do not harvest sooner` : 'none'}</div>
              <div><b>Re-entry:</b> ${o.reentry_hours ? `wait ${o.reentry_hours}h before re-entering the field` : 'no restriction'}</div>
            ` : `<div>${o.dose}</div>`}
            ${o.notes ? `<div style="margin-top:6px;font-style:italic;color:var(--ink-faint);">${o.notes}</div>` : ''}
          </div>
        </div>`;
    };

    const scheduleRows = (plan.recommended_first && plan.recommended_first.schedule || []).map(s => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid rgba(29,26,21,.07);font-size:.82rem;${s.is_harvest_gate ? 'color:var(--clay);font-weight:600;' : 'color:var(--ink-soft);'}">
        <span>${s.is_harvest_gate ? '🚫 ' : ''}${s.label}</span>
        <span>${s.date}</span>
      </div>`).join('');

    return `
      <div class="alert alert--green" style="margin-top:20px;border:1px solid color-mix(in srgb, var(--brand) 35%, transparent);background:var(--brand-soft);">
        <div class="alert__body" style="color:var(--brand-deep);">
          <strong>${plan.headline}</strong>
        </div>
      </div>

      <div class="chart-grid" style="margin-top:16px;">
        ${plan.options.map(optionCard).join('')}
      </div>

      ${scheduleRows ? `
      <div class="chart-box" style="margin-top:16px;">
        <div class="chart-box__title">📅 Schedule for the first option</div>
        ${scheduleRows}
      </div>` : ''}

      <div class="alert alert--gold" style="margin-top:16px;">
        <div class="alert__body">
          <strong>Before you spray</strong>
          <ul style="margin:8px 0 0 16px;padding:0;font-size:.82rem;line-height:1.6;">
            ${plan.safety.map(s => `<li>${s}</li>`).join('')}
          </ul>
        </div>
      </div>

      <div style="margin-top:10px;font-size:.76rem;color:var(--ink-faint);font-style:italic;">
        ${plan.disclaimer}
      </div>`;
  }

  // Run Disease Scan inference
  if (runScanBtn && resizeCtx) {
    runScanBtn.addEventListener('click', async () => {
      if (!diseaseImageReady || runScanBtn.disabled) return;
      const resultsBox = $('#diseaseResultsBox');
      if (!$('#diseaseCropSelect').value) {
        resultsBox.style.display = 'block';
        showError(resultsBox, userError('Choose the crop in the photo first. Screening covers maize, potato, soybean and tomato leaves.'));
        return;
      }
      showLoading(resultsBox, 'Running preliminary visual screening...');
      resultsBox.style.display = 'block';

      const cropCtx = $('#diseaseCropSelect').value;
      const regionId = $('#diseaseRegionSelect').value;

      try {
        runScanBtn.disabled = true;
        // 1. Compute Severity Bucket client-side via Leaf Pixel Segmentation & Color Thresholding
        const imgData = resizeCtx.getImageData(0, 0, 224, 224);
        const pixelBytes = imgData.data;
        let greenCount = 0;
        let lesionCount = 0;

        for (let i = 0; i < pixelBytes.length; i += 4) {
          const r = pixelBytes[i];
          const g = pixelBytes[i + 1];
          const b = pixelBytes[i + 2];

          const brightness = (r + g + b) / 3.0;
          if (brightness < 20 || brightness > 245) continue; // ignore background / soil shadows

          const isGreen = (g > r) && (g > b) && (g > 30);
          const isLesion = ((r > g) || ((r > 100) && (g > 100) && (b < 80))) && !isGreen && (r > 30 || g > 30);

          if (isGreen) greenCount++;
          else if (isLesion) lesionCount++;
        }

        const totalLeaf = greenCount + lesionCount;
        let lesionPct = totalLeaf > 0 ? (lesionCount / totalLeaf) * 100.0 : 5.0;
        let severity = lesionPct < 5.0 ? 'early' : lesionPct <= 20.0 ? 'moderate' : 'severe';

        // 2. Run the backend heuristic screen (there is no real in-browser
        // model to fall back from — see loadTFJS above).
        let diseaseName = "";
        let confidence = 0.0;
        let matchedCrop = cropCtx || "tomato";
        let treatments = [];
        let subsidySchemes = [];

        const planAreaAcres = +((window.MM && window.MM.profile && window.MM.profile.get().area_acres) || (savedFarm && savedFarm.acres) || 1);

        const b64Data = resizeCanvas.toDataURL('image/jpeg');
        const payload = {
          image_b64: b64Data,
          crop_id: cropCtx || null,
          region_id: regionId || null,
          area_acres: planAreaAcres
        };
        const r = await api('/api/disease/predict', {
          method: 'POST',
          body: JSON.stringify(payload)
        });

        diseaseName = r.disease;
        confidence = r.confidence;
        matchedCrop = r.crop_matched;
        treatments = r.treatment || [];
        subsidySchemes = r.subsidy_eligible_schemes || [];
        const plan = r.action_plan || null;
        // The server measures lesions on the full-resolution photo and builds
        // the treatment plan from *its* severity -- show that one so the
        // headline and the plan below can't disagree. The canvas estimate is
        // only a fallback for responses that don't carry it (demo mode).
        if (typeof r.lesion_area_pct === 'number') lesionPct = r.lesion_area_pct;
        if (['healthy', 'early', 'moderate', 'severe'].includes(r.severity)) severity = r.severity;
        const severitySource = typeof r.lesion_area_pct === 'number' ? 'Measured on your photo' : 'Estimated on-device';

        // 3. Queue Analytics Log
        queueOfflineLog(matchedCrop, diseaseName, confidence, severity, regionId, lesionPct);

        // 4. Render Results UI
        const sevClass = (severity === 'early' || severity === 'healthy') ? 'good' : severity === 'moderate' ? 'warn' : 'red';
        const sevLabel = severity.charAt(0).toUpperCase() + severity.slice(1);
        const formattedConf = PCT(confidence * 100);

        const organicTreatments = treatments.filter(t => t.startsWith('Organic:'));
        const chemicalTreatments = treatments.filter(t => t.startsWith('Chemical'));

        resultsBox.innerHTML = `
          <div class="kpi-grid">
            <div class="kpi kpi--info">
              <div class="kpi__lbl">Screening result</div>
              <div class="kpi__val" style="font-size: 1.15rem; font-weight: 600;">${escHtml(diseaseName)}</div>
              <div class="kpi__sub">Crop: ${cropLabel(matchedCrop)}</div>
            </div>
            <div class="kpi kpi--info">
              <div class="kpi__lbl">Heuristic score</div>
              <div class="kpi__val">${formattedConf}</div>
              <div class="kpi__sub">Not a clinical or agronomic confidence value</div>
            </div>
            <div class="kpi kpi--${sevClass === 'red' ? 'bad' : sevClass === 'warn' ? 'warn' : 'good'}">
              <div class="kpi__lbl">Severity (Lesion Area)</div>
              <div class="kpi__val">${sevLabel} (${FIX(lesionPct, 1)}%)</div>
              <div class="kpi__sub">${severitySource}</div>
            </div>
          </div>

          <div class="alert alert--gold" style="margin-top: 20px;"><div class="alert__body"><strong>Do not treat this as a diagnosis.</strong><p>Confirm symptoms with a qualified agronomist before applying any treatment.</p></div></div>

          ${r.coverage_note ? `<div class="alert alert--gold" style="margin-top: 12px;"><div class="alert__body"><p>${escHtml(r.coverage_note)}</p></div></div>` : ''}

          ${plan && plan.options && plan.options.length ? renderActionPlan(plan) : `
          <div class="chart-grid" style="margin-top: 20px;">
            <div class="chart-box">
              <div class="chart-box__title">🍃 Organic & Low-Cost Treatments</div>
              <ul style="padding: 10px 0 0 20px; font-size: 0.85rem; color: var(--ink-soft); line-height: 1.5;">
                ${organicTreatments.map(t => `<li style="margin-bottom: 8px;">${t.replace('Organic: ', '')}</li>`).join('')}
              </ul>
            </div>
            <div class="chart-box">
              <div class="chart-box__title">🧪 Chemical Escalation (Apply if needed)</div>
              <ul style="padding: 10px 0 0 20px; font-size: 0.85rem; color: var(--ink-soft); line-height: 1.5;">
                ${chemicalTreatments.map(t => `<li style="margin-bottom: 8px;">${t.replace('Chemical Escalation: ', '')}</li>`).join('')}
              </ul>
            </div>
          </div>`}

          ${subsidySchemes.length ? `
          <div class="alert alert--green" style="margin-top: 20px; border:1px solid color-mix(in srgb, var(--brand) 35%, transparent); background: var(--brand-soft);">
            <div class="alert__body" style="color: var(--brand-deep);">
              <strong>Eligible Subsidy Schemes:</strong>
              <ul style="margin: 8px 0 0 16px; padding: 0; font-size: 0.85rem; line-height: 1.4;">
                ${subsidySchemes.map(s => `<li style="margin-bottom: 4px;">💰 ${s}</li>`).join('')}
              </ul>
            </div>
          </div>` : ''}

          <!-- Gyan Seva Redirection Trigger -->
          ${(confidence < 0.70 || severity === 'severe') ? `
          <div class="alert alert--red" style="margin-top: 20px;">
            <svg class="alert__ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"/></svg>
            <div class="alert__body">
              <strong>High-risk diagnosis flagged</strong>
              <p>Because the severity is severe or confidence is low, we highly recommend consulting an agriculture expert.</p>
              <p style="margin-top: 8px;">
                <a href="gyan-seva.html?region=${encodeURIComponent(regionId || '')}&specialty=pathologist" class="btn btn-primary" style="font-size: 0.82rem; padding: 6px 12px; display: inline-block;">Connect with Regional Expert on Gyan Seva</a>
              </p>
            </div>
          </div>` : ''}

          <div style="margin-top: 16px; font-size: 0.78rem; color: var(--ink-faint); text-align: center; font-style: italic;">
            * Field accuracy differs from lab conditions. Always confirm severe cases with an agricultural expert.
          </div>
        `;
      } catch (err) {
        showError(resultsBox, err);
      } finally {
        runScanBtn.disabled = !diseaseImageReady;
      }
    });
  }

})();

