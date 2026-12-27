"""LLM access. Groq's OpenAI-compatible chat API over plain httpx.

The rest of the pipeline sees only `LLMClient.complete`, so another provider
can be added by implementing it. Groq-specific behaviour:
  - structured output: response_format json_schema (strict) or json_object
  - rate limits: Groq reports the remaining token budget in x-ratelimit-* headers;
    we pause before a request that would exceed it instead of collecting 429s
  - retries with backoff for timeouts, 5xx and short 429 waits. A long wait (the
    daily request quota is used up) raises RateLimitExhausted so the run stops.
"""

import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from inshortsai.config import Settings
from inshortsai.log import get_logger

log = get_logger(__name__)


@dataclass
class LLMResponse:
    content: str
    model: str
    finish_reason: str | None
    usage: dict[str, Any] = field(default_factory=dict)


class LLMError(RuntimeError):
    """A request failed for good (after retries), e.g. bad request or bad model."""


class LLMConfigError(LLMError):
    """Missing or rejected credentials or model: nothing will work until fixed."""


class RateLimitExhausted(LLMError):
    """The provider asks us to wait longer than we're willing to (quota used up)."""

    def __init__(self, message: str, retry_after: float | None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class LLMClient(Protocol):
    model_name: str

    def complete(
        self, messages: list[dict[str, str]], schema: dict[str, Any], schema_name: str
    ) -> LLMResponse: ...


class GroqClient:
    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if not settings.groq_api_key or not settings.groq_api_key.get_secret_value().strip():
            raise LLMConfigError(
                "GROQ_API_KEY is not set. Create a key at https://console.groq.com/keys and "
                "put it in pipeline/.env."
            )
        if not settings.llm_model:
            raise LLMConfigError(
                "LLM_MODEL is not set. Set it in pipeline/.env, e.g. LLM_MODEL=openai/gpt-oss-120b "
                "(see https://console.groq.com/docs/models)."
            )
        self.settings = settings
        self.model_name = settings.llm_model
        self.sleep = sleep
        self.clock = clock
        self.client = httpx.Client(
            base_url=settings.groq_base_url,
            headers={"Authorization": f"Bearer {settings.groq_api_key.get_secret_value()}"},
            timeout=httpx.Timeout(settings.llm_request_timeout_seconds, connect=10),
            transport=transport,
        )
        # Token budget from the last response's headers: (remaining, resets at).
        self._tokens_remaining: int | None = None
        self._tokens_reset_at: float = 0.0

    def close(self) -> None:
        self.client.close()

    def __enter__(self) -> "GroqClient":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def _body(self, messages, schema, schema_name) -> dict[str, Any]:
        s = self.settings
        body: dict[str, Any] = {
            "model": self.model_name,
            "messages": messages,
            "temperature": s.llm_temperature,
            "max_completion_tokens": s.llm_max_output_tokens,
        }
        if s.llm_reasoning_effort:
            body["reasoning_effort"] = s.llm_reasoning_effort
        if s.llm_json_mode == "json_schema":
            body["response_format"] = {
                "type": "json_schema",
                "json_schema": {"name": schema_name, "strict": True, "schema": schema},
            }
        else:
            body["response_format"] = {"type": "json_object"}
        return body

    def complete(
        self, messages: list[dict[str, str]], schema: dict[str, Any], schema_name: str = "output"
    ) -> LLMResponse:
        body = self._body(messages, schema, schema_name)
        estimate = _estimate_tokens(messages) + self.settings.llm_max_output_tokens // 2
        attempt = 0
        while True:
            attempt += 1
            self._pace(estimate)
            try:
                response = self.client.post("/chat/completions", json=body)
            except httpx.TimeoutException as exc:
                self._retry_or_raise(attempt, None, f"timed out: {exc}")
                continue
            except httpx.TransportError as exc:
                self._retry_or_raise(attempt, None, f"network error: {exc}")
                continue
            self._remember_budget(response.headers)

            if response.status_code == 200:
                return _parse(response)
            message = _error_message(response)
            if response.status_code in (401, 403):
                raise LLMConfigError(
                    f"Groq rejected the API key ({response.status_code}): {message}"
                )
            if response.status_code == 404:
                raise LLMConfigError(f"Model '{self.model_name}' not available: {message}")
            if response.status_code == 429:
                wait = _retry_after(response.headers)
                if wait is not None and wait > self.settings.llm_max_rate_limit_wait_seconds:
                    raise RateLimitExhausted(
                        f"Groq rate limit reached; it asks to wait {_human(wait)}. {message}",
                        wait,
                    )
                self._retry_or_raise(attempt, wait, f"rate limited: {message}")
                continue
            if response.status_code >= 500:
                self._retry_or_raise(
                    attempt, _retry_after(response.headers), f"HTTP {response.status_code}"
                )
                continue
            # 400 and friends: our request is wrong (or the model can't follow the
            # schema: Groq returns 400 json_validate_failed). Not retried here.
            raise LLMError(f"Groq HTTP {response.status_code}: {message}")

    def _retry_or_raise(self, attempt: int, wait: float | None, reason: str) -> None:
        if attempt > self.settings.llm_max_retries:
            raise LLMError(f"Groq request failed after {attempt} attempts: {reason}")
        delay = wait if wait is not None else min(2.0 * 2 ** (attempt - 1), 30.0)
        log.warning("llm_retry", attempt=attempt, wait_seconds=round(delay, 1), reason=reason[:200])
        self.sleep(delay)

    def _pace(self, estimate: int) -> None:
        """Wait for the per-minute token budget to refill if this request won't fit."""
        if self._tokens_remaining is None or self._tokens_remaining >= estimate:
            return
        wait = self._tokens_reset_at - self.clock()
        if wait > 0:
            log.info(
                "llm_pacing", wait_seconds=round(wait, 1), tokens_remaining=self._tokens_remaining
            )
            self.sleep(min(wait, 60.0))
        self._tokens_remaining = None

    def _remember_budget(self, headers: httpx.Headers) -> None:
        remaining = headers.get("x-ratelimit-remaining-tokens")
        reset = parse_duration(headers.get("x-ratelimit-reset-tokens"))
        if remaining is not None and remaining.isdigit():
            self._tokens_remaining = int(remaining)
            self._tokens_reset_at = self.clock() + (reset or 0.0)


def _parse(response: httpx.Response) -> LLMResponse:
    try:
        data = response.json()
        choice = data["choices"][0]
        content = choice["message"].get("content") or ""
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise LLMError(f"Unexpected Groq response: {response.text[:300]}") from exc
    return LLMResponse(
        content=content,
        model=data.get("model") or "",
        finish_reason=choice.get("finish_reason"),
        usage=data.get("usage") or {},
    )


def _error_message(response: httpx.Response) -> str:
    try:
        error = response.json().get("error") or {}
        return str(error.get("message") or error)[:500]
    except ValueError:
        return response.text[:300]


_NUM = r"(\d+(?:\.\d+)?)"
_DURATION = re.compile(rf"(?:{_NUM}h)?(?:{_NUM}m(?!s))?(?:{_NUM}s)?(?:{_NUM}ms)?$")


def parse_duration(value: str | None) -> float | None:
    """Groq's reset headers: '4.995s', '2m59.56s', '16h33m35.999s', '120ms'."""
    if not value:
        return None
    match = _DURATION.match(value.strip())
    if not match or not any(match.groups()):
        return None
    h, m, s, ms = (float(g) if g else 0.0 for g in match.groups())
    return h * 3600 + m * 60 + s + ms / 1000


def _retry_after(headers: httpx.Headers) -> float | None:
    value = headers.get("retry-after")
    if value:
        try:
            return max(0.0, float(value))
        except ValueError:
            pass
    # Fall back to whichever limit is exhausted.
    if headers.get("x-ratelimit-remaining-requests") == "0":
        return parse_duration(headers.get("x-ratelimit-reset-requests"))
    if headers.get("x-ratelimit-remaining-tokens") == "0":
        return parse_duration(headers.get("x-ratelimit-reset-tokens"))
    return None


def _estimate_tokens(messages: list[dict[str, str]]) -> int:
    return sum(len(m.get("content", "")) for m in messages) // 4 + 50


def _human(seconds: float) -> str:
    if seconds >= 3600:
        return f"{seconds / 3600:.1f} h"
    if seconds >= 60:
        return f"{seconds / 60:.0f} min"
    return f"{seconds:.0f} s"
