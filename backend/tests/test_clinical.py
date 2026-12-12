from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from backend.clinical import BriefSelection, briefing_context, clinical_snapshot, make_brief
from backend.main import create_app, user_repository
from backend.repository import APIError
from backend.settings import Settings

IDENTITY = "10000000-0000-4000-8000-000000000000"


def fixture():
    return {
        "patient": "Synthetic Maya", "stage": "perimenopause", "appointment_on": None,
        "scopes": ["profile", "lab", "symptom", "sleep", "reports", "brief_ai"], "revision": "current",
        "window_start": "2026-11-08", "window_end": "2026-12-07",
        "entries": [{"id": "lab", "kind": "lab", "label": "Fictional thyroid result", "observed_on": "2026-12-06",
                     "created_at": "2026-12-06T00:00:00Z", "source": "csv", "details": {"value": 0, "unit": "mIU/L"}}],
        "voice": [{"id": "voice", "confirmed_at": "2026-12-07T12:00:00Z",
                   "observations": [{"label": "Hot flashes", "category": "symptom", "presence": "present", "frequency": "twice"}]}],
    }


def test_brief_preserves_zero_and_filters_hallucinated_source_ids():
    data = clinical_snapshot(fixture())
    assert data["entries"][0]["observed_on"] is None
    assert data["entries"][1]["details"]["value"] == 0
    brief = make_brief(data, BriefSelection(source_ids=["unknown", "lab"], topics=["lab", "treatment"]))
    assert [row["id"] for row in brief["facts"]] == ["lab", "voice:0"]
    assert brief["topics"] == ["Laboratory results and patient questions"]
    assert "Sleep disruptions and energy" in brief["missing"]


def test_briefing_context_includes_older_sections_when_recent_entries_are_repetitive():
    data = clinical_snapshot(fixture())
    recent_symptoms = [{**data["entries"][0], "id": f"Recent-{i}"} for i in range(40)]
    context = briefing_context([*recent_symptoms, data["entries"][1]])
    assert context["categories"] == ["lab", "symptom"]
    assert [record["id"] for record in context["records"]] == ["Recent-0", "Recent-1", "Recent-2", "lab"]


def test_patient_can_preview_and_save_all_clinical_sharing_options():
    app = create_app(Settings(_env_file=None, supabase_url="https://example.com", supabase_publishable_key="test"))
    repo = SimpleNamespace(require_role=AsyncMock(), rows=AsyncMock(side_effect=[fixture(), {"id": IDENTITY}]))
    app.dependency_overrides[user_repository] = lambda: repo
    scopes = ["profile", "mood", "period", "sleep", "symptom", "treatment", "lab", "quality_of_life", "reports", "brief_ai"]

    with TestClient(app) as client:
        preview = client.post(f"/api/v1/clinical/connections/{IDENTITY}/preview", json={"scopes": scopes})
        response = client.put(f"/api/v1/clinical/connections/{IDENTITY}/sharing", json={"scopes": scopes})

    assert preview.status_code == 200
    assert response.status_code == 200
    assert [call.args for call in repo.require_role.await_args_list] == [("patient",), ("patient",)]
    assert repo.rows.await_args_list[0].kwargs["json"]["p_scopes"] == scopes
    assert repo.rows.await_args.kwargs["json"]["p_data"]["scopes"] == scopes


def test_report_is_rechecked_and_ai_cache_uses_current_consent(monkeypatch):
    app = create_app(Settings(_env_file=None, supabase_url="https://example.com", supabase_publishable_key="test",
                              groq_api_key="test"))
    current = fixture()
    repo = SimpleNamespace(actor="clinician", require_role=AsyncMock())

    async def rows(*args, **kwargs):
        if current.get("revoked"):
            raise APIError(404, "not_found", "Revoked")
        return deepcopy(current)

    repo.rows = rows
    app.dependency_overrides[user_repository] = lambda: repo
    monkeypatch.setattr("backend.clinical.GroqProvider", lambda *args: SimpleNamespace(client=SimpleNamespace(close=AsyncMock())))
    provider = AsyncMock(return_value=(BriefSelection(source_ids=["lab"], topics=["lab"]), None))
    monkeypatch.setattr("backend.clinical.completion", provider)
    path = f"/api/v1/clinical/patients/{IDENTITY}"
    with TestClient(app) as client:
        assert client.get(path + "?days=2").status_code == 422
        assert client.get(path + "?days=7").status_code == 200
        assert client.get(path).json()["brief"]["ai"] is False
        assert client.post(path + "/brief?days=30").json()["ai"] is True
        assert client.get(path).json()["brief"]["ai"] is True
        assert provider.await_count == 1
        pdf = client.get(path + "/report?days=30")
        assert pdf.headers["content-type"] == "application/pdf" and pdf.content.startswith(b"%PDF")
        current["revision"] = "next"
        current["scopes"].remove("lab")
        current["entries"] = []
        assert client.get(path).json()["brief"]["ai"] is False
        assert client.get(path).json()["entries"][0]["label"] == "Hot flashes"
        current["scopes"].remove("reports")
        assert client.get(path + "/report").status_code == 403
        current["revoked"] = True
        assert client.get(path).status_code == 404
        assert client.get(path + "/report").status_code == 404
