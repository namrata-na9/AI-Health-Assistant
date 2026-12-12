"""Stream raw, mono PCM from Cartesia using its official asynchronous SDK."""
import asyncio
import logging
from time import perf_counter

from cartesia import AsyncCartesia, APIError as CartesiaError

from starlette.background import BackgroundTask
from starlette.responses import StreamingResponse

from backend.voice_timing import elapsed_ms, set_timing

PCM_TYPE = "audio/x-hercircle-pcm"
SAMPLE_RATE = 24000
logger = logging.getLogger("uvicorn.error").getChild("cartesia_tts")


async def stream_speech(key, voice, model, text, timeout):
    started = perf_counter()
    first_ms = None
    result = "interrupted"
    try:
        async with AsyncCartesia(api_key=key, timeout=timeout, max_retries=0) as client:
            async with client.tts.with_streaming_response.generate(
                model_id=model, transcript=text, voice={"mode": "id", "id": voice}, language="en",
                output_format={"container": "raw", "encoding": "pcm_s16le", "sample_rate": SAMPLE_RATE},
                save=False,
            ) as response:
                async for chunk in response.iter_bytes():
                    if chunk:
                        if first_ms is None:
                            first_ms = elapsed_ms(started)
                        yield chunk
        result = "complete" if first_ms is not None else "empty"
    except CartesiaError as exc:
        result = type(exc).__name__
        raise
    except asyncio.CancelledError:
        raise
    finally:
        logger.info("cartesia_tts result=%s characters=%d first_audio_ms=%s total_ms=%.1f",
                    result, len(text), round(first_ms, 1) if first_ms is not None else None, elapsed_ms(started))


async def cartesia_response(accept, settings, config, text, validate):
    """Return a streaming response when negotiated, or None for WAV fallback."""
    preferred = config.tts_provider
    if settings.hercircle_environment == "development" and settings.hercircle_dev_tts_provider:
        preferred = settings.hercircle_dev_tts_provider
    if (preferred == "cartesia" and PCM_TYPE in accept
            and settings.cartesia_api_key and settings.cartesia_voice_id):
        started = perf_counter()
        chunks = stream_speech(settings.cartesia_api_key.get_secret_value(), settings.cartesia_voice_id,
                               settings.cartesia_model_id or config.cartesia_model, text,
                               config.conversation.provider_timeout_seconds)
        try:
            first = await asyncio.wait_for(anext(chunks), config.cartesia_first_audio_timeout_seconds)
        except (CartesiaError, TimeoutError, StopAsyncIteration):
            await chunks.aclose()
        else:
            first_audio = elapsed_ms(started)
            try:
                await validate()
            except BaseException:
                await chunks.aclose()
                raise

            async def body():
                try:
                    yield first
                    async for chunk in chunks:
                        yield chunk
                except CartesiaError:
                    raise RuntimeError("Cartesia audio stream ended unexpectedly.") from None
                finally:
                    await chunks.aclose()

            response = StreamingResponse(body(), media_type=PCM_TYPE,
                                         background=BackgroundTask(chunks.aclose))
            set_timing(response.headers, tts_first_audio=first_audio)
            return response
    return None
