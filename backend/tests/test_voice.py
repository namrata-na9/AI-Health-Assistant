import io
from types import SimpleNamespace
import wave

import pytest

from backend.audio import Limits, audio_type, combine_wav, playable_wav, speech_parts, speech_segment
from backend.repository import APIError

CONFIG = SimpleNamespace(max_audio_bytes=300000, max_audio_seconds=1)


def fixture_wav():
    stream = io.BytesIO()
    with wave.open(stream, "wb") as output:
        output.setparams((1, 2, 16000, 0, "NONE", ""))
        output.writeframes(b"\x01\x02" * 100)
    return stream.getvalue()


def test_audio_limits_and_mime():
    audio = fixture_wav()
    assert audio_type("audio/wav", audio, CONFIG)[0] == "recording.wav"
    for data, code in ((b"", 422), (bytes(300001), 413), (b"jpeg", 415)):
        with pytest.raises(APIError) as caught:
            audio_type("audio/wav", data, CONFIG)
        assert caught.value.status == code


def test_streaming_wav_and_speech_bounds():
    audio = bytearray(fixture_wav())
    audio[4:8] = audio[40:44] = b"\xff" * 4
    assert playable_wav(bytes(audio)) == fixture_wav()
    assert speech_segment("A short question", 10) == "A short"
    assert list(speech_parts("A short question", 10)) == ["A short", "question"]
    with wave.open(io.BytesIO(combine_wav([fixture_wav(), fixture_wav()]))) as wav:
        assert wav.getnframes() == 200


def test_limit():
    limiter = Limits()
    limiter.take("patient", "stt", 1)
    with pytest.raises(APIError) as caught:
        limiter.take("patient", "stt", 1)
    assert caught.value.status == 429


def test_fictional_evaluation_fixtures():
    import json
    from pathlib import Path

    from backend.voice_ai import grounded, local_reply
    from backend.voice_schemas import Observation

    dataset = json.loads((Path(__file__).resolve().parents[1] / "evaluations/phase2.json").read_text())
    for example in dataset:
        if "disposition" in example:
            assert local_reply(example["text"]).disposition == example["disposition"]
            continue
        item = Observation(category="symptom", label=example["label"],
                           presence=example.get("presence", "present"), timing=example.get("timing", "unknown"),
                           frequency="daily", severity=8, severity_scale="0-10", bother=None, duration=None, onset=None,
                           details=None, evidence=example["text"], turn_id=example["id"])
        rows = grounded([item], [{"id": example["id"], "text": example["text"], "kind": "ordinary"}])
        if example.get("excluded"):
            assert rows == []
        else:
            clean, = rows
            assert clean.timing == example["timing"]
            assert clean.presence == example["presence"]
            assert clean.severity is clean.frequency is clean.severity_scale is None


def test_prompt_template_and_validation():
    from pydantic import ValidationError

    from backend.prompt_manager import render_template
    from backend.voice_schemas import Extraction
    assert render_template("{{max_characters}}", {"max_characters": "{{other}}"}) == "{{other}}"
    with pytest.raises(ValueError):
        render_template("{{absent}}", {})
    with pytest.raises(ValidationError):
        Extraction.model_validate({"observations": [{"label": "fictional"}]})


def test_route_pipeline_with_mocked_provider_and_repository(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from uuid import UUID

    from fastapi.testclient import TestClient

    from backend.main import create_app, user_repository
    from backend.settings import Settings
    from backend.voice_schemas import CheckinReply

    import backend.prompt_manager as prompt_manager

    # This test walks the numeric follow-ups, which are off by default (ai_settings.yaml ask_frequency)
    load = prompt_manager.yaml.safe_load

    def with_frequency(raw):
        data = load(raw)
        data["conversation"]["ask_frequency"] = True
        data["conversation"]["close_after_anything_else"] = False
        data["conversation"]["min_questions"] = 0
        return data

    monkeypatch.setattr(prompt_manager.yaml, "safe_load", with_frequency)
    actor = UUID("11111111-1111-4111-8111-111111111111")
    checkin_id = "22222222-2222-4222-8222-222222222222"
    state = {}
    effects = []
    grants = {"conversational_ai", "voice_processing"}

    class Repo:
        async def require_role(self, role):
            assert role == "patient"

        async def consents(self):
            return [SimpleNamespace(purpose=name, granted=True) for name in grants]

        async def confirmed_context(self, limit):
            raise AssertionError("History requires its own consent")

        async def rows(self, table, *, method="GET", params=None, json=None, **kw):
            if table == "rpc/hercircle_purge_my_checkins":
                return None
            if table == "rpc/hercircle_confirm_checkin":
                effects.append(json)
                return {"observations": json["p_observations"]}
            if method == "POST":
                state.update(id=checkin_id, version=1, state="active", observations=[], **json)
            if method == "PATCH":
                assert params["version"] == f"eq.{state['version']}"
                state.update(json)
            if method == "GET" and params["id"] != f"eq.{checkin_id}":
                return []
            return [dict(state)]

    repo = Repo()
    repo.actor = actor
    app = create_app(Settings(_env_file=None, supabase_url="https://example.com", supabase_publishable_key="mock",
                              cartesia_api_key="mock", cartesia_voice_id="mock"))
    app.dependency_overrides[user_repository] = lambda: repo

    async def model(**kwargs):
        response_name = kwargs["response_format"]["json_schema"]["name"]
        if response_name == "extraction":
            import json
            material = json.loads(kwargs["messages"][1]["content"])["patient_turns"]
            value = {"observations": [{
                "category": "symptom", "label": "hot flashes", "presence": "present", "timing": "current",
                "frequency": None, "severity": None, "severity_scale": None, "bother": None, "duration": None, "onset": None,
                "details": None, "evidence": material[0]["text"], "turn_id": material[0]["id"],
            }]}
            content = json.dumps(value)
        else:
            import json
            turn = json.loads(kwargs["messages"][1]["content"])
            assert turn["previous_step"] in {"symptoms", "anything_else"}
            adding = turn["previous_step"] == "anything_else"
            content = CheckinReply(text="Thanks for adding that. Anything else?", disposition="ordinary",
                                   step="anything_else" if adding else "severity",
                                   focus_quote=None if adding else "hot flashes").model_dump_json()
        return SimpleNamespace(choices=[SimpleNamespace(finish_reason="stop", message=SimpleNamespace(content=content))],
                               usage=None)

    ai = SimpleNamespace(client=SimpleNamespace(close=AsyncMock(), chat=SimpleNamespace(
        completions=SimpleNamespace(create=model))), speak=AsyncMock(return_value=fixture_wav()),
        transcribe=AsyncMock(return_value="Today I had hot flashes."))
    with TestClient(app) as client:
        app.state.voice_provider = lambda: ai
        start = client.post("/api/v1/conversations")
        assert start.status_code == 201
        session = start.json()
        path = f"/api/v1/conversations/{session['id']}"
        reply = session["turns"][0]["id"]
        speech = client.post(f"{path}/turns/{reply}/speech")
        assert speech.headers["content-type"] == "audio/wav"
        assert speech.headers["server-timing"].startswith("tts;dur=")
        headers = {"Accept": "audio/x-hercircle-pcm"}

        async def cartesia_stream(*args):
            yield b"\x01\x00"
            yield b"\x02\x00"

        monkeypatch.setattr("backend.cartesia_voice.stream_speech", cartesia_stream)
        streamed = client.post(f"{path}/turns/{reply}/speech", headers=headers)
        assert streamed.headers["content-type"] == "audio/x-hercircle-pcm"
        assert streamed.headers["server-timing"].startswith("tts_first_audio;dur=")
        assert streamed.content == b"\x01\x00\x02\x00"
        assert ai.speak.await_count == 1

        async def timed_out(*args):
            raise TimeoutError
            yield b""

        monkeypatch.setattr("backend.cartesia_voice.stream_speech", timed_out)
        fallback = client.post(f"{path}/turns/{reply}/speech", headers=headers)
        assert fallback.headers["content-type"] == "audio/wav"
        assert ai.speak.await_count == 2
        grants.remove("voice_processing")
        result = client.post("/api/v1/voice/transcriptions", files={"audio": ("fake.wav", fixture_wav(), "audio/wav")})
        assert result.status_code == 403
        ai.transcribe.assert_not_awaited()
        grants.add("voice_processing")
        result = client.post("/api/v1/voice/transcriptions", files={"audio": ("fake.wav", fixture_wav(), "audio/wav")})
        assert result.json()["text"] == "Today I had hot flashes."
        for text, step in ((result.json()["text"], "severity"), ("About seven.", "frequency"),
                           ("Three times.", "anything_else"), ("Appetite change.", "anything_else"), ("No.", "review")):
            sent = client.post(f"{path}/turns", json={"text": text, "source": "reviewed_transcript"})
            assert sent.status_code == 201
            spoken = sent.json()["turns"][-1]
            assert spoken["step"] == step
            if text == "Appetite change.":
                assert spoken["reply"] == "Thanks for adding that. Anything else?"
            if text in {"About seven.", "Three times.", "No."}:
                assert "server-timing" not in sent.headers
        assert client.post(f"{path}/turns", json={"text": "Another turn", "source": "typed"}).status_code == 409
        finished = client.post(f"{path}/finish")
        assert finished.headers["server-timing"].startswith("extraction;dur=")
        reviewed = finished.json()
        assert reviewed["state"] == "review"
        assert reviewed["observations"][0]["severity"] == 7
        assert reviewed["observations"][0]["severity_scale"] == "0-10"
        assert reviewed["observations"][0]["frequency"] == "Three times"
        assert reviewed["observations"][1]["label"] == "Appetite change"
        assert reviewed["observations"][1]["timing"] == "current"
        assert effects == []
        reviewed["observations"][0]["label"] = "Warm flushes"
        saved = client.post(f"/api/v1/drafts/{checkin_id}/confirm",
                            json={"version": reviewed["version"], "observations": reviewed["observations"]})
        assert saved.status_code == 200 and effects[0]["p_observations"][0]["label"] == "Warm flushes"
        assert client.get("/api/v1/conversations/33333333-3333-4333-8333-333333333333").status_code == 404
        assert client.get("/api/v1/developer/prompts").status_code == 404


def test_developer_prompt_route_requires_local_key_and_development():
    from fastapi.testclient import TestClient

    from backend.main import create_app
    from backend.settings import Settings

    common = {"supabase_url": "https://example.com", "supabase_publishable_key": "mock",
              "hercircle_playground_key": "local-key"}
    with TestClient(create_app(Settings(_env_file=None, **common)),
                    base_url="http://localhost", client=("127.0.0.1", 50000)) as client:
        assert client.get("/api/v1/developer/prompts").status_code == 404
        assert client.get("/api/v1/developer/prompts", headers={"X-Developer-Key": "incorrect"}).status_code == 404
        opened = client.get("/api/v1/developer/prompts", headers={"X-Developer-Key": "local-key"})
        assert opened.status_code == 200 and "voice_companion" in opened.json()
    with TestClient(create_app(Settings(_env_file=None, hercircle_environment="production", **common)),
                    base_url="http://localhost", client=("127.0.0.1", 50000)) as client:
        assert client.get("/api/v1/developer/prompts", headers={"X-Developer-Key": "local-key"}).status_code == 404


def test_context_limits_preserve_recent_order_and_exclude_flagged_turns():
    from types import SimpleNamespace

    from backend.voice_ai import context_for
    config = SimpleNamespace(max_input_tokens=1300, recent_turns=3, recent_confirmed_records=1)
    turns = [{"id": "old", "text": "old"}, {"id": "unsafe", "text": "unsafe", "kind": "restricted"},
             {"id": "recent", "text": "recent"}, {"id": "new", "text": "new"}]
    history = [{"label": "first"}, {"label": "second"}]
    context = context_for(turns, history, config, "new response")
    assert [turn["id"] for turn in context["recent_turns"]] == ["recent", "new"]
    assert context["confirmed_history"] == [{"label": "first"}]
    assert context_for(turns, history, config, "x" * 300)["recent_turns"] == []


def test_short_checkin_skips_only_unambiguous_shortcuts():
    from backend.voice_ai import checkin_shortcut, grounded_checkin_step
    from backend.voice_schemas import CheckinReply

    assert checkin_shortcut("severity", "About seven.") == "anything_else"
    assert checkin_shortcut("severity", "Seven hot flashes.") is None
    assert checkin_shortcut("anything_else", "I also woke up twice.") is None
    assert checkin_shortcut("anything_else", "No.") == "review"
    assert checkin_shortcut("severity", "That’s all.") == "review"

    severity = CheckinReply(text="A question", disposition="ordinary", step="severity", focus_quote="headache")
    assert grounded_checkin_step(severity, "symptoms", "I had a headache today.") == ("severity", "headache")
    assert grounded_checkin_step(severity, "symptoms", "I felt anxious.") == ("anything_else", None)
    assert grounded_checkin_step(severity, "symptoms", "The headache was 7 out of 10.") == ("anything_else", None)
    assert grounded_checkin_step(severity, "symptoms", "No headache today.") == ("anything_else", None)
    frequency = severity.model_copy(update={"step": "frequency", "focus_quote": "hot flashes"})
    assert grounded_checkin_step(frequency, "anything_else", "I had seven hot flashes.") == ("anything_else", None)
    assert grounded_checkin_step(severity, "symptoms", "Headache today, seven out of ten. I'm done.") == ("review", None)


def test_cheerful_delivery_is_for_regular_orpheus_checkin_lines_only():
    from backend.voice_ai import speech_delivery

    voice = "canopylabs/orpheus-v1-english"
    assert speech_delivery("Hey there!", "ordinary", voice, "symptoms") == "[cheerful] Hey there!"
    assert speech_delivery("Please seek help.", "urgent", voice, None) == "Please seek help."
    assert speech_delivery("Hey there!", "ordinary", "other-model", "symptoms") == "Hey there!"


def test_numeric_severity_keeps_scale_and_matches_multiple_named_symptoms():
    from backend.voice_ai import answered_severity, grounded
    from backend.voice_schemas import Observation

    def observation(label, evidence):
        return Observation(category="symptom", label=label, presence="present", timing="current",
                           frequency=None, severity=None, severity_scale=None, bother=None, duration=None, onset=None,
                           details=None, evidence=evidence, turn_id="description")

    text = "Today my headache was seven out of ten and hot flashes four out of ten."
    turns = [{"id": "description", "text": text, "kind": "ordinary", "step": "anything_else"}]
    extracted = [observation("headache", "headache"), observation("hot flashes", "hot flashes")]
    scored = answered_severity(turns, grounded(extracted, turns))
    assert [(item.severity, item.severity_scale) for item in scored] == [(7, "0-10"), (4, "0-10")]

    turns[0].update(text="Today I had a headache and hot flashes.", step="severity")
    focused = [{**turns[0], "focus": "headache"}, {"id": "rating", "kind": "ordinary", "text": "About six."}]
    scored = answered_severity(focused, grounded(extracted, focused))
    assert [item.severity for item in scored] == [6, None]

    turns.append({"id": "rating", "kind": "ordinary", "text": "The headache was seven."})
    scored = answered_severity(turns, grounded(extracted, turns))
    assert [(item.severity, item.severity_scale) for item in scored] == [(7, "0-10"), (None, None)]
    turns[-1]["text"] = "I'd give it a seven."
    scored = answered_severity(turns, grounded(extracted[:1], turns))
    assert (scored[0].severity, scored[0].severity_scale) == (7, "0-10")


def test_ambiguous_and_fractional_severity_is_not_misrecorded():
    from backend.voice_ai import answered_severity
    from backend.voice_schemas import Observation

    item = Observation(category="symptom", label="headache", presence="present", timing="current",
                       frequency=None, severity=None, severity_scale=None, bother=None, duration=None, onset=None,
                       details=None, evidence="headache", turn_id="description")
    for text in ("My headache was 7.5 out of 10.", "Headache feels like 6 to 7 out of 10.", "My headache lasted seven minutes."):
        turns = [{"id": "description", "text": text, "kind": "ordinary"}]
        assert answered_severity(turns, [item])[0].severity is None
