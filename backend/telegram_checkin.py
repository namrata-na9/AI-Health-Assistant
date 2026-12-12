"""Telegram check-in: a separate entry point to the same check-in AI as the app.

Telegram messages are turned into calls to the existing check-in routes (start, turn, finish),
made in-process as the demo patient, so the replies, conversation limits and extraction are the
app's own. Those routes are not changed. Each Telegram session ends with the app's summary.

Sessions: /start or /new opens a new one, and so does the first message after a summary or after
SESSION_IDLE_SECONDS of silence. Text only for now. Polling is the default (no public URL needed);
set TELEGRAM_MODE=webhook to receive updates at /api/v1/telegram/webhook instead.
"""
import asyncio
import logging
import time
from collections import OrderedDict, defaultdict
from pathlib import Path
from typing import Literal

import httpx
from fastapi import Header, Request
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from backend.repository import APIError
from backend.telegram_summary import area_words, picked_up

logger = logging.getLogger(__name__)
HERE = Path(__file__).resolve().parent
LINES = HERE / "prompts/telegram_lines.md"
SESSION_IDLE_SECONDS = 30 * 60
CONSENTS = ("conversational_ai",)  # what the check-in routes require for text turns


class TelegramSettings(BaseSettings):
    """Telegram's own settings, read beside the app's (same files) so the app settings stay unchanged."""

    model_config = SettingsConfigDict(env_file=(HERE.parent / ".env", HERE.parent / ".env.local"),
                                      env_ignore_empty=True, extra="ignore", hide_input_in_errors=True)
    telegram_bot_token: SecretStr | None = None
    telegram_webhook_secret: SecretStr | None = None
    telegram_mode: Literal["polling", "webhook"] = "polling"
    hercircle_demo_email: str | None = None
    hercircle_demo_password: SecretStr | None = None


class Failure(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status, self.code = status, code


def telegram_lines() -> dict[str, str]:
    """Bot wording from the editable Markdown file, re-read on each use so edits apply at once."""
    sections, name, body = {}, None, []
    for raw in LINES.read_text(encoding="utf-8").splitlines():
        if raw.startswith("<!--"):
            continue
        if raw.startswith("## "):
            if name:
                sections[name] = "\n".join(body).strip()
            name, body = raw.removeprefix("## ").strip(), []
        elif name:
            body.append(raw)
    if name:
        sections[name] = "\n".join(body).strip()
    return sections


def say(section, /, **values):
    text = telegram_lines()[section]
    for key, value in values.items():
        text = text.replace("{{" + key + "}}", str(value))
    return text


def summary(row):
    found, areas = picked_up(row)
    if not found and not areas:
        parts = [say("summary_empty")]
    else:
        parts = [say("summary", items="\n".join(f"• {label}\n  “{quote}”" for label, quote in found))] if found else [
            say("summary_empty").split("\n\n")[0]]
        if areas:
            parts.append(say("summary_areas", areas=area_words(areas)))
    parts.append(say("summary_end"))
    return "\n\n".join(parts)


class TelegramCheckin:
    def __init__(self, app, settings, config: TelegramSettings):
        self.app, self.settings, self.config = app, settings, config
        token = config.telegram_bot_token.get_secret_value()
        self.telegram = httpx.AsyncClient(base_url=f"https://api.telegram.org/bot{token}/", timeout=45)
        self.auth = httpx.AsyncClient(base_url=str(settings.supabase_url), timeout=15, headers={
            "apikey": settings.supabase_publishable_key.get_secret_value()})
        # The existing check-in routes, called in-process: same checks, prompts and AI as the app.
        self.api = httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                     base_url="http://hercircle.internal/api/v1/", timeout=90)
        self.access: tuple[str, float] | None = None
        self.consented = False
        self.sessions: dict[str, dict] = {}
        self.locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self.seen: OrderedDict[int, None] = OrderedDict()
        self.tasks: set[asyncio.Task] = set()
        self.poller: asyncio.Task | None = None

    # Telegram
    async def send(self, chat_id, text):
        try:
            (await self.telegram.post("sendMessage", json={"chat_id": chat_id, "text": text})).raise_for_status()
        except httpx.HTTPError as exc:
            logger.warning("Telegram sendMessage failed (%s)", type(exc).__name__)

    async def typing(self, chat_id):
        try:
            await self.telegram.post("sendChatAction", json={"chat_id": chat_id, "action": "typing"})
        except httpx.HTTPError:
            pass

    # The demo patient, as in the frontend's dev bridge
    async def token(self):
        if self.access and self.access[1] > time.time():
            return self.access[0]
        if not self.config.hercircle_demo_email or not self.config.hercircle_demo_password:
            raise Failure(503, "not_configured")
        response = await self.auth.post("/auth/v1/token", params={"grant_type": "password"}, json={
            "email": self.config.hercircle_demo_email,
            "password": self.config.hercircle_demo_password.get_secret_value()})
        if response.status_code != 200:
            logger.error("Telegram demo sign-in failed (HTTP %s)", response.status_code)
            raise Failure(503, "sign_in_failed")
        session = response.json()
        self.access = (session["access_token"], time.time() + int(session.get("expires_in", 3600)) - 60)
        if not self.consented:
            for purpose in CONSENTS:
                await self.call("PUT", f"me/consents/{purpose}", json={"granted": True, "policy_version": "demo-v1"},
                                retry=False)
            self.consented = True
        return self.access[0]

    async def call(self, method, path, retry=True, **options):
        headers = {"Authorization": f"Bearer {await self.token()}"}
        response = await self.api.request(method, path, headers=headers, **options)
        if response.status_code == 401 and retry:
            self.access = None
            return await self.call(method, path, retry=False, **options)
        if not response.is_success:
            try:
                code = response.json().get("error", {}).get("code", "unknown")
            except ValueError:
                code = "unknown"
            raise Failure(response.status_code, code)
        return response.json() if response.content else None

    # Sessions
    def session(self, chat_id):
        current = self.sessions.get(chat_id)
        if current and time.time() - current["active"] > SESSION_IDLE_SECONDS:
            self.sessions.pop(chat_id, None)
            return None
        return current

    async def end(self, chat_id):
        current = self.sessions.pop(chat_id, None)
        if current and current.get("checkin_id") and not current.get("finished"):
            try:
                await self.call("POST", f"drafts/{current['checkin_id']}/discard")
            except Failure:
                pass  # already expired

    async def handle(self, update):
        message = update.get("message")
        if not message or message.get("chat", {}).get("type") != "private":
            return  # edits, joins and group chats are ignored: check-ins stay one-to-one
        chat_id = str(message["chat"]["id"])
        async with self.locks[chat_id]:
            try:
                reply = await self.respond(chat_id, message)
            except Failure as failure:
                reply = say("busy") if failure.status == 429 else say("error")
                logger.warning("Telegram check-in call failed (%s)", failure.code)
            except Exception as exc:
                logger.error("Telegram update failed (%s)", type(exc).__name__)
                reply = say("error")
            if reply:
                await self.send(chat_id, reply)

    async def respond(self, chat_id, message):
        text = (message.get("text") or "").strip()
        command = text.split(maxsplit=1)[0].split("@")[0].lower() if text.startswith("/") else ""
        if command == "/start":
            await self.end(chat_id)
            return say("welcome")
        if command == "/new":
            await self.end(chat_id)
            return say("fresh_start")
        if command == "/done":
            return await self.finish(chat_id)
        if command:
            return say("help")
        if not text:
            return say("unsupported")
        return await self.turn(chat_id, text)

    async def turn(self, chat_id, text):
        await self.typing(chat_id)
        current = self.session(chat_id)
        if not current or current.get("finished"):
            row = await self.call("POST", "conversations")
            current = self.sessions[chat_id] = {"checkin_id": row["id"], "active": time.time()}
        current["active"] = time.time()
        try:
            row = await self.call("POST", f"conversations/{current['checkin_id']}/turns",
                                  json={"text": text, "source": "typed"})
        except Failure as failure:
            if failure.code in {"turn_limit", "checkin_review_ready"}:
                return await self.finish(chat_id)  # the app's conversation limit was reached
            if failure.code in {"checkin_not_found", "checkin_closed"}:
                self.sessions.pop(chat_id, None)
                return await self.turn(chat_id, text)
            raise
        latest = row["turns"][-1]
        current["turns"] = True
        if latest.get("step") == "review":
            # The check-in flow has run its course, as in the app: say its closing line, then summarise.
            await self.send(chat_id, latest["reply"])
            return await self.finish(chat_id)
        return latest["reply"]

    async def finish(self, chat_id):
        current = self.session(chat_id)
        if not current or current.get("finished") or not current.get("turns"):
            return say("nothing_to_review")
        await self.typing(chat_id)
        row = await self.call("POST", f"conversations/{current['checkin_id']}/finish")
        current["finished"] = True
        return summary(row)

    # Delivery
    def dispatch(self, update):
        update_id = update.get("update_id")
        if not isinstance(update_id, int) or update_id in self.seen:
            return  # Telegram retries: handle each update once
        self.seen[update_id] = None
        while len(self.seen) > 1000:
            self.seen.popitem(last=False)
        task = asyncio.create_task(self.handle(update))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def poll(self):
        offset = None
        logger.info("Telegram check-in polling for messages")
        while True:
            try:
                response = await self.telegram.get("getUpdates", params={
                    "timeout": 30, "allowed_updates": '["message"]', **({"offset": offset} if offset else {})})
                if response.status_code == 409:
                    logger.error("Telegram polling conflict: another process or a webhook is using this bot")
                    await asyncio.sleep(15)
                    continue
                response.raise_for_status()
                for update in response.json().get("result", []):
                    offset = update["update_id"] + 1
                    self.dispatch(update)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Telegram polling error (%s)", type(exc).__name__)
                await asyncio.sleep(5)

    async def close(self):
        if self.poller:
            self.poller.cancel()
        for task in list(self.tasks):
            task.cancel()
        for client in (self.telegram, self.auth, self.api):
            await client.aclose()


def start_telegram(app, settings, config: TelegramSettings | None = None):
    """Start the Telegram check-in when TELEGRAM_BOT_TOKEN is set; returns None otherwise."""
    config = config or TelegramSettings()
    if not config.telegram_bot_token:
        return None
    bot = TelegramCheckin(app, settings, config)
    if config.telegram_mode == "polling":
        bot.poller = asyncio.create_task(bot.poll())
    return bot


def mount_telegram(app):
    @app.post("/api/v1/telegram/webhook", include_in_schema=False)
    async def telegram_webhook(request: Request,
                               x_telegram_bot_api_secret_token: str | None = Header(default=None)):
        bot = getattr(request.app.state, "telegram", None)
        if not bot or bot.config.telegram_mode != "webhook":
            raise APIError(404, "not_found", "Not found.")
        secret = bot.config.telegram_webhook_secret
        if not secret or x_telegram_bot_api_secret_token != secret.get_secret_value():
            raise APIError(403, "forbidden", "Invalid webhook secret.")
        bot.dispatch(await request.json())
        return {"ok": True}  # acknowledge at once; the reply is sent from a background task
