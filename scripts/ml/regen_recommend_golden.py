"""Regenerate tests/fixtures/recommend_crops_golden*.json from the current ranking.

Run only when a ranking change is deliberate, and add a dated note to the
docstring of tests/test_ml_batch_predict.py saying what moved and why.
Since Phase 2 the ML and heuristic paths give identical output, so both
fixtures are written from the same run.

    python scripts/ml/regen_recommend_golden.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import ml.predict as P  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures"


def main() -> None:
    cases = json.loads((FIXTURES / "recommend_crops_golden.json").read_text(encoding="utf-8"))
    for case in cases:
        case["expected"] = P.recommend_crops(case["region_id"], case["season"], case["budget_per_acre"],
                                             case["area_acres"], top_k=50, include_losses=True)
    text = json.dumps(cases, indent=1)
    for name in ("recommend_crops_golden.json", "recommend_crops_golden_heuristic.json"):
        (FIXTURES / name).write_text(text, encoding="utf-8")
    print(f"wrote {len(cases)} cases")


if __name__ == "__main__":
    main()
