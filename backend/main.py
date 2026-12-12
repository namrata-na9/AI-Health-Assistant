"""FastAPI entry point. Run with uvicorn backend.main:create_app --factory."""
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated
from uuid import uuid4
import logging

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.exceptions import HTTPException

from backend.prompt_manager import PromptManager
from backend.repository import APIError, Supabase, UserRepository, invalid_session
from backend.schemas import Consent, ConsentInput, Me, Profile, ProfileInput, Purpose, Role, Symptom
from backend.settings import Settings
from backend.telegram_checkin import mount_telegram, start_telegram

HERE = Path(__file__).resolve().parent
bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger(__name__)


async def user_repository(
    request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
):
    if not credentials or len(credentials.credentials) > 8192:
        raise invalid_session()
    supabase = request.app.state.supabase
    token = credentials.credentials
    return UserRepository(supabase, token, await supabase.verify(token))


User = Annotated[UserRepository, Depends(user_repository)]


def create_app(settings: Settings | None = None, *, transport: httpx.AsyncBaseTransport | None = None):
    telegram = settings is None  # the Telegram check-in runs in the served app, never in tests
    settings = settings or Settings()
    from backend.voice import mount_voice

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.prompts = PromptManager(HERE / "prompts", HERE / "config/ai_settings.yaml",
                                          hot_reload=settings.hercircle_environment == "development")
        async with httpx.AsyncClient(base_url=str(settings.supabase_url),
                                     timeout=settings.hercircle_request_timeout, transport=transport) as client:
            app.state.supabase = Supabase(client, settings)
            app.state.telegram = start_telegram(app, settings) if telegram else None
            try:
                yield
            finally:
                if app.state.telegram:
                    await app.state.telegram.close()

    app = FastAPI(title="HerCircle", version="0.1.0", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=settings.origins, allow_methods=["GET", "PUT", "POST", "DELETE"],
                       allow_headers=["Authorization", "Content-Type"])

    @app.middleware("http")
    async def request_context(request, call_next):
        request.state.request_id = uuid4().hex
        try:
            if request.method == "POST" and request.url.path == "/api/v1/voice/transcriptions":
                limit = request.app.state.prompts.current().settings.conversation.max_audio_bytes + 16384
                length = request.headers.get("content-length", "")
                if not length.isdecimal() or len(length) > 12:
                    response = failure(request, 411, "length_required", "Provide a bounded audio upload.")
                elif int(length) > limit:
                    response = failure(request, 413, "audio_size", "The recording is too large.")
                else:
                    response = await call_next(request)
            else:
                response = await call_next(request)
        except Exception as exc:
            logger.error("Unexpected request failure (%s), request_id=%s",
                         type(exc).__name__, request.state.request_id)
            response = failure(request, 500, "internal_error", "Something went wrong.")
        response.headers["X-Request-ID"] = request.state.request_id
        response.headers["Cache-Control"] = "no-store"
        return response

    def failure(request, status, code, message, **extra):
        headers = {"WWW-Authenticate": "Bearer"} if status == 401 else {}
        return JSONResponse(status_code=status, headers=headers, content={"error": {
            "code": code, "message": message, "request_id": request.state.request_id,
            "retryable": status >= 500 or status == 429, **extra,
        }})

    @app.exception_handler(APIError)
    async def api_error(request, exc):
        return failure(request, exc.status, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        fields = [{"path": ".".join(map(str, err["loc"])), "code": err["type"]} for err in exc.errors()]
        return failure(request, 422, "validation_error", "Check the submitted fields.", field_errors=fields)

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        return failure(request, exc.status_code, "http_error", "The requested operation is unavailable.")

    @app.get("/api/v1/health")
    async def health():
        return {"status": "ok"}

    @app.get("/api/v1/ready")
    async def ready(request: Request):
        request.app.state.prompts.current()
        await request.app.state.supabase.ready()
        return {"status": "ready"}

    @app.get("/api/v1/me", response_model=Me)
    async def me(repo: User):
        return await repo.me()

    @app.get("/api/v1/portals/{role}")
    async def portal(role: Role, repo: User):
        await repo.require_role(role)
        return {"role": role}

    @app.put("/api/v1/me/profile", response_model=Profile)
    async def profile(payload: ProfileInput, repo: User):
        await repo.require_role("patient")
        return await repo.update_profile(payload)

    @app.put("/api/v1/me/consents/{purpose}", response_model=Consent)
    async def consent(purpose: Purpose, payload: ConsentInput, repo: User):
        await repo.require_role("patient")
        return await repo.update_consent(purpose, payload)

    @app.get("/api/v1/me/symptoms", response_model=list[Symptom])
    async def symptoms(repo: User):
        await repo.require_role("patient")
        return await repo.symptoms()

    mount_voice(app, settings, user_repository)
    from backend.health_dashboard import mount_dashboard
    mount_dashboard(app, settings, User)
    from backend.support import mount_support
    mount_support(app, settings, User)
    from backend.supporter_journey import mount_journey
    mount_journey(app, settings, User)
    from backend.clinical import mount_clinical
    mount_clinical(app, settings, User)
    from backend.employer import mount_employer
    mount_employer(app, User)
    mount_telegram(app)
    return app
