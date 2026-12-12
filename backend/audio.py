"""Audio validation, bounded provider calls and ephemeral WAV responses."""
import io
import struct
import time
import wave
from collections import deque

from groq import APIConnectionError, APIStatusError, AsyncGroq

from backend.repository import APIError


class Limits:
    def __init__(self):
        self.calls = {}

    def take(self, actor, operation, limit):
        now = time.monotonic()
        for key, times in tuple(self.calls.items()):
            while times and now - times[0] >= 60:
                times.popleft()
            if not times:
                del self.calls[key]
        times = self.calls.setdefault((actor, operation), deque())
        if len(times) >= limit:
            raise APIError(429, "rate_limit", "Please wait a minute before trying again.")
        times.append(now)


def audio_type(mime, data, config):
    if not data:
        raise APIError(422, "empty_audio", "The recording is empty.")
    if len(data) > config.max_audio_bytes:
        raise APIError(413, "audio_size", "The recording is too large.")
    mime = (mime or "").split(";")[0].lower()
    if mime in ("audio/wav", "audio/x-wav") and data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        try:
            with wave.open(io.BytesIO(data)) as stream:
                frames = stream.getnframes()
                if not frames or len(stream.readframes(frames)) != frames * stream.getsampwidth() * stream.getnchannels():
                    raise ValueError
                if frames / stream.getframerate() > config.max_audio_seconds:
                    raise APIError(422, "audio_duration", "The recording exceeds the duration limit.")
        except (wave.Error, EOFError, ValueError):
            raise APIError(415, "invalid_audio", "The WAV recording is invalid.") from None
        return "recording.wav", "audio/wav"
    if mime == "audio/webm" and data.startswith(bytes.fromhex("1a45dfa3")) and b"webm" in data[:128]:
        return "recording.webm", mime
    if mime in ("audio/mp4", "audio/x-m4a") and data[4:8] == b"ftyp":
        return "recording.m4a", "audio/mp4"
    raise APIError(415, "invalid_audio", "Use a supported WebM, MP4 or WAV recording.")


def playable_wav(data):
    if data.startswith(b"RIFF" + b"\xff" * 4 + b"WAVE"):
        offset = 12
        while offset + 8 <= len(data):
            kind, length = struct.unpack_from("<4sI", data, offset)
            start = offset + 8
            if kind == b"data" and length == 0xFFFFFFFF:
                output = bytearray(data)
                struct.pack_into("<I", output, 4, len(data) - 8)
                struct.pack_into("<I", output, offset + 4, len(data) - start)
                data = bytes(output)
                break
            offset = start + length + length % 2
    try:
        with wave.open(io.BytesIO(data)) as stream:
            frames = stream.getnframes()
            payload = stream.readframes(frames)
            if not frames or not any(payload) or len(payload) != frames * stream.getsampwidth() * stream.getnchannels():
                raise ValueError
    except (wave.Error, EOFError, ValueError):
        raise APIError(502, "provider_audio", "The speech service returned invalid audio.") from None
    return data


def speech_segment(text, maximum):
    if len(text) <= maximum:
        return text
    boundary = text.rfind(" ", 0, maximum + 1)
    return text[:boundary if boundary > 0 else maximum].rstrip()


def speech_parts(text, maximum):
    remaining = text.strip()
    while remaining:
        part = speech_segment(remaining, maximum)
        yield part
        remaining = remaining[len(part):].lstrip()


def combine_wav(chunks):
    if len(chunks) == 1:
        return chunks[0]
    output = io.BytesIO()
    with wave.open(output, "wb") as target:
        expected = None
        for chunk in chunks:
            with wave.open(io.BytesIO(chunk)) as source:
                fmt = (source.getnchannels(), source.getsampwidth(), source.getframerate())
                if expected is None:
                    expected = fmt
                    target.setparams((*fmt, 0, "NONE", "not compressed"))
                elif expected != fmt:
                    raise APIError(502, "provider_audio", "Speech chunks have incompatible audio formats.")
                target.writeframes(source.readframes(source.getnframes()))
    return output.getvalue()


async def provider_call(operation):
    try:
        return await operation
    except APIStatusError as exc:
        if exc.status_code == 429:
            raise APIError(429, "provider_limit", "The AI service is busy. Please try again shortly.") from None
        raise APIError(502, "provider_error", "The AI service could not complete that request.") from None
    except APIConnectionError:
        raise APIError(503, "provider_unavailable", "The AI service is temporarily unavailable.") from None


class GroqProvider:
    def __init__(self, key, timeout):
        if not key:
            raise APIError(503, "provider_unconfigured", "AI is unavailable in this environment.")
        self.client = AsyncGroq(api_key=key, timeout=timeout, max_retries=0)

    async def transcribe(self, data, mime, config, model, *, rating=False):
        name, mime = audio_type(mime, data, config)
        options = {"prompt": "The speaker may give a short symptom severity rating. Transcribe only what is spoken."} if rating else {}
        result = await provider_call(self.client.audio.transcriptions.create(
            file=(name, data, mime), model=model, language="en", response_format="verbose_json", **options,
        ))
        if result.duration is None or not 0 < result.duration <= config.max_audio_seconds:
            raise APIError(422, "audio_duration", "Use a recording within the configured duration limit.")
        if not result.text.strip():
            raise APIError(422, "empty_transcript", "No speech was detected. Try again or type your response.")
        return result.text.strip()[:2000]

    async def speak(self, text, config, model, voice):
        parts = list(speech_parts(text, config.max_tts_characters))
        if not 1 <= len(parts) <= 4:
            raise APIError(422, "speech_length", "This reply is too long for AI speech. Use the displayed text.")
        chunks = []
        for part in parts:
            response = await provider_call(self.client.audio.speech.create(
                model=model, voice=voice, input=part, response_format="wav",
            ))
            chunks.append(playable_wav(await response.read()))
        return combine_wav(chunks)
