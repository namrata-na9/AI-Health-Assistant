"""Authenticated audio routes and provider configuration."""
from typing import Annotated

from time import perf_counter

from fastapi import Depends, File, Form, Request, Response, UploadFile

from backend.audio import GroqProvider, Limits
from backend.repository import APIError
from backend.voice_timing import elapsed_ms, set_timing


async def require_consent(repo, purpose):
    consents = await repo.consents()
    if not any(item.purpose == purpose and item.granted for item in consents):
        raise APIError(403, "consent_required", "Enable the corresponding processing consent before continuing.")
    return consents


def mount_voice(app, settings, user_repository):
    user = Annotated[object, Depends(user_repository)]
    limiter = Limits()

    def bundle(request):
        return request.app.state.prompts.current()

    def provider(request):
        factory = getattr(request.app.state, "voice_provider", None)
        if factory:
            return factory()
        key = settings.groq_api_key
        return GroqProvider(key.get_secret_value() if key else None,
                            bundle(request).settings.conversation.provider_timeout_seconds)

    async def transcribe(request, response, repo, audio, role, rating=False):
        try:
            await repo.require_role(role)
            if role == "patient":
                await require_consent(repo, "voice_processing")
            config = bundle(request).settings
            limiter.take(repo.actor, "stt", config.conversation.stt_requests_per_minute)
            raw = await audio.read(config.conversation.max_audio_bytes + 1)
            ai = provider(request)
            try:
                started = perf_counter()
                text = await ai.transcribe(raw, audio.content_type, config.conversation,
                                           settings.stt_model or config.stt_model, rating=rating)
                set_timing(response.headers, stt=elapsed_ms(started))
            finally:
                await ai.client.close()
            if role == "patient":
                await require_consent(repo, "voice_processing")
            return {"text": text if role == "patient" else text[:1600], "source": "groq"}
        finally:
            await audio.close()

    @app.post("/api/v1/voice/transcriptions")
    async def transcription(request: Request, response: Response, repo: user, audio: Annotated[UploadFile, File()],
                            rating: Annotated[bool, Form()] = False):
        return await transcribe(request, response, repo, audio, "patient", rating)

    @app.post("/api/v1/journey/transcription")
    async def supporter_transcription(request: Request, response: Response, repo: user,
                                      audio: Annotated[UploadFile, File()]):
        return await transcribe(request, response, repo, audio, "family")

    from backend.conversations import mount_conversations
    mount_conversations(app, settings, user, bundle, provider, limiter)
