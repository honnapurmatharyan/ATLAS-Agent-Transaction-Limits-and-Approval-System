"""Backend-only text AI client: Groq's OpenAI-compatible JSON mode.

The AI reads search results and picks the best few, and helps read a sentence when the
keyword reader cannot tell the product type. It runs in this order:

1. GROQ_MODEL (default openai/gpt-oss-20b)
2. GROQ_BACKUP_MODEL (default openai/gpt-oss-120b), when the first model's request limit
   is used up. Free Groq accounts get about 100 requests a day for each model.
3. No AI: callers keep their keyword ranking, so search always works.

Image analysis is separate and uses Gemini (see vision.py).

The key is read from backend/.env only and never leaves the backend. Model output is
untrusted: callers validate it before use, and it can never authorize a payment.
"""
from __future__ import annotations

import json
import os
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b"
DEFAULT_GROQ_BACKUP_MODEL = "openai/gpt-oss-120b"
# A model whose daily limit is used up is skipped for this long before it is tried again.
# A short per-minute limit is skipped only for the time Groq says (its Retry-After header).
RATE_LIMIT_PAUSE_SECONDS = 600
_MODEL_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._/")
_rate_limited_until: dict[str, float] = {}


class AiConfigurationError(RuntimeError):
    pass


class AiProviderError(RuntimeError):
    pass


class AiRateLimitError(AiProviderError):
    """A model's request limit is used up for now (HTTP 429)."""

    def __init__(self, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.retry_after = retry_after


def groq_api_key() -> str:
    return os.getenv("GROQ_API_KEY", "").strip()


def is_configured() -> bool:
    return bool(groq_api_key())


def groq_models() -> list[str]:
    """The primary model, then the backup model (if it is a different one)."""
    models = []
    for name, default in (("GROQ_MODEL", DEFAULT_GROQ_MODEL), ("GROQ_BACKUP_MODEL", DEFAULT_GROQ_BACKUP_MODEL)):
        model = os.getenv(name, default).strip()
        if not model or any(char not in _MODEL_CHARS for char in model):
            raise AiConfigurationError(f"{name} has an invalid value.")
        if model not in models:
            models.append(model)
    return models


def generate_json(prompt: str, schema: dict, system_instruction: str, timeout: float = 15) -> dict:
    """Ask for one JSON object matching `schema`, trying the primary model and then the backup.

    Raises AiConfigurationError without a key, AiRateLimitError when every model's limit is
    used up, and AiProviderError on any other failure. There are no retries: callers fall
    back to keyword results instead of making the person wait.
    """
    if not groq_api_key():
        raise AiConfigurationError("GROQ_API_KEY is not set in backend/.env.")
    deadline = time.monotonic() + timeout
    last_error: AiProviderError | None = None
    for model in groq_models():
        if _rate_limited_until.get(model, 0) > time.monotonic():
            continue
        remaining = deadline - time.monotonic()
        if remaining <= 0.5:
            break
        try:
            return _groq_call(model, prompt, schema, system_instruction, remaining)
        except AiRateLimitError as exc:
            pause = exc.retry_after if exc.retry_after is not None and exc.retry_after < 60 else RATE_LIMIT_PAUSE_SECONDS
            _rate_limited_until[model] = time.monotonic() + pause
            last_error = exc
    raise last_error or AiRateLimitError("The Groq request limit for this key is used up.")


def _groq_call(model: str, prompt: str, schema: dict, system_instruction: str, timeout: float) -> dict:
    """One Groq request. The schema is given in the instructions, and callers validate the reply."""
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
            try:
                retry_after = float((exc.headers or {}).get("retry-after", ""))
            except (TypeError, ValueError):
                retry_after = None
            raise AiRateLimitError("The Groq request limit for this key is used up.", retry_after) from exc
        raise AiProviderError("The Groq request failed.") from exc
    except (URLError, TimeoutError, json.JSONDecodeError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise AiProviderError("The Groq request failed or returned invalid output.") from exc
    if not isinstance(output, dict):
        raise AiProviderError("Groq returned JSON that is not an object.")
    return output
