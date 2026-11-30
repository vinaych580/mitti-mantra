<div align="center">

# 🌾 Mitti Mantra

**Crop planning and farm advice for Indian farmers, built on measured district data.**

_Mitti se judao, fasal se pao._

**[Live site → mitti-mantra-drab.vercel.app](https://mitti-mantra-drab.vercel.app)**

[Architecture](./docs/ARCHITECTURE.md) ·
[API](./docs/API.md) ·
[Frontend](./docs/FRONTEND.md) ·
[Chatbot](./docs/CHATBOT.md) ·
[Datasets](./docs/DATASETS.md) ·
[Development](./docs/DEVELOPMENT.md) ·
[Handoff](./docs/HANDOFF.md)

</div>

---

## What it does

A farmer picks a district, a season and a budget once. Every tool then answers for that farm:

- **What to sow.** Crops ranked for the district by expected profit, with a yield range, how sure the estimate is, and the data it rests on. The guided flow (`/decide`) asks three questions and gives one answer.
- **My season.** A season plan from sowing to sale, with the next step on the home screen.
- **When and where to sell.** Weekly price forecasts from mandi history, MSP against the market, and sell-now-or-store advice that accounts for how long the crop keeps.
- **Running the farm.** Yield and profit simulator, rotation planner, fertilizer and irrigation schedules, pest alerts, loan and expense tools, government scheme matcher: 23 tools on one dashboard.
- **Chatbot.** Answers from the same data, with slash commands (`/recommend`, `/forecast`, `/msp`…), voice input and links into the right tool.
- **Five languages.** English, Hindi, Telugu, Kannada and Tamil, switchable on every page.
- **Works on a cheap phone.** Installable PWA with offline last results, a mobile tab bar, and fonts loaded only for the language in use.

Marketplace, Book a Tractor and Gyan Seva (expert consultation and leaf screening) are demos with sample data, and say so on the page.

## The data

| Source | What it gives | Scale |
|---|---|---|
| DES crop statistics (via India Data Portal) | District yields by crop and year | 118 k rows |
| Agmarknet mandi arrivals and prices | Weekly district prices | 375 k rows |
| NASA POWER (MERRA-2) | Daily weather, rolled up by season and crop stage | 63 k seasons |
| DES cost of cultivation, CACP MSP, Soil Health Card, DES land-use statistics | Costs, MSP, soil nutrients, irrigated share | — |

All of it is built into one SQLite serving store covering **765 districts and 35 crops**. A scheduled GitHub Action refreshes it, runs the validation gates and proposes the change as a PR. The store itself is a release asset (`data-store`) that the build downloads.

Every estimate on the site names its source and its age. Where the data is thin, the site says so instead of guessing.

## Tech stack

| Layer | Stack |
|---|---|
| Backend | Python 3.12, FastAPI, Pydantic v2, scikit-learn, pandas: about 80 endpoints (`/docs` for Swagger) |
| Frontend | Vanilla JS, no build step. Three.js (home globe), Leaflet (maps), Chart.js (charts) |
| Hosting | Vercel: static frontend plus one Python function (`api/index.py`) in Mumbai (`bom1`) |
| Offline | Service worker `frontend/sw.js` (versioned; CI checks the bump) |
| Tests | pytest, Node test runner, Playwright + axe end-to-end, pip-audit |

## Repository layout

```
api/index.py          Vercel entry point (serves backend.main:app)
backend/              FastAPI app: routes, chatbot, security headers, observability
engine/               Simulation, advisory features, storability, season planning
ml/                   Yield, price and recommendation models; training and audits
pipelines/            Data refresh: fetch → validate → build the serving store
data_ingestion/       Live-API fetchers (SoilGrids, NASA POWER, data.gov.in) and cache
utils/                Shared calculations, CSV cache, store access, provenance
dataset/              Planner CSVs (30 pilot districts) and leaf-image samples
frontend/             The site: 10 pages, shared mm-*.js modules, i18n/ catalogs
scripts/              CI checks, store download, data generators, ML helpers
tests/                pytest suite, Node tests, e2e/ Playwright specs
docs/                 Architecture, API, guides; plans/ and specs/ per phase; history/
```

## Run it locally

```bash
python -m venv venv
venv\Scripts\activate                 # Windows  (source venv/bin/activate elsewhere)
pip install -r requirements.txt

node scripts/fetch_serving_store.cjs  # download the serving store (~40 MB)
uvicorn backend.main:app --reload --port 8000
```

Open http://localhost:8000. One process serves the API and the pages. Copy `.env.example` to `.env` only if you want live mandi prices (`DATAGOV_API_KEY`); everything else works without keys.

## Tests

```bash
pytest -m "not slow"                  # Python suite
node --test tests/*.cjs               # frontend logic
node scripts/ci/check_i18n.cjs --all --strict  # no missing hi/te/kn/ta strings on any page
node scripts/ci/check_sw_version.cjs  # sw.js bumped when frontend files change
npm run test:e2e                      # Playwright + axe (needs npm install)
```

CI runs all of these on every pull request.

## Deploying

Pushing to `master` deploys production on Vercel; every pull request gets a preview. `vercel.json` holds the build (download the store, copy the frontend), the region, headers and rewrites. Bump `VERSION` in `frontend/sw.js` with any frontend change so returning visitors get the new files.

## Contributing

1. Branch from `master`, one change per pull request.
2. Keep the frontend build-free: no bundler, no framework.
3. Pass the test commands above; bump `sw.js` for frontend changes.
4. Read [`docs/HANDOFF.md`](./docs/HANDOFF.md) for what is done, what is open, and the decisions still pending.

## License

The code is under the [MIT License](./LICENSE). The data keeps its source licences: DES, Agmarknet, Soil Health Card and cost-of-cultivation data via India Data Portal are ODC-By 1.0, which requires attribution; NASA POWER is open data with attribution requested; MSP figures are Government of India announcements.
