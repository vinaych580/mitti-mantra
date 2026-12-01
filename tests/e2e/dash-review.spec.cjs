'use strict';
// Review fixes (DASH): a stalled request times out with a way to retry, a
// Vercel bot challenge says what it is, the first-run budget matches /decide,
// and a tool run in Hindi shows Hindi labels without breaking the layout.
const { test, expect } = require('@playwright/test');
const { PHONE, DESKTOP, freshVisit, dashboardReady } = require('./helpers.cjs');

test.beforeEach(async ({ page }) => { await freshVisit(page); });

async function openTool(page, tool) {
  await page.goto(`/dashboard.html?tool=${tool}`);
  await dashboardReady(page);
  await page.locator(`.sidebar__btn[data-tool="${tool}"]`).click();
  await expect(page.locator(`section.tool[data-tool="${tool}"]`)).toHaveClass(/\bactive\b/);
}
const runButton = (page, tool) =>
  page.locator(`form[data-form="${tool}"] button[type="submit"], form[data-form="${tool}"] button:not([type])`).first();

test('a stalled request gives up after ~20 s with a retry, and the panel is no longer busy', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(DESKTOP);

  // Never answered: the request hangs the way the reviewer's did.
  await page.route('**/api/msp-vs-market/**', () => {});
  await openTool(page, 'msp');
  const out = page.locator('.output[data-out="msp"]');
  const started = Date.now();
  await runButton(page, 'msp').click();
  await expect(out).toHaveAttribute('aria-busy', 'true');
  await expect(out.locator('[data-mm-error]')).toContainText('taking too long', { timeout: 25_000 });
  const waited = Date.now() - started;
  expect(waited).toBeGreaterThan(15_000);
  expect(waited).toBeLessThan(25_000);
  await expect(out).not.toHaveAttribute('aria-busy', 'true');
  await expect(runButton(page, 'msp')).toBeEnabled();
  // An error card is not a result: no "updated … · Source" footer under it.
  await expect(out.locator('.mm-source')).toHaveCount(0);
  // Try again repeats the same run.
  await page.unroute('**/api/msp-vs-market/**');
  const retry = out.locator('[data-mm-retry]');
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(out.locator('.kpi-grid')).toBeVisible({ timeout: 20_000 });
});

test('the timeout is configurable for slow-network testing', async ({ page }) => {
  await page.addInitScript(() => { window.MM_API_TIMEOUT_MS = 1500; });
  await page.setViewportSize(DESKTOP);
  await page.route('**/api/msp-vs-market/**', () => {});
  await openTool(page, 'msp');
  await runButton(page, 'msp').click();
  const out = page.locator('.output[data-out="msp"]');
  await expect(out.locator('[data-mm-error]')).toContainText('taking too long', { timeout: 5_000 });
  await expect(out).not.toHaveAttribute('aria-busy', 'true');
});

test('a Vercel bot challenge says to reload, not "something went wrong"', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.route('**/api/msp-vs-market/**', (route) => route.fulfill({
    status: 403,
    headers: { 'content-type': 'text/html; charset=utf-8', 'x-vercel-mitigated': 'challenge' },
    body: '<!doctype html><html><body>Checking your browser…</body></html>',
  }));
  await openTool(page, 'msp');
  await runButton(page, 'msp').click();
  const card = page.locator('.output[data-out="msp"] [data-mm-error]');
  await expect(card).toContainText('checking traffic from your network');
  await expect(card).not.toContainText('sign in');
  await expect(card.locator('[data-mm-reload]')).toBeVisible();
});

test('first-run budget is the same on the dashboard and on /decide', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/decide.html');
  await expect(page.locator('#budgetHint')).toContainText('/acre', { timeout: 20_000 });
  const decide = await page.locator('#budget').inputValue();
  expect(Number(decide)).toBeGreaterThan(0);
  expect(decide).not.toBe('15000');

  await page.goto('/dashboard.html?tool=recommend');
  await dashboardReady(page);
  const forms = ['recommend', 'compare', 'rotation', 'score'];
  for (const f of forms) {
    const input = page.locator(`form[data-form="${f}"] input[name="budget_per_acre"]`);
    await expect(input, f).not.toHaveValue('', { timeout: 15_000 });
  }
  // Rotation has no season field, so it asks for kharif -- the same season
  // /decide starts on.
  for (const f of forms) {
    expect(await page.locator(`form[data-form="${f}"] input[name="budget_per_acre"]`).inputValue(), f).toBe(decide);
  }
});

test('Hindi: a tool run shows Hindi labels and fits a phone screen', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('e2e-hi')) return;
    sessionStorage.setItem('e2e-hi', '1');
    localStorage.setItem('agrisim_lang', 'hi');
  });
  await page.setViewportSize(PHONE);
  await page.goto('/dashboard.html?tool=loan');
  await dashboardReady(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi', { timeout: 15_000 });
  const panel = page.locator('section.tool[data-tool="loan"]');
  await expect(panel).toHaveClass(/\bactive\b/);
  await runButton(page, 'loan').click();
  const out = page.locator('.output[data-out="loan"]');
  await expect(out.locator('.kpi__lbl').first()).toBeVisible({ timeout: 20_000 });
  // Every KPI label in Devanagari (the reviewer saw VERDICT SAFE in English).
  await expect.poll(async () => {
    const labels = await out.locator('.kpi__lbl').allInnerTexts();
    return labels.filter(l => !/[ऀ-ॿ]/.test(l));
  }, { timeout: 10_000 }).toEqual([]);
  await expect(out.locator('.kpi__lbl').first()).toHaveText(/नतीजा/);
  // The verdict word itself is translated too.
  await expect(out.locator('.kpi').first().locator('.kpi__val')).toHaveText(/[ऀ-ॿ]/);
  // The footer names the tool, not its id, and in Hindi.
  await expect(out.locator('.mm-source')).toContainText('कर्ज़ कैलकुलेटर');
  // No sideways scroll on a 375 px phone.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('marketplace loads the language switcher and translates in Tamil', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('e2e-ta')) return;
    sessionStorage.setItem('e2e-ta', '1');
    localStorage.setItem('agrisim_lang', 'ta');
  });
  await page.setViewportSize(DESKTOP);
  await page.goto('/marketplace.html');
  await expect(page.locator('.i18n-switcher')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta', { timeout: 15_000 });
  await expect(page.locator('.mkt-tab[data-view="sell"]')).toHaveText(/விளைபொருளை விற்கவும்/);
});
