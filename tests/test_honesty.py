"""rf-honesty: money figures a farmer acts on must not overstate.

- Recommend never calls a crop "Top pick" when a listed alternative is expected
  to earn >= 2x its profit; "most grown" and "most profitable" are separate badges.
- Smart recommend (/api/crop) and Compare crops (/api/crop-comparison) give the
  same numbers for the same inputs.
- Arbitrage is net of freight and mandi charges, limited to nearby mandis, flags
  likely grade mismatches and says how old its prices are.
- Every profit figure carries the cost basis, and costs are indexed from the
  2021-22 survey.
- The simulator's benchmark and Smart recommend use the same district yield record.
"""
from __future__ import annotations

import json
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

import ml.predict as P
from backend.main import app
from engine import features as F
from utils import cost_index, store

client = TestClient(app)
needs_store = pytest.mark.skipif(not store.available(), reason="needs dataset/serving.sqlite")


def _rec(crop_id, profit, share=None, **kw):
    r = {"crop_id": crop_id, "expected_profit": profit, **kw}
    if share is not None:
        r["adoption_share"] = share
    return r


# --- Top pick and badges ------------------------------------------------------

def test_no_top_pick_when_an_alternative_pays_twice_as_much():
    recs = P.annotate_picks([_rec("rice", 5104, 0.676), _rec("soybean", 50749, 0.0014), _rec("ragi", 28496, 0.0001)])
    assert not any(r["top_pick"] for r in recs)
    assert all(r["top_pick_withheld"] == "alternative_pays_more" for r in recs)
    assert recs[0]["badges"] == ["most_grown"]
    assert recs[1]["badges"] == ["most_profitable"]
    assert recs[2]["badges"] == []
    assert {r["most_profitable"] for r in recs} == {"soybean"}
    assert {r["most_grown"] for r in recs} == {"rice"}


def test_top_pick_kept_when_no_alternative_reaches_twice_its_profit():
    recs = P.annotate_picks([_rec("rice", 60000, 0.68), _rec("soybean", 77000, 0.001)])
    assert recs[0]["top_pick"] is True and recs[1]["top_pick"] is False
    assert "top_pick_withheld" not in recs[0]
    assert recs[1]["badges"] == ["most_profitable"]


def test_one_crop_can_be_most_grown_and_most_profitable():
    recs = P.annotate_picks([_rec("rice", 90000, 0.6), _rec("maize", 10000, 0.07)])
    assert recs[0]["badges"] == ["most_grown", "most_profitable"]
    assert recs[0]["top_pick"] is True


def test_most_grown_needs_a_real_share_of_the_area():
    # A crop on 0.1% of the district is not "most grown" because the staple was left off.
    recs = P.annotate_picks([_rec("soybean", 30000, 0.0014), _rec("ragi", 20000, 0.0001)])
    assert all("most_grown" not in r["badges"] for r in recs)
    assert recs[0]["most_grown"] is None


def test_no_top_pick_when_every_option_loses():
    recs = P.annotate_picks([_rec("rice", -500, 0.6, all_options_lose=True)])
    assert recs[0]["top_pick"] is False
    assert recs[0]["top_pick_withheld"] == "no_profitable_option"
    assert recs[0]["badges"] == ["most_grown"]


@needs_store
@pytest.mark.parametrize("budget", [15000, 23500, 40000])
def test_live_recommend_never_crowns_a_tenth_of_the_best(budget):
    recs = P.recommend_crops("telangana_medak", "kharif", budget, 4)
    best = max(r["expected_profit"] for r in recs)
    for r in recs:
        if r["top_pick"]:
            assert best < P.TOP_PICK_MAX_PROFIT_RATIO * r["expected_profit"]
    assert sum("most_profitable" in r["badges"] for r in recs) <= 1


# --- Recommend and Compare agree ------------------------------------------------

@needs_store
def test_recommend_and_compare_show_the_same_numbers():
    body = {"region_id": "telangana_medak", "season": "kharif", "budget_per_acre": 15000, "area_acres": 4}
    recs = client.post("/api/crop", json=body).json()
    cmp_ = client.get("/api/crop-comparison/telangana_medak/kharif",
                      params={"budget_per_acre": 15000, "area_acres": 4}).json()
    by_id = {r["crop_id"]: r for r in cmp_}
    assert recs
    for r in recs:
        c = by_id[r["crop_id"]]
        for k in ("expected_profit", "roi_percent", "predicted_yield_kg_per_acre", "planned_cost", "risk_score"):
            assert r[k] == c[k], (r["crop_id"], k)
        assert r["cost_basis"] == c["cost_basis"]


# --- Arbitrage ------------------------------------------------------------------

def _arb_rows(monkeypatch, prices, date="2026-11-01"):
    series = {rid: [{"date": date, "price_inr_per_kg": p, "market_name": rid, "series_source": "weekly_measured"}]
              for rid, p in prices.items()}
    monkeypatch.setattr(F, "_arbitrage_series", lambda crop_id: series)


def test_arbitrage_net_margin_subtracts_freight_handling_and_charges(monkeypatch):
    # Indore and Sehore are ~177 km apart by road; a 10% gap.
    _arb_rows(monkeypatch, {"mp_indore": 30.0, "mp_sehore": 33.0})
    r = F.cross_mandi_arbitrage("rice", today=datetime(2026, 11, 10))
    (op,) = r["opportunities"]
    km = op["distance_km"]
    assert 150 < km < 200
    freight = F.FREIGHT_INR_PER_QUINTAL_KM * F.road_km(
        F._region_centroids()["mp_indore"], F._region_centroids()["mp_sehore"]) / 100
    expected = 3.0 - freight - F.HANDLING_INR_PER_KG - 33.0 * F.MARKET_CHARGES_PCT / 100
    assert op["freight_inr_per_kg"] == pytest.approx(freight, abs=0.01)
    assert op["net_margin_inr_per_kg"] == pytest.approx(expected, abs=0.01)
    assert op["net_margin_inr_per_kg"] < op["price_gap_per_kg"]
    assert op["likely_grade_mismatch"] is False
    assert op["actionable"] is True
    assert r["assumptions"]["freight_inr_per_quintal_km"] == F.FREIGHT_INR_PER_QUINTAL_KM


def test_arbitrage_freight_can_wipe_out_a_small_gap(monkeypatch):
    _arb_rows(monkeypatch, {"mp_indore": 30.0, "mp_sehore": 31.0})
    (op,) = F.cross_mandi_arbitrage("rice", today=datetime(2026, 11, 10))["opportunities"]
    assert op["net_margin_inr_per_kg"] < 0 and op["actionable"] is False


def test_arbitrage_radius_limit(monkeypatch):
    # Raipur to Sehore is ~660 km by road: outside the default 300 km.
    _arb_rows(monkeypatch, {"chhattisgarh_raipur": 25.0, "mp_sehore": 28.0})
    r = F.cross_mandi_arbitrage("rice", today=datetime(2026, 11, 10))
    assert r["max_distance_km"] == 300.0
    assert r["opportunities"] == [] and r["pairs_beyond_radius"] == 1
    wide = F.cross_mandi_arbitrage("rice", max_distance_km=1000, today=datetime(2026, 11, 10))
    assert len(wide["opportunities"]) == 1 and wide["opportunities"][0]["distance_km"] > 300


def test_arbitrage_flags_a_big_gap_as_grade_mismatch(monkeypatch):
    _arb_rows(monkeypatch, {"mp_indore": 20.0, "mp_sehore": 42.55})
    r = F.cross_mandi_arbitrage("rice", today=datetime(2026, 11, 10))
    (op,) = r["opportunities"]
    assert op["gap_pct"] > F.GRADE_MISMATCH_GAP_PCT
    assert op["likely_grade_mismatch"] is True and op["actionable"] is False
    assert r["actionable_count"] == 0 and r["best_net_margin_inr_per_kg"] is None


def test_arbitrage_stale_prices_are_flagged_and_not_actionable(monkeypatch):
    _arb_rows(monkeypatch, {"mp_indore": 30.0, "mp_sehore": 33.0}, date="2026-05-01")
    r = F.cross_mandi_arbitrage("rice", today=datetime(2026, 11, 30))
    assert r["data_through"] == "2026-05-01"
    assert r["data_age_days"] == 213
    assert r["series_sources"] == ["weekly_measured"]
    assert r["stale"] is True
    assert r["opportunities"][0]["actionable"] is False


def test_arbitrage_region_filter_and_api_params():
    r = client.get("/api/arbitrage/rice", params={"max_distance_km": 400, "region_id": "mp_indore"}).json()
    assert r["max_distance_km"] == 400
    for k in ("data_through", "data_age_days", "stale"):
        assert k in r
    for op in r["opportunities"]:
        assert op["buy_region"] == "mp_indore"
        for k in ("distance_km", "freight_inr_per_kg", "net_margin_inr_per_kg", "net_margin_pct",
                  "likely_grade_mismatch"):
            assert k in op
        assert op["distance_km"] <= 400
    assert client.get("/api/arbitrage/rice", params={"max_distance_km": 0}).status_code == 400


def test_live_raipur_sehore_rice_is_not_offered():
    r = client.get("/api/arbitrage/rice").json()
    assert not any(o["buy_region"] == "chhattisgarh_raipur" and o["sell_region"] == "mp_sehore"
                   for o in r["opportunities"])
    wide = F.cross_mandi_arbitrage("rice", max_distance_km=3000)
    pair = [o for o in wide["opportunities"]
            if o["buy_region"] == "chhattisgarh_raipur" and o["sell_region"] == "mp_sehore"]
    for o in pair:
        assert o["likely_grade_mismatch"] is True and o["actionable"] is False


# --- Cost basis -----------------------------------------------------------------

def test_cost_index_values_come_from_the_committed_file():
    d = json.loads(cost_index.INDEX_FILE.read_text(encoding="utf-8"))
    assert d["survey_year"] == "2021-22"
    assert d["base"]["source"].startswith("https://") and d["current"]["source"].startswith("https://")
    assert d["base"]["as_of"] and d["current"]["as_of"]
    f = cost_index.factor()
    assert f == pytest.approx(d["current"]["value"] / d["base"]["value"], abs=1e-4)
    assert 1.0 < f < 1.5


def test_crop_costs_are_indexed():
    from utils.csv_cache import load
    raw = {r["crop_id"]: float(r["avg_input_cost_inr_per_acre"]) for r in load("crop_parameters.csv")}
    params = P._load_crop_parameters()
    assert params["rice"].avg_input_cost_inr_per_acre == round(raw["rice"] * cost_index.factor())
    assert F._load_crop_params()["rice"].avg_input_cost_inr_per_acre == params["rice"].avg_input_cost_inr_per_acre


def _basis_ok(b):
    for k in ("survey_year", "indexed_to", "index", "source"):
        assert k in b
    assert b["survey_year"] == "2021-22" and b["indexed_to"]


def test_cost_basis_on_every_profit_response():
    body = {"region_id": "telangana_medak", "season": "kharif", "budget_per_acre": 15000, "area_acres": 4}
    for r in client.post("/api/crop", json=body).json():
        _basis_ok(r["cost_basis"])
    for r in client.post("/api/recommend", json=body).json():
        _basis_ok(r["cost_basis"])
    for r in client.get("/api/crop-comparison/telangana_medak/kharif", params={"budget_per_acre": 15000}).json():
        _basis_ok(r["cost_basis"])
    prof = client.post("/api/profit", json={"crop_id": "rice", "predicted_yield_kg_per_acre": 2000,
                                            "area_acres": 2, "budget_per_acre": 20000}).json()
    _basis_ok(prof["cost_basis"])
    bench = client.post("/api/benchmark", json={"region_id": "telangana_medak", "crop_id": "rice",
                                                "user_yield_kg_per_acre": 1567, "user_profit_per_acre": 1}).json()
    _basis_ok(bench["cost_basis"])


def test_simulate_says_its_costs_are_the_farmers_own():
    body = {"crop_id": "rice", "region_id": "telangana_medak", "area_acres": 2, "season": "kharif",
            "mandi_price_per_kg": 23.0, "irrigation_level": 0.5,
            "soil": {"ph": 6.8, "n_kg_per_acre": 40, "p_kg_per_acre": 20, "k_kg_per_acre": 20},
            "weather": {"rainfall_mm": 800, "temp_c": 28},
            "input_plan": {"seed_cost_per_acre": 2000, "fertilizer_cost_per_acre": 5000,
                           "labour_cost_per_acre": 6000}}
    res = client.post("/api/simulate", json=body)
    assert res.status_code == 200, res.text
    assert res.json()["cost_basis"]["source"] == "costs you entered"


# --- One yield benchmark --------------------------------------------------------

@needs_store
def test_simulate_benchmark_uses_the_recommend_district_record():
    rec = next(r for r in P.recommend_crops("telangana_medak", "kharif", 15000, 4, top_k=50, include_losses=True)
               if r["crop_id"] == "rice")
    b = client.post("/api/benchmark", json={"region_id": "telangana_medak", "crop_id": "rice", "season": "kharif",
                                            "user_yield_kg_per_acre": 1567, "user_profit_per_acre": 0}).json()
    assert b["benchmark_source"] == "district_record"
    assert b["regional_avg_yield"] == pytest.approx(rec["district_yield_kg_per_acre"], abs=0.1)
    assert [b["regional_min_yield"], b["regional_max_yield"]] == pytest.approx(
        rec["district_yield_range_kg_per_acre"], abs=0.1)
    # A yield below the bottom of the 8-in-10 range is below the 10th percentile, and
    # one at the median is the 50th: the two screens read the same record.
    assert b["yield_percentile"] < 10
    mid = client.post("/api/benchmark", json={"region_id": "telangana_medak", "crop_id": "rice", "season": "kharif",
                                              "user_yield_kg_per_acre": rec["district_yield_kg_per_acre"],
                                              "user_profit_per_acre": 0}).json()
    assert mid["yield_percentile"] == pytest.approx(50, abs=1)


def test_percentile_inside_the_record_range():
    assert F._district_record_percentile(1000, 1000, 800, 1300) == pytest.approx(50)
    assert F._district_record_percentile(800, 1000, 800, 1300) == pytest.approx(10, abs=0.2)
    assert F._district_record_percentile(1300, 1000, 800, 1300) == pytest.approx(90, abs=0.2)


def test_arbitrage_compares_each_districts_newest_quote_in_the_same_month(monkeypatch):
    series = {
        "mp_indore": [{"date": "2026-10-26", "price_inr_per_kg": 29.0}, {"date": "2026-11-02", "price_inr_per_kg": 30.0}],
        "mp_sehore": [{"date": "2026-11-09", "price_inr_per_kg": 33.0}],
        "kar_mysuru": [{"date": "2026-09-07", "price_inr_per_kg": 99.0}],
    }
    monkeypatch.setattr(F, "_arbitrage_series", lambda crop_id: series)
    r = F.cross_mandi_arbitrage("rice", today=datetime(2026, 11, 20))
    assert r["regions_compared"] == 2
    assert r["data_through"] == "2026-11-09" and r["stale"] is False
    (op,) = r["opportunities"]
    assert op["buy_price"] == 30.0 and op["sell_price"] == 33.0


def test_price_readers_share_price_store():
    from engine import price_store
    s = price_store.latest_series("haryana_karnal", "wheat")
    # Karnal wheat has ~6 months in the weekly store: too short for a 12-month
    # forecast, which then says it used the monthly CSV.
    f = F.price_forecast("haryana_karnal", "wheat", 3)
    assert f["series_source"] in (price_store.SOURCE_WEEKLY, price_store.SOURCE_MONTHLY)
    if f["series_source"] == s["source"]:
        assert f["data_through"] == s["data_through"]
    m = F.msp_vs_market("haryana_karnal", "wheat")
    assert m["series_source"] == s["source"] and m["current_mandi_price"] == s["latest_price"]
    assert {"data_through", "data_age_days", "stale"} <= set(m)
