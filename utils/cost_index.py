"""Carry the 2021-22 cost-of-cultivation basis forward to today's price level.

dataset/crop_parameters.csv's ``avg_input_cost_inr_per_acre`` is on the basis of
the DES/CACP cost-of-cultivation surveys, whose latest round is 2021-22
(pipelines/sources/costs.py). Prices are 2025-26 mandi prices. Comparing the two
directly flattered every return by the input inflation in between.

The factor is the ratio of two official index values kept in
dataset/cost_index.json (WPI all commodities, 2011-12=100: the 2021-22 average
and the latest month read directly from an official release). The file records
each value's source URL and as-of date, and the figures that were seen but not
used because they could not be verified.

Every profit figure the API returns carries ``cost_basis()`` so a screen can say
which cost year it rests on.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

INDEX_FILE = Path(__file__).resolve().parents[1] / "dataset" / "cost_index.json"


@lru_cache(maxsize=1)
def _index() -> dict[str, Any]:
    with INDEX_FILE.open(encoding="utf-8") as f:
        return json.load(f)


def factor() -> float:
    """Multiplier from survey-year rupees to the latest verified index month."""
    d = _index()
    return round(float(d["current"]["value"]) / float(d["base"]["value"]), 4)


def index_cost(inr: float) -> float:
    """A 2021-22-basis cost in today's rupees, to the nearest rupee."""
    return float(round(float(inr) * factor()))


def cost_basis() -> dict[str, Any]:
    """Which cost year a profit figure rests on (shared API field contract)."""
    d = _index()
    return {
        "survey_year": d["survey_year"],
        "indexed_to": d["current"]["period"],
        "index": d["index"],
        "factor": factor(),
        "base_value": d["base"]["value"],
        "index_value": d["current"]["value"],
        "source": d["current"]["source"],
        "label": f"Costs: {d['survey_year']} survey, indexed to {d['current']['period']} prices (WPI)",
    }


def entered_cost_basis() -> dict[str, Any]:
    """For figures built on costs the farmer typed in (the simulator)."""
    return {
        "survey_year": None,
        "indexed_to": None,
        "index": None,
        "factor": 1.0,
        "source": "costs you entered",
        "label": "Costs: as you entered them",
    }
