"""Scheme eligibility must match current rules.

PM-KISAN's 2-hectare landholding cap was removed in June 2019; all
landholding farmer families qualify, subject to exclusions (income-tax
payers, institutional landholders, some professionals).
"""
from engine.features import match_government_schemes


def test_pmkisan_has_no_area_cap():
    res = match_government_schemes("wheat", "punjab_ludhiana", area_acres=12)
    ids = {s["scheme_id"] for s in res["eligible_schemes"]}
    assert "pmkisan" in ids


def test_scheme_matches_carry_an_as_of_date():
    """Scheme terms change by notification; the UI says how old ours are."""
    import datetime
    from engine.features import match_government_schemes, SCHEMES_AS_OF
    assert datetime.date.fromisoformat(SCHEMES_AS_OF) <= datetime.date.today()
    assert match_government_schemes(crop_id="all", region_id="all", area_acres=3)["as_of"] == SCHEMES_AS_OF
