from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest

from backend.health_dashboard import module_payload
from backend.health_import import parse_import
from backend.health_models import Lab, Period
from backend.health_patterns import build_patterns, cycle_summary, voice_entries
from backend.main import create_app, user_repository
from backend.repository import APIError
from backend.settings import Settings

TODAY = date(2026, 12, 6)
PATIENT = "cccccccc-2222-4222-8222-cccccccccccc"
ENTRY = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa"


def row(kind, fields, ago=0, identity="entry", private=False):
    day = (TODAY - timedelta(days=ago)).isoformat()
    return {"id": identity, "kind": kind, "label": "Fictional record", "details": fields, "private": private,
            "observed_on": day, "created_at": day + "T00:00:00Z", "source": "manual", "version": 1}


def test_voice_projection_preserves_provenance_and_does_not_infer_date_or_measurement():
    source = {"id": "record", "confirmed_at": "2026-12-06T09:30:00Z", "observations": [
        {"label": "night sweats", "category": "symptom", "timing": "historical", "presence": "present"},
        {"label": "brain fog", "category": "cognition"},
        {"label": "spotting", "category": "cycle"},
        {"label": "urinary urgency", "category": "symptom"},
    ]}
    entries = list(voice_entries([source]))
    assert [entry["kind"] for entry in entries] == ["sleep", "mood", "period", "symptom"]
    assert all(entry["source"] == "voice" and entry["observed_on"] is None for entry in entries)
    assert entries[0]["details"]["timing"] == "historical"
    assert entries[-1]["private"]
    assert build_patterns(entries, TODAY) == []
    assert cycle_summary(entries) == []


def test_cycles_use_distinct_starts_and_never_predict():
    rows = [row("period", {"start_on": day}) for day in ["2026-09-10", "2026-09-10", "2026-10-08", "2026-11-08"]]
    assert [entry["days"] for entry in cycle_summary(rows)] == [28, 31]
    with pytest.raises(ValidationError):
        Period(start_on="2026-12-05", end_on="2026-12-01")


def test_voice_cycle_boundary_requires_unambiguous_reported_full_date():
    observations = [
        {"category": "cycle", "label": "period", "presence": "present", "evidence": "My period started October 8th, 2026."},
        {"category": "cycle", "label": "period", "presence": "present", "evidence": "My period began on 2026-11-08."},
        {"category": "cycle", "label": "period", "presence": "present", "evidence": "My period started December 4."},
        {"category": "cycle", "label": "period", "presence": "absent", "evidence": "My period started 2026-12-01."},
    ]
    rows = list(voice_entries([{"id": "voice", "confirmed_at": "2026-12-06T00:00:00Z", "observations": observations}]))
    assert [item["observed_on"] for item in rows] == ["2026-10-08", "2026-11-08", None, None]
    assert cycle_summary(rows)[0]["days"] == 31


def test_lab_units_range_and_hormonal_filter():
    assert Lab(value=2, unit="µIU/mL", reference_high=8).unit == "µIU/mL"
    for values in ({"value": 2}, {"reference_low": 8, "reference_high": 4, "unit": "ng/mL"},
                   {"value": float("inf"), "unit": "ng/mL"}):
        with pytest.raises(ValidationError):
            Lab(**values)
    labs = [row("lab", {"category": name}, identity=name) for name in ("hormonal", "thyroid")]
    assert [item["id"] for item in module_payload(labs, "cycle-hormones", False)["entries"]] == ["hormonal"]


def test_import_validates_and_canonicalizes_csv_and_xml_retries():
    header = "kind,observed_on,label,details,private,source_ref\n"
    record = 'sleep,2026-12-06,Synthetic sleep,"{""hours"":7}",false,test-ref\n'
    csv, total = parse_import("csv", header + record + record)
    xml, _ = parse_import("xml", '<records><record><kind>sleep</kind><observed_on>2026-12-06</observed_on>'
                          '<label>Synthetic sleep</label><details>{"hours":7}</details><source_ref>test-ref</source_ref></record></records>')
    assert len(csv) == 1 and total == 2
    assert csv[0]["source_key"] == xml[0]["source_key"]
    assert csv[0]["source"] == "csv" and xml[0]["source"] == "xml"
    with pytest.raises(APIError, match="invalid"):
        parse_import("csv", header + record.replace('""hours"":7', '""hours"":77'))
    with pytest.raises(APIError):
        parse_import("xml", '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><records>&x;</records>')


def test_associations_use_only_complete_day_matches_and_keep_exact_sources():
    entries = []
    for ago, hours, rating in [(0, 9, 8), (1, 8, 7), (2, 8, 6), (3, 4, 3), (4, 5, 4), (5, 4, 2)]:
        entries += [row("sleep", {"hours": hours}, ago, f"s{ago}"), row("mood", {"mood": rating}, ago, f"m{ago}")]
    entries += [row("mood", {"mood": 0}, 6, "missing"), row("sleep", {"hours": 2}, 6, "private", private=True)]
    result = next(pattern for pattern in build_patterns(entries, TODAY) if pattern["id"] == "sleep-mood")
    assert result["sample_size"] == 6
    assert result["values"]["mood_on_shorter_sleep_days"] == 3
    assert result["values"]["mood_on_other_days"] == 7
    assert set(result["source_ids"]) == {f"{prefix}{day}" for prefix in ("s", "m") for day in range(6)}


def test_treatment_alignment_and_overlay_exclude_private_and_missing_values():
    entries = [row("treatment", {"start_on": "2026-12-04", "end_on": "2026-12-06"}, identity="treatment")]
    entries += [row("symptom", {"severity": value}, ago, f"s{ago}") for ago, value in [(0, 2), (1, 4), (3, 8), (4, 6)]]
    entries.append(row("symptom", {"severity": 10}, 2, "private", True))
    assert len(module_payload(entries, "treatments-labs", False)["symptom_overlay"]) == 4
    pattern = next(p for p in build_patterns(entries, TODAY) if p["id"] == "symptoms-around-treatment")
    assert pattern["values"]["before_start"] == 7 and pattern["values"]["on_or_after_start"] == 3
    assert "treatment" in pattern["source_ids"] and "private" not in pattern["source_ids"]


def test_dashboard_routes_require_patient_and_project_confirmed_checkins():
    settings = Settings(_env_file=None, supabase_url="https://example.com", supabase_publishable_key="test")
    app = create_app(settings)
    calls = []
    class Repo:
        actor = PATIENT
        role = "patient"

        async def profile(self):
            return SimpleNamespace(timezone="America/Chicago")

        async def require_role(self, role):
            if role != self.role:
                raise APIError(403, "forbidden", "Forbidden")

        async def rows(self, table, *, params=None, method="GET", json=None, **kwargs):
            calls.append((table, params, method, json))
            if table.endswith("confirmed_checkins"):
                return [{"id": "voice", "confirmed_at": "2026-12-06T09:30:00Z",
                         "observations": [{"label": "night sweats", "category": "sleep"}]}]
            if method == "POST":
                return [json]
            return []

    repo = Repo()
    app.dependency_overrides[user_repository] = lambda: repo
    with TestClient(app) as client:
        response = client.get("/api/v1/dashboard/modules/sleep-energy")
        assert response.status_code == 200
        assert response.json()["entries"][0]["source"] == "voice"
        assert "+00:00" in calls[1][1]["and"]
        assert all(params["patient_id"] == f"eq.{PATIENT}" for _, params, _, _ in calls)
        response = client.post("/api/v1/dashboard/entries", json={
            "id": ENTRY, "kind": "symptom", "label": "Urinary urgency", "observed_on": "2026-12-06",
        })
        assert response.status_code == 201 and response.json()["private"] is True
        repo.role = "family"
        assert client.get("/api/v1/dashboard").status_code == 403


@pytest.mark.asyncio
async def test_import_reuses_owner_identities_and_preserves_existing_edits():
    from backend.health_dashboard import HealthRepository

    class Repo:
        actor = PATIENT
        stored = {}

        async def rows(self, table, *, params=None, method="GET", json=None, headers=None):
            if method == "POST":
                for entry in json:
                    self.stored[entry["source_key"]] = entry
                return json
            assert params["patient_id"] == f"eq.{PATIENT}"
            return list(self.stored.values())
    health = HealthRepository(Repo())
    raw = "kind,observed_on,label,source_ref\nsleep,2026-12-06,Synthetic nap,example\n"
    assert await health.import_rows("csv", raw) == {"inserted": 1, "duplicates": 0, "conflicts": 0}
    assert await health.import_rows("csv", raw) == {"inserted": 0, "duplicates": 1, "conflicts": 0}
    changed = raw.replace("Synthetic nap", "Changed description")
    assert await health.import_rows("csv", changed) == {"inserted": 0, "duplicates": 0, "conflicts": 1}
    assert next(iter(health.repo.stored.values()))["label"] == "Synthetic nap"


def test_daily_snapshot_distinguishes_latest_mood_weekly_average_and_missing_days():
    from backend.health_patterns import daily_snapshot

    rows = [
        {**row("mood", {"mood": 3}, identity="older"), "created_at": "2026-12-06T09:00:00Z"},
        {**row("mood", {"mood": 7}, identity="newer"), "created_at": "2026-12-06T10:00:00Z"},
        row("sleep", {"hours": 6.5}, ago=1),
        row("symptom", {"severity": 4}, ago=1, private=True),
        row("mood", {"mood": 0}, ago=2),
    ]
    result = daily_snapshot(rows, TODAY)
    assert result["today"]["mood"] == 7
    assert result["yesterday"]["sleep_hours"] == 6.5
    assert result["yesterday"]["symptoms"] == []
    assert result["week"][-1]["mood"] == 5
    assert result["week"][-3]["mood"] == 0
    assert result["week"][-4]["mood"] is None


def test_recent_checkins_use_save_timestamp_and_keep_private_labels_off_home():
    from backend.health_dashboard import recent_checkins

    checkins = recent_checkins([
        {"id": "one:0", "source": "voice", "created_at": "2026-12-06T19:30:00Z", "observed_on": None,
         "label": "Hot flashes", "kind": "symptom", "private": False, "details": {"severity": 7}},
        {"id": "one:1", "source": "voice", "created_at": "2026-12-06T19:30:00Z", "observed_on": None,
         "label": "Private note", "kind": "symptom", "private": True, "details": {}},
        {"id": "two", "source": "manual", "created_at": "2026-12-06T20:30:00Z",
         "label": "Mood", "kind": "mood", "private": False, "details": {}},
    ])
    assert checkins == [{"id": "one", "confirmed_at": "2026-12-06T19:30:00Z", "private_count": 1,
                         "observations": [{"label": "Hot flashes", "kind": "symptom",
                                           "severity": 7, "presence": None}]}]


@pytest.mark.asyncio
async def test_history_filters_observed_dates_without_dropping_recent_receipt():
    from backend.health_dashboard import HealthRepository

    class Repo:
        actor = PATIENT

        async def rows(self, table, *, params):
            if table.endswith("confirmed_checkins"):
                assert "confirmed_at.lt.2026-12-07T06:00:00+00:00" in params["and"]
                return [{"id": "recent", "confirmed_at": "2026-12-06T12:30:00Z", "observations": [
                    {"category": "cycle", "label": "Period", "presence": "present",
                     "evidence": "My period started on 2026-09-01."},
                ]}]
            return []

    rows, _, receipts = await HealthRepository(Repo()).overview(TODAY - timedelta(days=29), TODAY,
                                                                  ZoneInfo("America/Chicago"))
    assert rows == []
    assert receipts[0]["id"] == "recent"


def test_dashboard_and_module_use_same_patient_local_day(monkeypatch):
    from backend import health_dashboard

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 7, 3, tzinfo=timezone.utc).astimezone(tz)

    class Repo:
        actor = PATIENT

        async def require_role(self, role):
            assert role == "patient"

        async def profile(self):
            return SimpleNamespace(timezone="America/Chicago")

        async def rows(self, table, *, params):
            if table.endswith("confirmed_checkins"):
                assert "lt.2026-12-07T06:00:00+00:00" in params["and"]
            else:
                assert "lte.2026-12-06" in params["and"]
            return []

    monkeypatch.setattr(health_dashboard, "datetime", Clock)
    app = create_app(Settings(_env_file=None, supabase_url="https://example.com", supabase_publishable_key="test"))
    app.dependency_overrides[user_repository] = Repo
    with TestClient(app) as client:
        assert client.get("/api/v1/dashboard").json()["window_end"] == "2026-12-06"
        assert client.get("/api/v1/dashboard/modules/sleep-energy?days=30").status_code == 200
