"""/api/ml/status?light=1 answers from the JSON reports without loading models.

The landing page reads only the training figures; loading every model group
there made each cold instance that served the page seconds slower.
"""
from fastapi.testclient import TestClient

import ml.predict as pred
from backend.main import app

client = TestClient(app)


def test_light_status_does_not_load_models(monkeypatch):
    calls = []
    monkeypatch.setattr(pred, "_load_ml_models", lambda: calls.append(1))
    r = client.get("/api/ml/status?light=1")
    assert r.status_code == 200
    assert calls == []
    body = r.json()
    assert isinstance(body["yield_model_loaded"], bool)
    assert "training_report" in body


def test_full_status_still_loads_models(monkeypatch):
    calls = []
    monkeypatch.setattr(pred, "_load_ml_models", lambda: calls.append(1))
    assert client.get("/api/ml/status").status_code == 200
    assert calls == [1]
