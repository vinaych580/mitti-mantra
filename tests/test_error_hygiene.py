"""Route error mapping, schemes validation and MSP freshness."""
from datetime import date

from fastapi.testclient import TestClient

import backend.main as backend_main
from backend.main import app
from utils import provenance

client = TestClient(app, raise_server_exceptions=False)


def test_unexpected_exception_is_a_generic_500(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("secret path C:/internal/file.csv")

    monkeypatch.setattr(backend_main, "msp_vs_market", boom)
    r = client.get("/api/msp-vs-market/up_lucknow/wheat")
    assert r.status_code == 500
    assert "secret" not in r.text and "internal" not in r.text


def test_input_errors_stay_4xx(monkeypatch):
    def bad(*a, **k):
        raise ValueError("No MSP data for nonsense")

    monkeypatch.setattr(backend_main, "msp_vs_market", bad)
    r = client.get("/api/msp-vs-market/up_lucknow/nonsense")
    assert r.status_code == 400
    assert "nonsense" in r.json()["detail"]


def test_key_error_is_a_safe_400(monkeypatch):
    def bad(*a, **k):
        raise KeyError("wheat_x")

    monkeypatch.setattr(backend_main, "msp_vs_market", bad)
    assert client.get("/api/msp-vs-market/a/b").status_code == 400


def test_500_is_logged_with_route_and_type(monkeypatch, caplog):
    monkeypatch.setattr(backend_main, "msp_vs_market", lambda *a, **k: (_ for _ in ()).throw(OSError("x")))
    with caplog.at_level("ERROR", logger="FastAPIIntegration"):
        client.get("/api/msp-vs-market/a/b")
    rec = [r for r in caplog.records if getattr(r, "route", None)]
    assert rec and rec[0].route == "get_msp_comparison" and rec[0].exc_type == "OSError"


def test_schemes_reject_bad_area():
    assert client.get("/api/government-schemes?area_acres=-5").status_code == 422
    assert client.get("/api/government-schemes?area_acres=0").status_code == 422
    assert client.get("/api/government-schemes?area_acres=1e9").status_code == 422
    assert client.get("/api/government-schemes?area_acres=3").status_code == 200


def test_removed_dead_endpoints():
    assert client.post("/api/ml/train").status_code in (404, 405)
    assert client.post("/api/expense/log", json={}).status_code in (404, 405)


def test_msp_as_of_is_announcement_date_not_marketing_year():
    # Rabi 2027-28 MSP was announced 30 Sep 2026; "now" is after that.
    assert provenance._msp_as_of(date(2026, 11, 30)) == "2026-09-30"
    # Before the announcement, it must not claim a date in the future.
    assert provenance._msp_as_of(date(2026, 6, 1)) == "2026-05-13"


def test_msp_freshness_age_is_relative_to_today():
    msp = next(e for e in provenance.describe_sources()["sources"] if e["id"] == "msp")
    assert not msp["as_of"].startswith("2027")
    assert msp["age_days"] > 0 or msp["as_of"] == date.today().isoformat()
