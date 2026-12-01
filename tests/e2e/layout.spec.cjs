'use strict';
// Layout stability across languages and widths (readiness review items 5, 6, 16).
//
//  - /decide: the district field reserves the picker's height before
//    mm-setup.js swaps it in. The reserve was tuned on English and Tamil /
//    Telugu wrap to more lines, so the form jumped when the picker arrived.
//    Checked per language and width: the finished field must not be taller
//    than the reserve (that would be a shift) nor much shorter (blank space).
//  - The district API down: the picker gives up and the plain <select> shows;
//    it must not sit in the picker's 300 px box.
//  - CLS (PerformanceObserver layout-shift sum, throttled like a cheap phone)
//    below 0.1 on the desktop home page and on /decide, /dashboard and
//    /season, in every language. A saved non-English language used to paint
//    in English and then rewrite itself (CLS up to 0.34).
const { test, expect } = require('@playwright/test');

const LANGS = ['en', 'hi', 'te', 'kn', 'ta'];
const WIDTHS = [360, 375, 768, 1280];
const size = (w) => ({ width: w, height: w < 768 ? 812 : 900 });

async function withLang(page, lang) {
  await page.addInitScript((l) => {
    if (sessionStorage.getItem('e2e-seeded')) return;
    sessionStorage.setItem('e2e-seeded', '1');
    localStorage.clear();
    localStorage.setItem('agrisim_lang', l);
  }, lang);
}

const fieldHeight = (page) => page.evaluate(() =>
  Math.round(document.querySelector('#region').closest('.season-inline-field').getBoundingClientRect().height));

for (const lang of LANGS) {
  for (const w of WIDTHS) {
    test(`/decide district field: reserve matches the picker (${lang} @ ${w})`, async ({ page }) => {
      await page.setViewportSize(size(w));
      await withLang(page, lang);
      // The reserve: the page as first painted, before mm-setup.js runs.
      await page.route(/\/mm-setup\.js(\?|$)/, (r) => r.abort());
      await page.goto('/decide.html');
      await page.waitForLoadState('load');
      await page.waitForFunction(() => !document.documentElement.classList.contains('i18n-pending'));
      await page.waitForTimeout(300);
      const reserve = await fieldHeight(page);

      await page.unroute(/\/mm-setup\.js(\?|$)/);
      await page.reload();
      await page.waitForFunction(() => {
        const c = document.querySelector('.mm-where__cover');
        return c && c.textContent.trim().length > 0;
      });
      await page.waitForTimeout(600);
      const final = await fieldHeight(page);
      expect(final, `picker ${final}px outgrew its ${reserve}px reserve`).toBeLessThanOrEqual(reserve + 2);
      expect(reserve - final, `reserve ${reserve}px leaves blank space under a ${final}px picker`).toBeLessThanOrEqual(24);
    });
  }
}

for (const w of [375, 1280]) {
  test(`/decide district API down: the plain select is not boxed in (${w})`, async ({ page }) => {
    await page.setViewportSize(size(w));
    await withLang(page, 'en');
    await page.route(/\/api\/v1\/districts/, (r) => r.fulfill({ status: 503, body: '{}', contentType: 'application/json' }));
    await page.goto('/decide.html');
    const select = page.locator('#region');
    await expect(select).toBeVisible();
    await expect(page.locator('.mm-where')).toBeHidden();
    const h = await fieldHeight(page);
    expect(h, `fallback select sits in a ${h}px field`).toBeLessThanOrEqual(80);
  });
}

// A cheap Android phone on a slow mobile connection, roughly.
async function throttle(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 150, downloadThroughput: 1.6e6 / 8 * 0.9, uploadThroughput: 750e3 / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}

async function measureCls(page, url) {
  await page.addInitScript(() => {
    window.__cls = 0;
    window.__shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.hadRecentInput) continue;
        window.__cls += e.value;
        window.__shifts.push(e.value.toFixed(4) + ' @' + Math.round(e.startTime) + 'ms ' +
          (e.sources || []).map((s) => s.node ? s.node.nodeName + (s.node.id ? '#' + s.node.id : '') +
            (typeof s.node.className === 'string' && s.node.className ? '.' + s.node.className.split(' ')[0] : '') : '?').join(','));
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await throttle(page);
  await page.goto(url, { waitUntil: 'load', timeout: 90_000 });
  await page.waitForTimeout(4000);
  return page.evaluate(() => ({ cls: window.__cls, shifts: window.__shifts }));
}

const CLS_PAGES = [
  ['/index.html', [1280]],
  ['/decide.html', [375, 1280]],
  ['/dashboard.html', [375, 1280]],
  ['/season.html', [375, 1280]],
];

for (const [url, widths] of CLS_PAGES) {
  for (const w of widths) {
    for (const lang of LANGS) {
      test(`CLS < 0.1: ${url} ${lang} @ ${w}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize(size(w));
        await withLang(page, lang);
        const { cls, shifts } = await measureCls(page, url);
        expect(cls, `layout shifts:\n${shifts.join('\n')}`).toBeLessThan(0.1);
      });
    }
  }
}
