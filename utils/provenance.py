"""
Data provenance + freshness reporting.

Every number the platform shows a farmer comes from one of three places:

  live   — fetched from an upstream API on this request (or within its TTL)
  seed   — read from the CSVs committed to `dataset/`
  absent — the source is not configured and there is no fallback

Until now that distinction was invisible: a missing DATAGOV_API_KEY silently
downgraded live mandi prices to a CSV whose newest row is over a year old, and
nothing in the UI said so. `describe_sources()` makes the difference explicit so
the frontend can badge it.

Nothing here is on a hot path — the endpoint is called once per page load.
"""

from __future__ import annotations

import csv
import json
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

_ROOT = Path(__file__).resolve().parents[1]
_DATASET_DIR = _ROOT / "dataset"
_MODEL_DIR = _ROOT / "ml" / "models"

# Per-source thresholds, in days: (fresh_below, aging_below). Anything at or
# beyond the second number is "stale". Mandi prices move daily so they go stale
# fast; MSP is announced once per season, so a year-old figure is still current.
_THRESHOLDS: Dict[str, tuple[int, int]] = {
    "mandi_prices": (7, 90),
    "msp": (400, 800),
    "weather": (120, 400),
    "soil": (400, 1100),
    "yield_history": (400, 1100),
    "ml_models": (90, 365),
}

_DEFAULT_THRESHOLD = (90, 365)


def _staleness(source_id: str, age_days: Optional[float]) -> str:
    if age_days is None:
        return "unknown"
    fresh_below, aging_below = _THRESHOLDS.get(source_id, _DEFAULT_THRESHOLD)
    if age_days < fresh_below:
        return "fresh"
    if age_days < aging_below:
        return "aging"
    return "stale"


def _age_days(iso_date: Optional[str]) -> Optional[float]:
    if not iso_date:
        return None
    try:
        parsed = datetime.fromisoformat(iso_date)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(0.0, (datetime.now(timezone.utc) - parsed).total_seconds() / 86400.0)
    except (TypeError, ValueError):
        pass
    # Bare year, e.g. an MSP row of "2024" — treat as 1 July of that year, the
    # rough midpoint of the kharif/rabi announcement cycle.
    try:
        year = int(iso_date)
        if 1900 < year < 2200:
            return max(0.0, float((date.today() - date(year, 7, 1)).days))
    except (TypeError, ValueError):
        pass
    return None


def _max_column(csv_name: str, column: str) -> Optional[str]:
    """Largest lexicographic value in a column — works for ISO dates and years."""
    path = _DATASET_DIR / csv_name
    if not path.exists():
        return None
    best: Optional[str] = None
    try:
        with path.open("r", newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                value = (row.get(column) or "").strip()
                if value and (best is None or value > best):
                    best = value
    except OSError:
        return None
    return best


def _season_end_iso(season: str, year: int) -> Optional[str]:
    """Last day of an agricultural season, for staleness purposes. Matches
    pipelines/sources/nasa_power.py's convention: kharif `year` runs
    Jun-Oct of `year`; rabi `year` runs Nov `year` to Mar `year + 1`."""
    if season == "kharif":
        return date(year, 10, 31).isoformat()
    if season == "rabi":
        return date(year + 1, 3, 31).isoformat()
    return None


def _msp_as_of(today: Optional[date] = None) -> Optional[str]:
    """When the newest MSP in the data was announced -- not the marketing year.

    msp_prices.csv's `year` is the start of the *marketing* year, so the
    2027-28 rabi MSP (announced 30 Sep 2026) carries year 2027. Treating that
    bare year as a date made the data look like it was "as of 2027", i.e. age
    0 from the future. Prefer the CCEA announcement date recorded in
    pipelines/reference/msp_announced.csv; otherwise estimate it from the
    newest (year, season) -- kharif Y is announced about 1 June of Y, rabi Y
    about 1 Oct of Y-1. Never later than today.
    """
    today = today or date.today()
    best: Optional[date] = None
    ref = _ROOT / "pipelines" / "reference" / "msp_announced.csv"
    try:
        with ref.open("r", newline="", encoding="utf-8") as f:
            lines = [ln for ln in f if not ln.lstrip().startswith("#")]
        for row in csv.DictReader(lines):
            parts = (row.get("announcement") or "").split()
            if len(parts) < 2:
                continue
            stamp = parts[1]
            try:
                d = date.fromisoformat(stamp) if len(stamp) == 10 else date.fromisoformat(stamp + "-01")
            except ValueError:
                continue
            if d <= today and (best is None or d > best):
                best = d
    except OSError:
        pass
    if best is None:
        path = _DATASET_DIR / "msp_prices.csv"
        try:
            with path.open("r", newline="", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    try:
                        year = int((row.get("year") or "").strip())
                    except ValueError:
                        continue
                    season = (row.get("season") or "").strip().lower()
                    d = date(year, 6, 1) if season == "kharif" else date(year - 1, 10, 1)
                    if best is None or d > best:
                        best = d
        except OSError:
            return None
    if best is None:
        return None
    return min(best, today).isoformat()


def _weather_as_of() -> Optional[str]:
    """Newest season-end date across dataset/weather.csv. A bare year (what
    _max_column would give) can't distinguish a kharif row (ends in October)
    from a rabi row for the same year (ends the following March) -- and that
    five-month difference matters for staleness scoring."""
    path = _DATASET_DIR / "weather.csv"
    if not path.exists():
        return None
    best: Optional[str] = None
    try:
        with path.open("r", newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                try:
                    year = int((row.get("year") or "").strip())
                except ValueError:
                    continue
                end = _season_end_iso((row.get("season") or "").strip().lower(), year)
                if end and (best is None or end > best):
                    best = end
    except OSError:
        return None
    return best


def _file_mtime_iso(path: Path) -> Optional[str]:
    try:
        return datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds")
    except OSError:
        return None


def _epoch_to_iso(epoch: Optional[float]) -> Optional[str]:
    if not epoch:
        return None
    try:
        return datetime.fromtimestamp(float(epoch)).isoformat(timespec="seconds")
    except (OverflowError, OSError, ValueError):
        return None


def _synthetic_rows(csv_name: str) -> Optional[int]:
    """Rows a pipeline marked is_synthetic=true; None when the file predates
    the column (so the count is unknown, not zero)."""
    path = _DATASET_DIR / csv_name
    try:
        with path.open("r", newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            if "is_synthetic" not in (reader.fieldnames or []):
                return None
            return sum(1 for r in reader if (r.get("is_synthetic") or "").strip().lower() == "true")
    except OSError:
        return None


def _store_meta() -> Dict[str, Dict[str, Any]]:
    try:
        from utils import store
        return store.meta() if store.available() else {}
    except Exception:  # a damaged store must not take down the freshness badge
        return {}


def _entry(
    source_id: str,
    label: str,
    mode: str,
    as_of: Optional[str],
    upstream: str,
    detail: str = "",
    synthetic_rows: Optional[int] = None,
) -> Dict[str, Any]:
    age = _age_days(as_of)
    return {
        "id": source_id,
        "label": label,
        "mode": mode,
        "as_of": as_of,
        "age_days": round(age, 1) if age is not None else None,
        "staleness": _staleness(source_id, age),
        "upstream": upstream,
        "detail": detail,
        "synthetic_rows": synthetic_rows,
    }


def _mandi_entry() -> Dict[str, Any]:
    # NOTE (docs/history/AUDIT_REPORT.md M-23): mandi.get_mandi_price() is the only function
    # that ever records mode="live" (via last_resolution()/_record()), but
    # nothing in the live request path calls it — the app only ever calls
    # into `mandi_prices.csv` directly. That makes a "live" mandi-price
    # freshness entry permanently unreachable today, so we don't pretend the
    # branch exists here; this always reports "seed". `last_resolution()`'s
    # `live_error` is still meaningful as "why isn't this live" context
    # (e.g. no DATAGOV_API_KEY) even though the "live" outcome can't occur.
    # If get_mandi_price() is wired into the live path in the future, restore
    # a mode == "live" branch here.
    from utils.lazy_import import fetcher

    last_resolution = fetcher("mandi").last_resolution

    resolution = last_resolution()
    key_present = bool(os.getenv("DATAGOV_API_KEY"))
    seed_as_of = _max_column("mandi_prices.csv", "date")
    week = _store_meta().get("price_district_weekly", {}).get("data_through")
    if week:
        # data_through is the Monday of the newest week; its last day is 6 later.
        try:
            seed_as_of = (date.fromisoformat(week) + timedelta(days=6)).isoformat()
        except ValueError:
            pass

    if key_present:
        reason = resolution.get("live_error") or "the live API has not been queried yet"
        live = f"Live daily prices are not in use: {reason}."
    else:
        live = "Live daily prices need DATAGOV_API_KEY, which is not set."
    detail = ("Weekly Agmarknet mandi prices, arrival-weighted per district. " + live)
    return _entry(
        "mandi_prices",
        "Mandi prices",
        "seed",
        seed_as_of,
        "Agmarknet APMC arrivals and prices (India Data Portal, ODC-By)",
        detail,
        _synthetic_rows("mandi_prices.csv"),
    )


def _ml_entry() -> Dict[str, Any]:
    manifest_path = _MODEL_DIR / "manifest.json"
    as_of: Optional[str] = None
    detail = "Planning models trained from the repository seed data."
    if manifest_path.exists():
        try:
            with manifest_path.open("r", encoding="utf-8") as f:
                manifest = json.load(f)
            as_of = (
                manifest.get("trained_at")
                or manifest.get("generated_at")
                or manifest.get("timestamp")
            )
            models = manifest.get("models") or []
            if models:
                detail = f"{len(models)} planning models trained from the repository seed data."
        except (OSError, ValueError):
            pass
    if not as_of:
        as_of = _file_mtime_iso(manifest_path)
    return _entry(
        "ml_models",
        "Prediction models",
        "seed",
        as_of,
        "ml/models/*.joblib",
        detail + " Not independently validated against field trials.",
    )


def describe_sources() -> Dict[str, Any]:
    """Freshness + provenance for every dataset behind the user-facing numbers."""
    sources: List[Dict[str, Any]] = [
        _mandi_entry(),
        _entry(
            "msp",
            "Minimum support price",
            "seed",
            _msp_as_of(),
            "CACP Minimum Support Prices 1998 onward (India Data Portal); sugarcane FRP from CCEA announcements",
            "MSP is announced once per season. Basmati has no MSP, so none is shown for it.",
            _synthetic_rows("msp_prices.csv"),
        ),
        _entry(
            "weather",
            "Weather",
            "seed",
            _weather_as_of(),
            "NASA POWER daily (MERRA-2), seasonal totals per district",
            "Planning uses measured seasonal rainfall and temperature for 1997 "
            "onward. The live Open-Meteo forecast covers only the three pilot regions.",
            _synthetic_rows("weather.csv"),
        ),
        # soil.csv carries no observation date, and its file mtime only reflects
        # when the repo was checked out — reporting that as an age would be
        # inventing precision. Left unknown on purpose.
        _entry(
            "soil",
            "Soil profile",
            "seed",
            None,
            "dataset/soil.csv (static reference profiles)",
            "Region-level reference profiles with no survey date. Draw your farm "
            "boundary to fetch a live SoilGrids profile for your own plot.",
        ),
        _entry(
            "yield_history",
            "Yield history",
            "seed",
            _max_column("yield_history.csv", "year"),
            "DES Area, Production and Yield, district level (India Data Portal, ODC-By)",
            "Official district yields, last ten crop years, used to calibrate forecasts. "
            "DES publishes with a lag of about a year.",
            _synthetic_rows("yield_history.csv"),
        ),
        _ml_entry(),
    ]

    rank = {"stale": 3, "aging": 2, "fresh": 1, "unknown": 0}
    worst = max(sources, key=lambda s: rank.get(s["staleness"], 0))

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "overall": worst["staleness"],
        "any_live": any(s["mode"] == "live" for s in sources),
        "sources": sources,
    }


def source_for(source_id: str) -> Optional[Dict[str, Any]]:
    """Single source record by id, or None if unknown."""
    for entry in describe_sources()["sources"]:
        if entry["id"] == source_id:
            return entry
    return None
