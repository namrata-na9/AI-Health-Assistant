"""Local, explicitly authorized synthetic prompt experiments."""
from hmac import compare_digest
import time

from fastapi import Header, Request, Response

from backend.repository import APIError
from backend.prompt_manager import render_template
from backend.voice_ai import completion
from backend.voice_schemas import Extraction, PlaygroundInput, Reply


def mount_playground(app, settings, bundle, using_ai, limiter):
    if settings.hercircle_environment != "development" or not settings.hercircle_playground_key:
        return

    def authorize(request, key):
        if (not request.client or request.client.host not in {"127.0.0.1", "::1"}
                or request.url.hostname not in {"localhost", "127.0.0.1", "::1"}
                or not key or not compare_digest(key.encode(), settings.hercircle_playground_key.get_secret_value().encode())):
            raise APIError(404, "not_found", "Not found.")

    @app.get("/api/v1/developer/prompts", include_in_schema=False)
    async def prompts(request: Request, x_developer_key: str | None = Header(default=None)):
        authorize(request, x_developer_key)
        return {name: {"text": prompt.text, "version": prompt.version, "sha256": prompt.sha256}
                for name, prompt in bundle(request).prompts.items()}

    @app.post("/api/v1/developer/run", include_in_schema=False)
    async def run(payload: PlaygroundInput, request: Request, x_developer_key: str | None = Header(default=None)):
        authorize(request, x_developer_key)
        limiter.take("developer", "run", 6)
        active = bundle(request)
        prompt = active.prompts.get(payload.prompt)
        if not prompt:
            raise APIError(422, "invalid_prompt", "Choose a known prompt.")
        from hashlib import sha256
        text = payload.override if payload.override is not None else prompt.text
        try:
            system = render_template(text, {"max_characters": str(active.settings.conversation.max_tts_characters)})
        except ValueError:
            raise APIError(422, "prompt_variable", "The prompt contains an unsupported template variable.") from None
        schema = Extraction if payload.prompt in {"extraction", "symptom_extraction"} else Reply
        model = settings.llm_model or active.settings.llm_model
        started = time.monotonic()
        async with using_ai(request) as ai:
            output, usage = await completion(ai, model, system,
                {"synthetic": True, "patient_turns": [{"text": payload.text, "id": "synthetic-1"}],
                 "fictional_history": payload.history}, schema)
        return {"output": output, "usage": usage, "model": model, "version": prompt.version,
                "sha256": sha256(text.encode()).hexdigest(), "latency_ms": round((time.monotonic() - started) * 1000)}

    @app.post("/api/v1/developer/speech", include_in_schema=False)
    async def speech(payload: PlaygroundInput, request: Request, x_developer_key: str | None = Header(default=None)):
        authorize(request, x_developer_key)
        limiter.take("developer", "speech", 3)
        active = bundle(request).settings
        async with using_ai(request) as ai:
            audio = await ai.speak(payload.text, active.conversation, settings.tts_model or active.tts_model, active.voice)
        return Response(audio, media_type="audio/wav")
