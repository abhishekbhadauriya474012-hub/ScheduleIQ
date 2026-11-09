import os
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def test_health():
    assert client.get("/health").json() == {"ok": True}


def test_summary_requires_env():
    # Without GEMINI_API_KEY the service must say so, not fake a summary.
    os.environ.pop("GEMINI_API_KEY", None)
    r = client.post("/summary", json={"project_name": "P", "metrics": [{"key": "a", "label": "A", "value": 1}]})
    assert r.status_code == 503
