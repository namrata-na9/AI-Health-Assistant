"""Run Groq catalogue, chat, and strict structured-output smoke tests."""
import re

from groq import APIStatusError, Groq
from pydantic import BaseModel, ConfigDict

from preflight import CheckError, MODELS, Report, config, require

SAMPLE = "During perimenopause, I have hot flashes and night sweats."


class Symptoms(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    symptoms: list[str]


def request(report, label, operation, validate, settings):
    def check():
        try:
            raw = operation()
        except APIStatusError as exc:
            body = exc.body if isinstance(exc.body, dict) else {}
            error = body.get("error", body)
            if not isinstance(error, dict):
                error = {}
            message = str(error.get("message", "") or "")
            for value in settings.values():
                if value and value not in MODELS.values():
                    message = message.replace(value, "[redacted]")
            message = re.sub(r"(?i)\b(?:gsk_|sb_secret_|sb_publishable_)[\w-]+",
                             "[redacted]", message)
            code = str(error.get("code") or error.get("type") or "")
            if not re.fullmatch(r"[a-zA-Z0-9_:-]{1,80}", code):
                code = ""
            suffix = f" {code}" if code else ""
            if message:
                suffix += f" | {' '.join(message.split())[:500]}"
            raise CheckError(f"HTTP {exc.status_code}{suffix}") from None
        usage = {name: value for name, value in raw.headers.items()
                 if name.startswith("x-ratelimit-") and re.fullmatch(r"[0-9hms.d]+", value)}
        if usage:
            report.show(f"{label} quota headers", "PASS",
                        ", ".join(f"{name.removeprefix('x-ratelimit-')}={value}"
                                  for name, value in sorted(usage.items())))
        return validate(raw.parse())

    return report.check(label, check)


def content(response):
    require(response.choices, "completion has no choices")
    choice = response.choices[0]
    text = choice.message.content
    require(choice.finish_reason == "stop" and isinstance(text, str) and text.strip(),
            "completion is empty or incomplete")
    return text.strip()


def chat(client, model, prompt, **options):
    params = {"reasoning_effort": "low"} if model.startswith("openai/gpt-oss-") else {}
    return client.chat.completions.with_raw_response.create(
        model=model, messages=[{"role": "user", "content": prompt}],
        max_completion_tokens=350, **params, **options)


def run(report, values, *, chat_checks=True):
    if not values["GROQ_API_KEY"]:
        report.show("Groq catalogue and chat", "SKIPPED", "missing API key")
        return None, values

    configured = {key: values[key] or default for key, default in MODELS.items()}
    client = Groq(api_key=values["GROQ_API_KEY"], timeout=25, max_retries=0)
    ok, ids = request(report, "Groq authenticated model catalogue",
                      client.models.with_raw_response.list,
                      lambda result: sorted({model.id for model in result.data}), values)
    if not ok:
        report.show("Groq LLM and structured output", "SKIPPED", "catalogue check failed")
        client.close()
        return None, configured
    report.show("Groq available model IDs", "PASS", ", ".join(ids))
    for key, model in MODELS.items():
        report.show(f"Groq requested {key} catalogue entry", "PASS" if model in ids else "FAIL", model)
        if configured[key] != model:
            report.show(f"{key} matches requested smoke-test model", "FAIL",
                        "configuration differs; using the requested model for this run")
    settings = {**values, **MODELS}
    if not chat_checks:
        return client, settings
    model = MODELS["LLM_MODEL"]
    request(report, "Groq LLM response", lambda: chat(client, model, "Reply with just HER CIRCLE."),
            lambda result: require(content(result).rstrip(".").upper() == "HER CIRCLE",
                                   "unexpected completion"), values)

    def validate(result):
        symptoms = Symptoms.model_validate_json(content(result)).symptoms
        require(sorted(item.strip().lower() for item in symptoms) == ["hot flashes", "night sweats"],
                "schema-valid response did not extract the expected symptoms")

    request(report, "Groq strict Pydantic symptom extraction", lambda: chat(
        client, model, f"Extract only symptom names from this fictional sentence: {SAMPLE}",
        response_format={"type": "json_schema", "json_schema": {
            "name": "symptoms", "strict": True, "schema": Symptoms.model_json_schema()}}),
        validate, values)
    return client, settings


if __name__ == "__main__":
    report = Report()
    client, _ = run(report, config())
    if client:
        client.close()
    raise SystemExit(report.exit_code())
