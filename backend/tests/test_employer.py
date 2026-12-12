from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient
import httpx
import jwt

from backend.employer import employer_dashboard
from backend.main import create_app, user_repository
from backend.repository import APIError
from backend.settings import Settings

ORG = "10000000-0000-4000-8000-000000000000"
ACTOR = "20000000-0000-4000-8000-000000000000"
PATH = f"/api/v1/employer/{ORG}"
SETTINGS = Settings(_env_file=None, supabase_url="https://example.com", supabase_publishable_key="test")


def projection():
    return {
        "organization": "Fictional organization", "quarter_start": "2026-07-01", "minimum_cohort": 10,
        "enrollment_code": "EXAMPLE-ONLY", "term_start": "2026-01-01", "term_end": "2026-12-31",
        "months": [
            {"month_start": "2026-07-01", "eligible": 240, "enrolled": None, "engaged": None},
            {"month_start": "2026-08-01", "eligible": 240, "enrolled": 106, "engaged": 80},
            {"month_start": "2026-09-01", "eligible": 240, "enrolled": 120, "engaged": 91},
        ],
        "survey": [
            {"metric": "satisfied", "respondents": 94, "percent": 83},
            {"metric": "fatigue", "respondents": None, "percent": None},
            {"metric": "rest_breaks", "respondents": 94, "percent": 37.2},
        ],
    }


def test_employer_metrics_use_the_published_aggregate_denominators():
    data = employer_dashboard(projection())
    assert data["metrics"]["adoption"] == 50
    assert data["metrics"]["engagement"] == 75.8
    assert data["trend"][0]["adoption"] is None
    assert data["trend"][0]["engagement"] is None
    assert data["satisfaction"] == {"percent": 83, "respondents": 94, "status": "available"}
    assert data["survey"]["challenges"][0] == {
        "key": "fatigue", "label": "Fatigue", "percent": None, "respondents": None, "status": "suppressed",
    }
    assert data["recommendations"][0]["title"] == "Rest breaks"
    assert data["quarter_end"].isoformat() == "2026-09-30"


def test_quarter_parameter_and_export_use_only_the_scoped_projection():
    app = create_app(SETTINGS)
    require_role = AsyncMock()
    rows = AsyncMock(return_value=projection())
    app.dependency_overrides[user_repository] = lambda: SimpleNamespace(require_role=require_role, rows=rows)

    with TestClient(app) as client:
        assert client.get(PATH + "?quarter=2026-07-15").status_code == 422
        assert client.get(PATH + "?quarter=2026-07-01&team=support").status_code == 422
        rows.assert_not_awaited()
        response = client.get(PATH + "?quarter=2026-07-01")
        assert response.json()["synthetic"] is True
        assert response.json()["trend"][0]["engaged"] is None
        assert rows.await_args.args == ("rpc/hercircle_employer_report",)
        assert rows.await_args.kwargs["json"] == {"p_workspace": ORG, "p_quarter": "2026-07-01"}
        pdf = client.get(PATH + "/report?quarter=2026-07-01")
        assert pdf.content.startswith(b"%PDF")
        assert pdf.headers["cache-control"] == "no-store"
        assert "hercircle-quarterly-wellness.pdf" in pdf.headers["content-disposition"]
        rows.side_effect = APIError(404, "checkin_conflict", "Outside membership")
        assert client.get(PATH + "?quarter=2026-07-01").status_code == 404
        assert client.get(PATH + "/report?quarter=2026-07-01").status_code == 404
    assert all(call.args == ("employer",) for call in require_role.await_args_list)


def test_employer_token_cannot_read_patient_or_clinical_apis():
    def supabase(request):
        if request.url.path == "/auth/v1/user":
            return httpx.Response(200, json={"id": ACTOR})
        if request.url.path == "/rest/v1/hercircle_roles":
            return httpx.Response(200, json=[{"role": "employer"}])
        if request.url.path == "/rest/v1/rpc/hercircle_employer_index":
            return httpx.Response(200, json=[{"id": ORG, "name": "Fictional organization", "quarters": ["2026-07-01"]}])
        raise AssertionError(f"Unexpected data access: {request.url.path}")

    token = jwt.encode({"sub": ACTOR, "role": "authenticated", "aud": "authenticated",
                        "iss": "https://example.com/auth/v1", "exp": datetime.now(timezone.utc) + timedelta(minutes=5)},
                       "test-auth-key-never-used-outside-tests")
    app = create_app(SETTINGS, transport=httpx.MockTransport(supabase))
    with TestClient(app) as client:
        assert client.get("/api/v1/employer").status_code == 401
        headers = {"Authorization": "Bearer " + token}
        assert client.get("/api/v1/employer", headers=headers).json()[0]["id"] == ORG
        for path in ["/api/v1/dashboard", "/api/v1/me/symptoms", "/api/v1/clinical/practice",
                     f"/api/v1/clinical/patients/{ORG}/report", "/api/v1/journey"]:
            assert client.get(path, headers=headers).status_code == 403
