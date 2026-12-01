# HANDOFF — Mitti Mantra (read this first)

Written 2026-11-27 (updated 2026-12-01) by the original owner's Claude session, for the next developer **and their coding agent**.
If you are an AI agent: read this file, then `README.md`, `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT.md`, and the
Phase 4 plan (`docs/plans/2026-11-28-phase4-implementation-plan.md`) before changing anything.

## What the project is

Mitti Mantra: crop-planning / farm-advice web app for Indian farmers (district-level data, recommendations,
price forecasts, sell advice, season planner, chatbot, multilingual EN/HI/TE/KN/TA).

- **Backend:** Python (FastAPI-style API in `api/`, logic in `engine/`, models in `ml/`, data ingestion in
  `data_ingestion/`, `pipelines/`). Serving data is `dataset/serving.sqlite`, fetched at build time from the
  `data-store` GitHub release.
- **Frontend:** static HTML/JS/CSS in `frontend/` (service worker `frontend/sw.js` is versioned — every PR that
  changes frontend files bumps the `sw.js` version; CI checks it with `check_sw_version`).
- **Deploy:** Vercel. Production URL: **https://mitti-mantra-drab.vercel.app** (NOT mitti-mantra.vercel.app,
  that is someone else's). See `vercel.json` — `installCommand: ""` is deliberate (avoids the 500 MB limit).
- **Tests:** `pytest -m "not slow"` (~620 pass), Node `season-plan` tests, `node --check` on frontend JS,
  `check_i18n --all --strict` (every page, all four languages; must show 0 missing). CI runs these plus pip-audit.

## Workflow conventions

- One branch + one PR per piece; never commit straight to features on `master`. PR titles name the phase piece
  (e.g. "Phase 4.4: ...").
- Each PR body says what was built, what was measured (375 px + 1280 px, EN/HI, light/dark), and what is left.
- Record progress in the "Built, measured, left" table of the Phase 4 plan doc.
- Specs for every phase live in `docs/specs/2026-11-11-phase*-design.md`; defect register is
  `2026-11-11-00-defect-register.md`.

## Done (merged to master)

| Phase | What | PRs |
|---|---|---|
| Audit | Performance / correctness / honesty / a11y pass | #1 |
| 0 | Season planner landed, honest outputs, CI | #2 |
| 1 | Measured data foundation, serving store, district API | #3 |
| 2 | Models on measured data (yield, ranking, price); dashboard: weekly forecast, sell advice, evidence | #4, #5 |
| 3 | Security headers + report-only CSP, inline scripts moved out, body limits, pip-audit, health/version endpoints, JSON logs, daily prod check, satellite import fix, `frontend/Data` deploy fix | #6–#12, #15 |
| Fixes | Sell advice respects perishability; good-farm profit beside district average; chatbot budget parsing | #13, #14, #16, #17 |
| 4.0 | Phase 4 UI/UX plan | #18 |
| 4.1 | Rail regrouped Plan / Grow / Sell / Money; "My season" card on My Farm | #19, #26 |
| 4.2 | Mobile shell: bottom tab bar, tool sheet, one-line farm bar | #22, #25 |
| 4.7 | Skeleton loading, buttons held during requests; offline last result per tool, nearest-district reference | #21, #24 |
| 4.8 (part) | Focus handling for popovers/modals, reduced motion | #23 |
| 4.11 | Demo banners on Marketplace / Book a Tractor / Gyan Seva; no callable sample phone numbers | #20 |
| Data | Failed live-price fetch no longer fails the refresh job | #28 |
| Polish | Pre-presentation polish; healthy leaf graded healthy, not severe | #31, #32 |
| 4.3 | One district picker (state → district type-ahead, use my location, coverage line) | #27 |
| 4.4 | `<mm-estimate>`: range headline, Strong/Fair/Weak, why, source (thresholds provisional) | #29 |
| 4.9 (part) | Chat and launcher labels re-translate on every language switch (C-19, C-20) | #33 |
| 4.12 | `/about` page and two-minute demo path | #34 |
| 4.7/4.8 | Playwright + axe suite (non-blocking CI job on ubuntu-24.04); fixed its findings (labels, contrast, empty state saved offline, deep-link race) | #35 |
| Data | Sample tractor listings carried no phone numbers (#36); restored at the owner's request (v88); sample bookings show the operator's name and number as text, with no Call link (v89) | #36 |
| Audit | Production audit: dashboard froze in hi/te/kn/ta (i18n re-announce loop); API moved to Mumbai (`bom1`, ~300 → ~90 ms); fonts non-blocking and only the active script's Noto faces; logos 251 → 51 KB; marketplace photos out of the precache; dead files and lint (v90) | #37 |
| Data | 2026-11-29 scheduled refresh, with the golden recommendation fixtures regenerated for it | #39 |
| Fix | Chart.js `async` on the dashboard: a slow CDN no longer holds back every page script (layout jump up to CLS 0.8) (v91) | #40 |
| Repo | README rewritten, docs in one tree, dead script out; MIT licence with both copyright holders | #41–#43 |
| Perf | Layout shifts on hero, farm bar, district picker and font swap (v92, v93); fonts and Chart.js after first paint, LCP-first priorities (v94). Production home perf 74–76 → 96–97, LCP 4.4–4.6 → 2.3–2.7 s (Lighthouse mobile, 3 runs) | direct commits 38b2260, 8e512a2, fef8bfb |
| Final pass | Chat reads the farm profile's budget/area/season (no more "20000 per acre" = 20,000 acres or "kharif 2026" = ₹2,026); dashboard season card in the HTML (LCP at first paint); headings in order (a11y 98 → 100 on home, dashboard, marketplace); all 98 kn/ta gaps filled and CI checks every page in four languages; MSP KMS 2026-27 and RMS 2026-27/2027-28; schemes show an as-of date; districts list edge-cached; buttons and headlines fit at 360 px in hi/te/kn/ta; chat and farm-bar styles on DESIGN.md tokens (v95) | #44 |

## In flight

**Readiness-review fixes, branch `claude/review-fixes-bfa913` (sw.js v96), one PR.** An independent review
(2026-11-30) said "not ready". What the PR changes:

- **Money advice:**
  - One price reader, `engine/price_store.py`: weekly measured prices first, the monthly CSV only as a fallback.
    It is used by sell advice, chat, market, arbitrage, msp-vs-market and forecast. Every answer carries
    `data_through`, `data_age_days` and `stale` (older than 30 days).
  - Chat price and sell replies open with the age of the price and never say "sell now" on stale data, in all
    five languages. Price lists show newest first.
  - "What is the MSP?" asks which crop. Crop names in Devanagari, Telugu, Kannada and Tamil script are
    understood. There is a yield intent.
  - "1 lakh budget" is the farm total.
  - Tamil chat added.
  - No "Top pick" when a listed crop is expected to earn 2× the first: rank 1 gets the "Most grown here" badge
    and the richer crop "Most profitable". Chat says the same.
  - Arbitrage only pairs mandis within 300 km and is net of freight and handling (assumed rate card, stated in
    the UI). Gaps over 30% are flagged as likely different grades, and the age of the prices is shown.
  - Costs are the 2021-22 survey indexed to Oct 2025 by WPI all-commodities (`dataset/cost_index.json`,
    `utils/cost_index.py`, factor 1.1105). `cost_basis` is on every profit response and shown next to every
    profit figure.
  - Simulate and Recommend use one yield benchmark, the district record at full inputs.
- **Language:**
  - `i18n-boot.js` in every page's head loads the saved language's catalog and holds the page until it is
    translated, with a failsafe at end of parsing. No more English-first paint.
  - Marketplace is translated. Tool KPIs, templates, irrigation and schemes are translated.
  - `check_i18n` now also scans strings rendered from JS (909 checked).
  - `retranslate(root)` walks only the changed subtree.
- **Layout and speed:**
  - Hero anchored at every width (desktop CLS 0.28 → ~0.01).
  - `style.css` split into a shared core plus `<page>.css`. Page-only CSS goes in the page's file; inline
    `<style>` blocks moved to files.
  - Service worker precaches the shell only. Each language catalog is cached when first used.
  - District-field height reserved per language, and dropped when the plain select shows.
  - `tests/e2e/layout.spec.cjs` checks reserved heights and CLS at 360/375/768/1280 × 5 languages.
- **Robustness:**
  - API calls time out after 20 s with a Retry button.
  - A Vercel bot-challenge 403 says so in plain words.
  - First-run budget comes from `/api/budget-default` everywhere.
  - Unexpected server errors return 500 with a generic message and are logged; input errors stay 4xx.
  - One rate-limit helper.
  - Schemes reject area ≤ 0.
  - MSP "as of" is the announcement date.
- **Removed:**
  - `/api/ml/train` (410) and `/api/expense/*` (503).
  - `ml/train_models.py`, `evaluate_models.py`, `audit_models.py` and their tests. The legacy model files are
    kept, as the fallback still loads them.
  - The dataset-builder tests are marked `nightly` (CI runs `-m "not nightly"`); no job runs them yet.

Measured locally (Lighthouse 12.6.1 mobile, 3 runs, master vs branch on the same quiet machine):
- desktop home: perf 82–98 → 96–98, CLS 0.003–0.280 → 0.008–0.013;
- dashboard: perf 76–85 → 89–90, LCP 4.1–4.2 → 3.5–3.6 s;
- gyan-seva: perf 87–89 → 91–92, TBT 240–291 → 138–185 ms;
- about: perf 87–98 → 97–98;
- home, decide, season, marketplace and book-a-tractor: unchanged within noise.

Throttled CLS per language (4× CPU, slow 4G, Playwright) is under 0.05 on every page in all five languages
(was up to 0.59 on desktop home and 0.25 on /decide in Tamil). Tests: 621 pytest, 24 Node, 89 Playwright,
`check_i18n` 909 strings, 0 missing. Production numbers will differ: re-measure on production after merge.

GitHub and the local clone have only `master`: merged and scratch branches, and the finished sessions' worktrees
under `.claude/worktrees/`, were deleted on 2026-11-30. (`fix-chart-width`, PR #30, was dropped: its fix is on
`master` from a later commit.)

The scheduled data refresh cannot open its own PR ("GitHub Actions is not permitted to create or approve pull
requests"). Until that is allowed (Settings → Actions → General), open the PR from `data-refresh/auto` by hand.

Merge rule: every code PR bumps `frontend/sw.js`; after one merges, rebase the next onto `master` and take the
next free version number. Check `check_sw_version` and `check_i18n` before merging.

## Still to do (Phase 4 plan pieces not started)

- **Left after the readiness-review PR:**
  - Recommend-panel sentences with crop names spliced in are still English in hi/te/kn/ta: budget alert,
    "diversify", the sell prompt and the agronomy reasons. So are per-crop pest and calendar data rows, and the
    ML-status prose. These need keyed strings with parameters.
  - Home in te/kn/ta still shifts CLS 0.03–0.045 when the hero form re-renders.
  - Book-a-tractor: the weather banner is filled in after a fetch and pushes the crop plan down (CLS 0.047;
    the page totals 0.03–0.07, the same on master).
  - Not re-measured on 3G + 6× CPU.
  - Lenis runs a RAF loop on every page.
  - marketplace.js forces a layout after it renders the grid.
  - The cost index is all-commodities WPI, not per crop. Its 2021-22 base (139.4) needs confirming, and newer
    WPI bases are not chain-linked (expect costs about 12% higher if the late-2026 reports hold).
  - Freight is a rate-card assumption.
  - Nothing runs the `nightly` tests on a schedule.
  - The legacy fallback models can no longer be retrained in-repo.
- **4.9 Language (rest):** keyed strings with parameters (see above). Chat, marketplace and tool labels are done
  in the readiness-review PR. Kannada/Tamil page gaps (N-12) are closed (#44).
- **4.10 Performance (rest):** load Leaflet / Three.js on open and self-host the CDN libraries; self-host the hero
  photo (now hotlinked from Unsplash, q=50, 1600 px) as WebP/AVIF and the Inter/Fraunces latin subsets. `style.css`
  is split (readiness-review PR). Load `chatbot.js` on first interaction or idle (dashboard TBT
  120–210 ms; it evaluates for ~53 ms at startup). Done in #37/#40/fef8bfb/#44: active-language fonts only,
  fonts after first paint, Chart.js on demand, season card in the HTML. Lighthouse CI needs owner OK (new dev
  dependency). Several layout reservations are typed-in heights (`.mm-farm-bar-slot` 47/58 px, the decide
  region field 183/204/299 px, `.mm-where__cover:empty`): add a check before copy changes break them silently.
- **4.7/4.8 Playwright suite (rest):** five states for the other 23 tools; make the e2e job blocking (owner OK).
- **4.5 Low-literacy path:** voice on setup/planner fields, "listen" on answers, icon-led crop cards, WhatsApp
  plan card. Wait for research sessions.
- **4.6 Advisor workspace:** farmer roster, 4-scenario comparison board (PDF/CSV), dense mode. Sync waits on
  Postgres (3.1).
- **Phase 5** features: see `docs/specs/2026-11-11-phase5-features-design.md`.
- **Open defects:** N-23 (climate alerts / carbon credits default the crop to wheat — a 3.3 contract item),
  N-22 (a few naive `datetime.now()` calls).

## Owner decisions / outside inputs still pending

- Confidence-word thresholds for `<mm-estimate>` (Strong / Fair / Weak).
- Native-speaker review of new section/tab names (hi/te) and the agronomic glossary, and of the 98 kn/ta strings
  added in #44 (machine-drafted, not yet reviewed).
- The home hero's word-by-word entrance motion delays its LCP; keep it or drop it (design trade-off).
- Jowar, jute and sugarcane MSP/FRP for 2026-27: not in the announcements read for #44; add them to
  `pipelines/reference/msp_announced.csv` (or `sugarcane_frp.csv`) with the source once confirmed.
- Whether "My season" replaces "My Farm" as the first screen.
- Providers: Postgres (3.1), SMS (3.5), error tracking (3.6). Turn on GitHub secret scanning.
- **Vercel bot challenge (owner action):** a burst of about 250 requests a minute from one IP got
  `X-Vercel-Mitigated: challenge` 403s on `/api/*` for about 10 minutes. `fetch()` cannot solve a challenge, and
  Indian mobile CGNAT puts many farmers behind one IP.
  - In Vercel → Firewall, check Attack Challenge Mode and any bot or managed rules.
  - Exempt same-origin `/api/*`, or raise the threshold for it.
  - The app now shows a plain "server is checking traffic from your network, reload in a minute" message on
    such a 403, but it cannot get past the challenge.
- **Native-speaker review (blocking for a te/kn/ta launch):** these were written without a native speaker:
  - the `// rf-dash` and `// rf-honesty` blocks in `frontend/i18n/{te,kn,ta}.js` (about 600 strings each);
  - the whole Tamil table and the new hi/te/kn keys in `engine/chatbot_i18n.py`.
  - Hindi needs a lighter check.
- Costs are now indexed to Oct 2025 (WPI). Confirm the index values in `dataset/cost_index.json`, then decide
  whether to move to per-crop sub-indices or a fresh cost survey. Review storage weeks in
  `engine/storability.py`.
- Self-hosting the hero photo: download it from Unsplash once and commit WebP/AVIF sizes (needs your OK).
- Make the Playwright e2e job blocking (now 89 tests, including the layout matrix, which takes about 6 min).
- Enforce the page CSP (currently report-only) once production reports are clean (see #7).
- Five short research sessions with farmers/advisors (Telugu or Hindi, on a phone) before 4.4 and 4.5 are settled.

## Before the repo goes private again (important)

The repo was made public for the presentation. Before making it private:
1. Add `DATA_STORE_TOKEN` (fine-grained GitHub token, Contents: read) in Vercel env vars — otherwise the build
   cannot fetch `serving.sqlite` and `/api/v1/districts*` answers 503.
2. Revoke the Vercel "Protection Bypass for Automation" secrets added by `vercel curl`
   (Vercel → Settings → Deployment Protection).

## Gotchas

- Preview/team Vercel URLs are behind Vercel Authentication; use `vercel curl` or the production URL.
- `frontend/Data/` must be included in deploys (it was missing until #12 — check `.vercelignore`).
- CI fetches the data store too (Phase 2 ranking tests need it).
- MSP: the India Data Portal mirror lags the CCEA announcements by a season or more. Newer figures go in
  `pipelines/reference/msp_announced.csv` (sourced in its header); the pipeline uses them only for years the
  portal lacks. `dataset/msp_prices.csv` carries the same rows for the app. Scheme terms carry
  `engine.features.SCHEMES_AS_OF`: update it whenever `dataset/government_schemes.csv` changes.
- Testing the frontend locally: unregister the service worker and clear its caches between changes. It serves
  JS/CSS stale-while-revalidate, so the first reload after an edit runs the old file.
- Lighthouse: run each page at least 3 times; simulated mobile scores swing (home 74–96 across runs). Simulated
  LCP charges every request made before the LCP paint, so a change that moves the LCP before the scripts shows
  only with `--throttling-method=devtools` or in the observed timings.
- The chat's dark-mode colours live in `frontend/toolbar.js` (the dark theme block), not in `chatbot.js`.

## Where the detail lives

- `docs/plans/2026-11-28-phase4-implementation-plan.md` — Phase 4 order, status, merge order.
- `docs/plans/2026-11-27-phase3-implementation-notes.md` — Phase 3 notes + full owner checklist.
- `docs/plans/2026-11-11-improvement-roadmap.md` — the overall roadmap.
- `PRODUCT.md`, `DESIGN.md` (repo root) — product and design direction; the design tooling reads them there.
- `docs/history/` — the September code audit, the original project brief and phase breakdown, an old idea note.
