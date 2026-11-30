"""One place to read a district's mandi price series.

Two stores used to answer "what does cotton sell for in Medak?" and they
disagreed: the chat and /api/sell-advisor read the monthly pilot file
(dataset/mandi_prices.csv, Rs 64.12 for March 2026) while
/api/v1/districts/{id}/prices read the weekly measured series in the serving
store (dataset/serving.sqlite, table price_district_weekly, Rs 70.29 for the
week of 2026-03-23). A farmer comparing the two screens saw two "current"
prices for the same crop and district.

`latest_series()` is now the single reader. It prefers the weekly measured
store and falls back to the monthly CSV only when the weekly store has no rows
for that district and crop (or is not built on this deployment). Every result
says which one it used (`source`), how old its newest row is (`data_through`,
`data_age_days`) and whether that is too old to act on (`stale`).

`sell_advice()` builds the hold-or-sell answer on that same series, so the
sell advisor, the chat and the district prices API report the same price. When
the series is stale it never says "sell now": it says the prices are old and
asks the farmer to check today's mandi price first.
"""
from __future__ import annotations

from datetime import datetime
from statistics import mean
from typing import Any, Dict, List, Optional

#: A price series whose newest row is older than this many days is stale: too
#: old to tell a farmer whether to sell today (contract: stale = age > 30 days).
STALE_AFTER_DAYS = 30

SOURCE_WEEKLY = "weekly_measured"
SOURCE_MONTHLY = "monthly_csv"

#: Fewest price points the seasonal sell advice needs.
MIN_POINTS_FOR_ADVICE = 6


def freshness(last_date: Optional[str], today: Optional[datetime] = None) -> Dict[str, Any]:
    """`data_through`, its age in days and whether that is stale."""
    if not last_date:
        return {"data_through": None, "data_age_days": None, "stale": True}
    today = today or datetime.now()
    try:
        age = (today - datetime.strptime(str(last_date)[:10], "%Y-%m-%d")).days
    except ValueError:
        return {"data_through": last_date, "data_age_days": None, "stale": True}
    return {"data_through": str(last_date)[:10], "data_age_days": age, "stale": age > STALE_AFTER_DAYS}


def _store_district(region_id: str) -> Optional[Dict[str, Any]]:
    try:
        from utils import store
        if not store.available():
            return None
        return store.district(region_id)
    except Exception:          # a broken or half-built store must not take prices down
        return None


def _weekly_rows(region_id: str, crop_id: Optional[str] = None) -> List[Dict[str, Any]]:
    d = _store_district(region_id)
    if d is None:
        return []
    from utils import store
    sql = ("SELECT crop_id, week, price_paise_kg, min_paise_kg, max_paise_kg, n_mandis, source_id "
           "FROM price_district_weekly WHERE district_id = ? AND price_paise_kg > 0")
    params: tuple = (d["district_id"],)
    if crop_id:
        sql += " AND crop_id = ?"
        params += (crop_id,)
    try:
        rows = store.query(sql + " ORDER BY crop_id, week", params)
        prov = store.provenance()
    except Exception:
        return []
    out = []
    for r in rows:
        n = r.get("n_mandis") or 0
        out.append({
            "region_id": d.get("region_id") or region_id,
            "district_id": d["district_id"],
            "crop_id": r["crop_id"],
            "date": r["week"],
            "price_inr_per_kg": r["price_inr_kg"],
            "min_inr_per_kg": r.get("min_inr_kg"),
            "max_inr_per_kg": r.get("max_inr_kg"),
            "market_name": f"{d.get('district_name') or region_id} district mandis ({n})",
            "source_name": (prov.get(r.get("source_id")) or {}).get("source", "Agmarknet"),
            "series_source": SOURCE_WEEKLY,
        })
    return out


def _monthly_rows(region_id: str, crop_id: Optional[str] = None) -> List[Dict[str, Any]]:
    from utils.csv_cache import index_by
    rows = index_by("mandi_prices.csv", "region_id").get(region_id, [])
    out = []
    for r in rows:
        if crop_id and r.get("crop_id") != crop_id:
            continue
        try:
            price = float(r["price_inr_per_kg"])
        except (KeyError, TypeError, ValueError):
            continue
        out.append({
            "region_id": region_id,
            "crop_id": r.get("crop_id"),
            "date": r.get("date"),
            "price_inr_per_kg": price,
            "market_name": r.get("market_name", ""),
            "source_name": r.get("source", ""),
            "is_synthetic": r.get("is_synthetic", "false"),
            "series_source": SOURCE_MONTHLY,
        })
    return sorted(out, key=lambda x: str(x["date"]))


def latest_series(region_id: str, crop_id: str, today: Optional[datetime] = None) -> Dict[str, Any]:
    """The price series for one district and crop, oldest row first.

    Weekly measured store first; the monthly CSV only when the weekly store has
    nothing for this pair. `source` is None and `rows` empty when neither has it.
    """
    rows = _weekly_rows(region_id, crop_id)
    source = SOURCE_WEEKLY if rows else None
    if not rows:
        rows = _monthly_rows(region_id, crop_id)
        source = SOURCE_MONTHLY if rows else None
    rows = sorted(rows, key=lambda x: str(x["date"]))
    latest = rows[-1] if rows else None
    return {
        "region_id": region_id,
        "crop_id": crop_id,
        "source": source,
        "rows": rows,
        "latest_price": latest["price_inr_per_kg"] if latest else None,
        "stale_after_days": STALE_AFTER_DAYS,
        **freshness(latest["date"] if latest else None, today),
    }


def latest_by_crop(region_id: str, today: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Each crop's newest price in a district, newest first. A crop the weekly
    store covers is read from there; the CSV fills in only crops it lacks."""
    newest: Dict[str, Dict[str, Any]] = {}
    for r in _weekly_rows(region_id):
        newest[r["crop_id"]] = r                      # rows are ordered by week
    for r in _monthly_rows(region_id):
        if r["crop_id"] in newest and newest[r["crop_id"]]["series_source"] == SOURCE_WEEKLY:
            continue
        newest[r["crop_id"]] = r
    out = [{**r, **freshness(r["date"], today)} for r in newest.values()]
    return sorted(out, key=lambda x: (str(x["date"]), x["crop_id"]), reverse=True)


def known_region(region_id: str) -> bool:
    from utils.csv_cache import index_by
    return bool(index_by("mandi_prices.csv", "region_id").get(region_id)) or _store_district(region_id) is not None


def _decide(crop_id: str, current_price: float, best_month: int, best_price: float,
            potential_gain_pct: float, trend: str, current_month: int,
            keeps: Optional[int]) -> tuple:
    """Hold-or-sell on a FRESH series. Same rules as engine.features.best_time_to_sell
    (which still serves callers that read the CSV directly)."""
    months_to_best = (best_month - current_month) % 12
    can_wait = (lambda weeks: keeps is None or weeks <= keeps)
    if keeps is not None and keeps < 2 and months_to_best != 0:
        advice = (f"SELL NOW — {crop_id} keeps only about {keeps} week(s) without cold storage, "
                  "so holding for a better month is not an option." if keeps else
                  f"SELL NOW — {crop_id} must be sold within days of harvest.")
        return advice, "sell"
    if months_to_best == 0:
        return "SELL NOW — Current month historically has the best prices.", "sell"
    if potential_gain_pct > 10 and months_to_best <= 4 and can_wait(months_to_best * 4.35):
        return (f"HOLD — Prices typically peak in month {best_month} ({potential_gain_pct}% higher). "
                "Consider storing and selling then."), "hold"
    if trend == "rising":
        return ("HOLD SHORT-TERM — Prices are currently rising. Monitor weekly and sell when trend "
                "reverses."), "hold_short"
    if current_price >= best_price * 0.95:
        return "SELL NOW — Current price is within 5% of historical peak. Good time to sell.", "sell"
    if can_wait(months_to_best * 4.35):
        return (f"SELL GRADUALLY — No strong signal. Sell 50% now and hold 50% for month {best_month}."
                ), "partial_sell"
    return (f"SELL NOW — Prices typically peak in month {best_month}, but {crop_id} keeps only about "
            f"{keeps} weeks without cold storage."), "sell"


def stale_advice(data_through: Optional[str], age_days: Optional[int]) -> str:
    age = f"{age_days} days old" if age_days is not None else "of unknown age"
    return (f"PRICES OUT OF DATE — the newest price on file is from {data_through or 'an unknown date'} "
            f"({age}), so it cannot tell you whether to sell today. Check today's price at your mandi "
            "(or on Agmarknet / eNAM) before you sell.")


def sell_advice(region_id: str, crop_id: str, today: Optional[datetime] = None) -> Dict[str, Any]:
    """Seasonal hold-or-sell advice on `latest_series()`.

    Response keys match engine.features.best_time_to_sell (so /api/sell-advisor
    stays backward compatible) plus `source`, `stale_after_days`, and
    `action == "check_price"` when the series is stale. Unknown ids raise
    engine.features.NotFoundError; too little history raises ValueError.
    """
    from engine.features import NotFoundError
    from engine.storability import max_storage_weeks
    from utils.csv_cache import load

    if crop_id not in {r.get("crop_id") for r in load("crop_parameters.csv")}:
        raise NotFoundError(f"crop_id: unknown crop '{crop_id}'")
    if not known_region(region_id):
        raise NotFoundError(f"region_id: no mandi prices for region '{region_id}'")
    series = latest_series(region_id, crop_id, today)
    rows = series["rows"]
    if len(rows) < MIN_POINTS_FOR_ADVICE:
        raise ValueError(f"Insufficient price history for {crop_id} in {region_id}")

    today = today or datetime.now()
    monthly: Dict[int, List[float]] = {}
    for r in rows:
        try:
            monthly.setdefault(int(str(r["date"]).split("-")[1]), []).append(float(r["price_inr_per_kg"]))
        except (ValueError, IndexError):
            pass
    if not monthly:
        raise ValueError("Could not parse monthly patterns")
    monthly_avg = {m: round(mean(v), 2) for m, v in sorted(monthly.items())}
    best_month = max(monthly_avg, key=monthly_avg.get)
    worst_month = min(monthly_avg, key=monthly_avg.get)
    best_price = monthly_avg[best_month]
    current_price = float(series["latest_price"])
    current_month = today.month
    potential_gain_pct = round((best_price - current_price) / max(current_price, 1) * 100, 2)
    recent_3 = [float(r["price_inr_per_kg"]) for r in rows[-3:]]
    trend = "rising" if recent_3[-1] > recent_3[0] else ("falling" if recent_3[-1] < recent_3[0] else "flat")
    keeps = max_storage_weeks(crop_id)

    if series["stale"]:
        advice, action = stale_advice(series["data_through"], series["data_age_days"]), "check_price"
    else:
        advice, action = _decide(crop_id, current_price, best_month, best_price, potential_gain_pct,
                                 trend, current_month, keeps)
    return {
        "crop_id": crop_id,
        "region_id": region_id,
        "current_price": current_price,
        "current_month": current_month,
        "best_month": best_month,
        "best_month_avg_price": best_price,
        "worst_month": worst_month,
        "worst_month_avg_price": monthly_avg[worst_month],
        "potential_gain_pct": potential_gain_pct,
        "recent_trend": trend,
        "months_to_peak": (best_month - current_month) % 12,
        "action": action,
        "advice": advice,
        "max_storage_weeks": keeps,
        "monthly_avg_prices": monthly_avg,
        "source": series["source"],
        "stale_after_days": STALE_AFTER_DAYS,
        "data_through": series["data_through"],
        "data_age_days": series["data_age_days"],
        "stale": series["stale"],
    }
