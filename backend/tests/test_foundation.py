from datetime import datetime, timedelta, timezone
from pathlib import Path
import shutil

from fastapi.testclient import TestClient
import httpx
import jwt
from pydantic import ValidationError
import pytest

from backend.main import create_app
from backend.prompt_manager import AISettings, PromptManager, PROMPT_NAMES
from backend.settings import Settings

ACTOR = "6e28ccbc-bdb5-46b4-8f8d-3d239a340439"
ISSUER = "https://demo.example.com/auth/v1"
PROFILE = {"id": ACTOR, "preferred_name": "Maya Demo", "timezone": "America/Chicago", "life_stage": None}
NOW = datetime.now(timezone.utc)
CONFIG = Settings(_env_file=None, supabase_url="https://demo.example.com",
                  supabase_publishable_key="mock-publishable-key")


def token(**claims):
    defaults = {"iss": ISSUER, "sub": ACTOR, "exp": NOW + timedelta(hours=1),
                "aud": "authenticated", "role": "authenticated"}
    return jwt.encode(defaults | claims, "unit-only-not-a-real-key-long-enough")


def mock_app(role="patient", database_ready=True):
    def respond(request):
        path = request.url.path
        assert request.headers["apikey"] == "mock-publishable-key"
        if path == "/auth/v1/settings":
            return httpx.Response(200, json={"external": {}})
        if path == "/auth/v1/user":
            if request.headers["Authorization"] == "Bearer rejected":
                return httpx.Response(401)
            return httpx.Response(200, json={"id": ACTOR})
        if path == "/rest/v1/hercircle_roles" and "Authorization" not in request.headers:
            return httpx.Response(401 if database_ready else 404,
                                  json={"code": "42501" if database_ready else "PGRST205"})

        assert request.headers["Authorization"].startswith("Bearer ")
        if path.endswith("/hercircle_roles"):
            return httpx.Response(200, json=[{"role": role}])
        if path.endswith("/hercircle_profiles"):
            return httpx.Response(200, json=[PROFILE])
        if path.endswith("/hercircle_processing_consents") and request.method == "PATCH":
            assert request.url.params["select"] == "purpose,granted,policy_version,changed_at"
            return httpx.Response(200, json=[{"purpose": "voice_processing", "granted": False,
                                              "policy_version": "demo-v1", "changed_at": NOW.isoformat()}])
        if path.endswith("/hercircle_confirmed_symptoms"):
            assert request.url.params["patient_id"] == f"eq.{ACTOR}"
        return httpx.Response(200, json=[])

    return create_app(CONFIG, transport=httpx.MockTransport(respond))


def test_startup_readiness_and_cors():
    with TestClient(mock_app()) as client:
        assert client.app.state.prompts.current().settings.voice == "autumn"
        assert client.get("/api/v1/health").json() == {"status": "ok"}
        assert client.get("/api/v1/ready").json() == {"status": "ready"}
        response = client.options("/api/v1/me", headers={
            "Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization",
        })
        assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
    with TestClient(mock_app(database_ready=False)) as client:
        assert client.get("/api/v1/ready").status_code == 503


@pytest.mark.parametrize("headers", [
    {},
    {"Authorization": "Bearer rejected"},
    {"Authorization": f"Bearer {token(exp=NOW - timedelta(seconds=1))}"},
    {"Authorization": f"Bearer {token(iss='https://other.example.com/auth/v1')}"},
    {"Authorization": f"Bearer {token(aud='anon')}"},
    {"Authorization": f"Bearer {token(sub='af05a99c-b040-4676-bfdd-a29696412326')}"},
])
def test_rejects_unverified_sessions(headers):
    with TestClient(mock_app()) as client:
        response = client.get("/api/v1/me", headers=headers)
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "invalid_session"
        assert response.headers["x-request-id"] == response.json()["error"]["request_id"]


@pytest.mark.parametrize("role", ["patient", "family", "clinician", "employer"])
def test_portals_and_patient_scope(role):
    headers = {"Authorization": f"Bearer {token()}"}
    with TestClient(mock_app(role)) as client:
        assert client.get("/api/v1/me", headers=headers).json()["roles"] == [role]
        assert client.get(f"/api/v1/portals/{role}", headers=headers).status_code == 200
        other = "family" if role == "patient" else "patient"
        assert client.get(f"/api/v1/portals/{other}", headers=headers).status_code == 403
        assert client.get("/api/v1/me/symptoms", headers=headers).status_code == (200 if role == "patient" else 403)
        consent = client.put("/api/v1/me/consents/voice_processing", headers=headers,
                             json={"granted": False, "policy_version": "demo-v1"})
        assert consent.status_code == (200 if role == "patient" else 403)


def test_environment_and_request_validation(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://configured.example.com")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "test-value")
    assert "configured.example.com" in str(Settings(_env_file=None).supabase_url)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, supabase_url="https://configured.example.com/path")
    with pytest.raises(ValidationError):
        Settings(_env_file=None, hercircle_cors_origins="*")
    with TestClient(mock_app()) as client:
        response = client.put("/api/v1/me/profile", headers={"Authorization": f"Bearer {token()}"},
                              json={"preferred_name": "Maya", "timezone": "invalid", "role": "employer"})
        assert response.status_code == 422
        assert {entry["path"] for entry in response.json()["error"]["field_errors"]} == {"body.role", "body.timezone"}


def test_prompt_snapshots_and_hot_reload(tmp_path):
    backend = Path(__file__).resolve().parents[1]
    prompt_dir = tmp_path / "prompts"
    shutil.copytree(backend / "prompts", prompt_dir)
    config = tmp_path / "settings.yaml"
    shutil.copy(backend / "config/ai_settings.yaml", config)
    manager = PromptManager(prompt_dir, config, hot_reload=True)
    pinned = PromptManager(prompt_dir, config, hot_reload=False)
    baseline = manager.current()
    assert set(baseline.prompts) == set(PROMPT_NAMES)
    assert isinstance(baseline.settings, AISettings)
    conversation = prompt_dir / "conversation.md"
    conversation.write_text("<!-- version: 2 -->\nUpdated fictional prompt.")
    updated = manager.current()
    assert updated.prompts["conversation"].version == "2"
    assert updated.prompts["conversation"].sha256 != baseline.prompts["conversation"].sha256
    assert updated.prompts["extraction"] is not baseline.prompts["extraction"]
    assert updated.prompts["extraction"] == baseline.prompts["extraction"]
    assert pinned.current() is pinned.bundle
    conversation.write_text("Missing version marker")
    assert manager.current() is updated


def test_seed_is_idempotent_and_preserves_privileged_boundary(monkeypatch, capsys):
    import importlib
    from uuid import uuid4

    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "scripts"))
    seeder = importlib.import_module("seed_demo")
    users = {}
    writes = []

    def respond(request):
        import json

        path = request.url.path
        if path == "/auth/v1/admin/users":
            if request.method == "GET":
                return httpx.Response(200, json={"users": list(users.values())})
            payload = json.loads(request.content)
            assert payload["email_confirm"] is True
            assert payload["app_metadata"] == {"hercircle_seed": seeder.MARKER}
            record = {"email": payload["email"], "id": str(uuid4()), "email_confirmed_at": NOW.isoformat(),
                      "app_metadata": payload["app_metadata"]}
            assert record["email"] not in users
            users[record["email"]] = record
            return httpx.Response(200, json=record)
        if request.method == "POST":
            assert request.headers["Prefer"] == "resolution=ignore-duplicates,return=minimal"
            writes.append((path, request.content))
        return httpx.Response(200, json=[])

    with httpx.Client(base_url="https://mock.example.com", transport=httpx.MockTransport(respond)) as client:
        seeder.seed(client, "unit-test-password")
        count = len(writes)
        seeder.seed(client, "some-other-password")
        assert len(users) == 5
        assert writes[:count] == writes[count:]
        first = next(iter(users.values()))
        first["app_metadata"] = {}
        with pytest.raises(seeder.SeedError, match="reserved demo email"):
            seeder.seed(client, "unit-test-password")
    assert "unit-test-password" not in capsys.readouterr().out
