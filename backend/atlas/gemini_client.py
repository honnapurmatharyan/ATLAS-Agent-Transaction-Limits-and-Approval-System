"""Minimal backend-only Gemini client for structured JSON output.

Uses the Gemini Interactions API (https://ai.google.dev/gemini-api/docs/interactions,
checked December 2026). The key is read from backend/.env only and never leaves the backend.
Model output is untrusted: callers must validate it before use, and it can never
authorize a payment.
"""
from __future__ import annotations

import json
import os
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

# A current stable model from https://ai.google.dev/gemini-api/docs/models
# (checked December 2026). Override with GEMINI_MODEL in backend/.env.
DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"
INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
API_REVISION = "2026-05-20"
# Gemini answers 500/503/504 when a model is busy ("high demand"); those usually clear
# within seconds, so retry them (and timeouts) a few times before falling back.
RETRY_DELAYS_SECONDS = (2, 5)
_TRANSIENT_HTTP_CODES = {500, 502, 503, 504}
# 429 is not retried: on the free tier it usually means the key's daily request limit is used up.
_MODEL_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._")


class GeminiConfigurationError(RuntimeError):
    pass


class GeminiProviderError(RuntimeError):
    pass


class GeminiRateLimitError(GeminiProviderError):
    """The key's request limit for this model is used up (HTTP 429)."""


def _is_transient(exc: BaseException) -> bool:
    if isinstance(exc, HTTPError):
        return exc.code in _TRANSIENT_HTTP_CODES
    return isinstance(exc, (TimeoutError, URLError))


def api_key() -> str:
    return os.getenv("GEMINI_API_KEY", "").strip()


def groq_api_key() -> str:
    return os.getenv("GROQ_API_KEY", "").strip()


def is_configured() -> bool:
    """True when any text AI provider is configured (Groq is preferred, then Gemini)."""
    return bool(groq_api_key() or api_key())


def model_name() -> str:
    model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
    if not model or any(char not in _MODEL_CHARS for char in model):
        raise GeminiConfigurationError("GEMINI_MODEL has an invalid value.")
    return model


def extract_output_text(response: dict) -> str:
    """Return the model's text from an Interactions API response.

    The REST wire format returns `steps`, where the reply is the last `model_output`
    step's text content. `output_text`/`outputs`/`output` are accepted for SDK-shaped
    or older payloads.
    """
    if isinstance(response.get("output_text"), str):
        return response["output_text"]
    steps = response.get("steps")
    if isinstance(steps, list):
        for step in reversed(steps):
            if not isinstance(step, dict) or step.get("type") not in (None, "model_output"):
                continue
            for item in step.get("content") or []:
                if isinstance(item, dict) and item.get("type") == "text" and isinstance(item.get("text"), str):
                    return item["text"]
    for key in ("outputs", "output"):
        values = response.get(key)
        if isinstance(values, list):
            for value in values:
                if isinstance(value, dict) and value.get("type") == "text" and isinstance(value.get("text"), str):
                    return value["text"]
    raise ValueError("Missing text output")


GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
# Groq's free tier allows about 100 requests a day for each model, counted separately, so
# ATLAS moves to the next model when one is used up. GROQ_MODEL may list models, comma separated.
DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b,openai/gpt-oss-120b,qwen/qwen3.8-27b"
# A model that answered "limit used up" is skipped for this long before it is tried again.
RATE_LIMIT_PAUSE_SECONDS = 600
_rate_limited_until: dict[str, float] = {}


def groq_models() -> list[str]:
    models = [m.strip() for m in os.getenv("GROQ_MODEL", DEFAULT_GROQ_MODEL).split(",") if m.strip()]
    if not models or any(char not in _MODEL_CHARS | {"/"} for model in models for char in model):
        raise GeminiConfigurationError("GROQ_MODEL has an invalid value.")
    return models[:5]


def _groq_generate_json(prompt: str, schema: dict, system_instruction: str, timeout: float) -> dict:
    """Try each Groq model in turn; a used-up model is skipped for a while. Raises
    GeminiRateLimitError only when every model is used up."""
    deadline = time.monotonic() + timeout
    last_error: GeminiProviderError | None = None
    for model in groq_models():
        if _rate_limited_until.get(model, 0) > time.monotonic():
            continue
        remaining = deadline - time.monotonic()
        if remaining <= 0.5:
            break
        try:
            return _groq_call(model, prompt, schema, system_instruction, remaining)
        except GeminiRateLimitError as exc:
            _rate_limited_until[model] = time.monotonic() + RATE_LIMIT_PAUSE_SECONDS
            last_error = exc
    raise last_error or GeminiRateLimitError("The Groq request limit for this key is used up.")


def _groq_call(model: str, prompt: str, schema: dict, system_instruction: str, timeout: float) -> dict:
    """Groq's OpenAI-compatible JSON mode. The schema is given in the instructions, and
    the caller validates the reply exactly as it does Gemini's."""
    body = json.dumps({
        "model": model,
        "messages": [
            {"role": "system", "content": f"{system_instruction}\nReply with one JSON object only, matching this "
                                          f"JSON schema: {json.dumps(schema)}"},
            {"role": "user", "content": prompt},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.2,
        "max_completion_tokens": 1500,
    }).encode("utf-8")
    request = Request(GROQ_URL, data=body, headers={
        "Authorization": f"Bearer {groq_api_key()}",
        "Content-Type": "application/json",
        "User-Agent": "ATLAS-Student-Prototype/0.1",
    }, method="POST")
    try:
        with urlopen(request, timeout=timeout) as response:
            result = json.loads(response.read(2_000_001))
        output = json.loads(result["choices"][0]["message"]["content"])
    except HTTPError as exc:
        if exc.code == 429:
            raise GeminiRateLimitError("The Groq request limit for this key is used up.") from exc
        raise GeminiProviderError("The Groq request failed.") from exc
    except (URLError, TimeoutError, json.JSONDecodeError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise GeminiProviderError("The Groq request failed or returned invalid output.") from exc
    if not isinstance(output, dict):
        raise GeminiProviderError("Groq returned JSON that is not an object.")
    return output


def generate_json(prompt: str, schema: dict, system_instruction: str, timeout: float = 30, retry: bool = True) -> dict:
    """Ask the configured text AI for one JSON object matching `schema`. Raises on any failure.

    With GROQ_API_KEY set, Groq is used (fast); when every Groq model's limit is used up,
    Gemini is used if its key is set too. Otherwise Gemini alone.
    """
    if groq_api_key():
        try:
            return _groq_generate_json(prompt, schema, system_instruction, timeout)
        except GeminiRateLimitError:
            if not api_key():
                raise
    return _gemini_generate_json(prompt, schema, system_instruction, timeout, retry)


def _gemini_generate_json(prompt: str, schema: dict, system_instruction: str, timeout: float, retry: bool) -> dict:
    key = api_key()
    if not key:
        raise GeminiConfigurationError("GEMINI_API_KEY is not set in backend/.env.")
    body = json.dumps({
        "model": model_name(),
        "system_instruction": system_instruction,
        "input": [{"type": "text", "text": prompt}],
        "response_format": {"type": "text", "mime_type": "application/json", "schema": schema},
    }).encode("utf-8")
    request = Request(INTERACTIONS_URL, data=body, headers={
        "x-goog-api-key": key,
        "Content-Type": "application/json",
        "Api-Revision": API_REVISION,
    }, method="POST")
    attempt = 0
    timed_out = False
    while True:
        try:
            with urlopen(request, timeout=timeout) as response:
                result = json.loads(response.read(2_000_001))
            output = json.loads(extract_output_text(result))
            break
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError, ValueError) as exc:
            # A timed-out call has already cost `timeout` seconds, so only one timeout is retried.
            repeat_timeout = isinstance(exc, TimeoutError) and timed_out
            if retry and attempt < len(RETRY_DELAYS_SECONDS) and _is_transient(exc) and not repeat_timeout:
                timed_out = timed_out or isinstance(exc, TimeoutError)
                time.sleep(RETRY_DELAYS_SECONDS[attempt])
                attempt += 1
                continue
            if isinstance(exc, HTTPError) and exc.code == 429:
                raise GeminiRateLimitError("The Gemini request limit for this key and model is used up.") from exc
            raise GeminiProviderError("The Gemini request failed or returned invalid output.") from exc
    if not isinstance(output, dict):
        raise GeminiProviderError("Gemini returned JSON that is not an object.")
    return output
