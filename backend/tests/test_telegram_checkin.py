import asyncio
import json
from types import SimpleNamespace

import httpx
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.settings import Settings
from backend.telegram_checkin import TelegramCheckin, TelegramSettings, say, summary
from backend.telegram_summary import picked_up

CHAT = 4242
REPLY = "When you say “hot flashes”, how strong was that, from zero to ten?"
CLOSING = "Let’s make sure your notes look right."


def observation(label, evidence, category="symptom", presence="present", timing="current"):
    return {"category": category, "label": label, "presence": presence, "timing": timing, "frequency": None,
            "severity": None, "severity_scale": None, "duration": None, "onset": None, "details": None,
            "evidence": evidence, "turn_id": "t1"}


SAID = "I had hot flashes at work and I slept badly"
OBSERVATIONS = [observation("Hot flashes", "hot flashes at work"),
                observation("Poor sleep", "slept badly", category="sleep"),
                observation("Headache", "a headache I never mentioned")]


def settings():
    return Settings(_env_file=None, supabase_url="https://example.com", supabase_publishable_key="test")


def config(**extra):
    return TelegramSettings(_env_file=None, telegram_bot_token="123:abc", hercircle_demo_email="maya@example.com",
                            hercircle_demo_password="pw", **extra)


class Fake:
    """Telegram, Supabase Auth and the existing check-in routes, recording what the bot sends."""

    def __init__(self, review_after=2, limit_after=None):
        self.sent, self.calls, self.row = [], [], None
        self.review_after, self.limit_after = review_after, limit_after

    def telegram(self, request):
        if request.url.path.endswith("sendMessage"):
            self.sent.append(json.loads(request.content)["text"])
        return httpx.Response(200, json={"ok": True, "result": True})

    def auth(self, request):
        return httpx.Response(200, json={"access_token": "access", "refresh_token": "r", "expires_in": 3600})

    def api(self, request):
        path, method = request.url.path.removeprefix("/api/v1/"), request.method
        self.calls.append((method, path))
        if path.startswith("me/consents/"):
            return httpx.Response(200, json={})
        if method == "POST" and path == "conversations":
            self.row = {"id": f"c{len([c for c in self.calls if c == ('POST', 'conversations')])}", "state": "active",
                        "version": 1, "created_at": "2026-12-07T10:00:00Z",
                        "turns": [{"id": "t0", "text": "", "reply": "Hey! How are you feeling today?",
                                   "kind": "ordinary", "step": "symptoms", "source": "intro"}]}
            return httpx.Response(201, json=self.row)
        checkin = self.row["id"] if self.row else "none"
        if path == f"conversations/{checkin}/turns":
            said = [t for t in self.row["turns"] if t["text"]]
            if self.limit_after is not None and len(said) >= self.limit_after:
                return httpx.Response(409, json={"error": {"code": "turn_limit", "message": "Full."}})
            text = json.loads(request.content)["text"]
            step = "review" if len(said) + 1 >= self.review_after else "severity"
            self.row["turns"].append({"id": f"t{len(self.row['turns'])}", "text": text, "kind": "ordinary",
                                      "source": "typed", "step": step,
                                      "reply": CLOSING if step == "review" else REPLY})
            return httpx.Response(201, json=self.row)
        if path == f"conversations/{checkin}/finish":
            self.row.update(state="review", observations=OBSERVATIONS)
            return httpx.Response(200, json=self.row)
        if path.endswith("/discard"):
            return httpx.Response(204)
        return httpx.Response(404, json={"error": {"code": "not_found", "message": "Not found."}})


def build(**options):
    fake = Fake(**options)
    bot = TelegramCheckin(SimpleNamespace(), settings(), config())
    bot.telegram = httpx.AsyncClient(transport=httpx.MockTransport(fake.telegram), base_url="https://t/bot/")
    bot.auth = httpx.AsyncClient(transport=httpx.MockTransport(fake.auth), base_url="https://example.com")
    bot.api = httpx.AsyncClient(transport=httpx.MockTransport(fake.api), base_url="http://hercircle.internal/api/v1/")
    return bot, fake


def run(bot, *texts, chat_type="private"):
    for index, text in enumerate(texts, start=len(bot.seen) + 1):
        message = {"message_id": index, "chat": {"id": CHAT, "type": chat_type}}
        message.update({"text": text} if isinstance(text, str) else text)
        asyncio.run(bot.handle({"update_id": index, "message": message}))
        bot.seen[index] = None


def test_start_welcomes_without_calling_the_ai():
    bot, fake = build()
    run(bot, "/start")
    assert fake.sent == [say("welcome")]
    assert not any(path == "conversations" for _, path in fake.calls)


def test_replies_are_the_check_in_routes_own_words():
    bot, fake = build(review_after=3)
    run(bot, "I had hot flashes")
    assert fake.sent == [REPLY]
    assert ("POST", "conversations") in fake.calls
    assert ("PUT", "me/consents/conversational_ai") in fake.calls


def test_flow_end_sends_the_closing_line_then_the_app_summary():
    bot, fake = build(review_after=2)
    run(bot, SAID, "about a seven")
    assert fake.sent[-2] == CLOSING
    assert fake.sent[-1].startswith("Here’s your summary.")
    assert "• Hot flashes or sweats\n  “hot flashes at work”" in fake.sent[-1]
    assert "• Sleep trouble\n  “slept badly”" in fake.sent[-1]
    assert "Headache" not in fake.sent[-1]  # not in her words, so not used
    assert "Getting in the way of your days: mostly work." in fake.sent[-1]
    assert fake.sent[-1].endswith(say("summary_end"))


def test_message_after_a_summary_starts_a_new_session():
    bot, fake = build(review_after=1)
    run(bot, SAID, "I feel better today")
    assert [c for c in fake.calls if c == ("POST", "conversations")] == [("POST", "conversations")] * 2


def test_start_discards_the_open_session():
    bot, fake = build(review_after=5)
    run(bot, SAID, "/start", "Tired today")
    assert ("POST", "drafts/c1/discard") in fake.calls
    assert fake.row["id"] == "c2"


def test_conversation_limit_ends_with_the_summary():
    bot, fake = build(review_after=99, limit_after=1)
    run(bot, SAID, "one more thing")
    assert fake.sent[-1].startswith("Here’s your summary.")


def test_done_without_a_message_has_nothing_to_review():
    bot, fake = build()
    run(bot, "/done")
    assert fake.sent == [say("nothing_to_review")]


def test_voice_notes_and_group_chats_are_not_handled():
    bot, fake = build()
    run(bot, {"voice": {"file_id": "f", "duration": 3}})
    assert fake.sent == [say("unsupported")]
    run(bot, "hello", chat_type="group")
    assert fake.sent == [say("unsupported")]


def test_empty_check_in_uses_the_app_wording():
    row = {"turns": [{"text": "All good", "kind": "ordinary"}], "observations": []}
    assert "Nothing to track from this one, and that’s fine." in summary(row)


def test_summary_rules_match_the_app_adapter():
    row = {"turns": [{"text": "Snapping at my kids, night sweats, and an old knee injury", "kind": "ordinary"}],
           "observations": [
               observation("Snapping at kids", "Snapping at my kids", category="relationships"),
               observation("Night sweats", "night sweats", category="sleep"),
               observation("Knee pain", "an old knee injury", timing="historical"),
           ]}
    found, areas = picked_up(row)
    assert found == [("Hot flashes or sweats", "night sweats"), ("Mood changes", "Snapping at my kids")]
    assert areas == ["family"]


def test_webhook_needs_webhook_mode_and_the_secret():
    app = create_app(settings())
    with TestClient(app) as client:
        assert client.post("/api/v1/telegram/webhook", json={}).status_code == 404
        app.state.telegram = SimpleNamespace(config=config(telegram_mode="webhook", telegram_webhook_secret="s3"),
                                             dispatch=lambda update: None)
        assert client.post("/api/v1/telegram/webhook", json={},
                           headers={"X-Telegram-Bot-Api-Secret-Token": "no"}).status_code == 403
        assert client.post("/api/v1/telegram/webhook", json={},
                           headers={"X-Telegram-Bot-Api-Secret-Token": "s3"}).status_code == 200
        app.state.telegram = None
