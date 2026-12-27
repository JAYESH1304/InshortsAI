import json

import httpx
import pytest

from inshortsai.config import Settings
from inshortsai.generate.llm import (
    GroqClient,
    LLMConfigError,
    LLMError,
    RateLimitExhausted,
    parse_duration,
)


@pytest.fixture(autouse=True)
def _no_real_credentials(monkeypatch):
    for var in ("GROQ_API_KEY", "LLM_MODEL", "LLM_JSON_MODE", "LLM_REASONING_EFFORT"):
        monkeypatch.delenv(var, raising=False)


MESSAGES = [{"role": "system", "content": "sys"}, {"role": "user", "content": "hello"}]
SCHEMA = {"type": "object"}


def ok(content='{"a": 1}', headers=None):
    body = {
        "model": "openai/gpt-oss-120b",
        "choices": [
            {"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}
        ],
        "usage": {"total_tokens": 321},
    }
    return httpx.Response(200, json=body, headers=headers or {})


def err(status, message="boom", headers=None):
    return httpx.Response(status, json={"error": {"message": message}}, headers=headers or {})


class Clock:
    def __init__(self):
        self.now = 1000.0
        self.sleeps: list[float] = []

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


def make(responses, **settings_overrides):
    """GroqClient over a mock transport replying with `responses` in order."""
    queue = list(responses)
    requests: list[httpx.Request] = []

    def handler(request):
        requests.append(request)
        reply = queue.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    clock = Clock()
    settings = Settings(
        _env_file=None,
        groq_api_key="gsk_test",
        llm_model="openai/gpt-oss-120b",
        **settings_overrides,
    )
    client = GroqClient(
        settings, transport=httpx.MockTransport(handler), sleep=clock.sleep, clock=clock
    )
    return client, requests, clock


def test_success_sends_strict_schema_and_settings():
    client, requests, clock = make([ok()])
    r = client.complete(MESSAGES, SCHEMA, "editorial_draft")
    assert r.content == '{"a": 1}' and r.finish_reason == "stop"
    assert r.usage["total_tokens"] == 321
    req = requests[0]
    assert req.url.path == "/openai/v1/chat/completions"
    assert req.headers["authorization"] == "Bearer gsk_test"
    body = json.loads(req.content)
    assert body["model"] == "openai/gpt-oss-120b"
    assert body["messages"] == MESSAGES
    assert body["reasoning_effort"] == "low"
    assert body["temperature"] == 0.2
    assert body["response_format"] == {
        "type": "json_schema",
        "json_schema": {"name": "editorial_draft", "strict": True, "schema": SCHEMA},
    }
    assert clock.sleeps == []


def test_json_object_mode_and_no_reasoning_effort():
    client, requests, _ = make([ok()], llm_json_mode="json_object", llm_reasoning_effort=None)
    client.complete(MESSAGES, SCHEMA)
    body = json.loads(requests[0].content)
    assert body["response_format"] == {"type": "json_object"}
    assert "reasoning_effort" not in body


def test_transient_failures_are_retried_with_backoff():
    client, requests, clock = make(
        [err(503), httpx.ReadTimeout("slow"), err(429, headers={"retry-after": "7"}), ok()]
    )
    assert client.complete(MESSAGES, SCHEMA).content == '{"a": 1}'
    assert len(requests) == 4
    assert clock.sleeps == [2.0, 4.0, 7.0]  # backoff, backoff, server's retry-after


def test_retries_are_limited():
    client, requests, _ = make([err(500)] * 3, llm_max_retries=2)
    with pytest.raises(LLMError, match="after 3 attempts"):
        client.complete(MESSAGES, SCHEMA)
    assert len(requests) == 3


def test_long_rate_limit_stops_instead_of_waiting():
    headers = {"x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "2h5m"}
    client, _, clock = make([err(429, "daily limit", headers)])
    with pytest.raises(RateLimitExhausted, match="2.1 h") as exc:
        client.complete(MESSAGES, SCHEMA)
    assert exc.value.retry_after == pytest.approx(7500)
    assert clock.sleeps == []


@pytest.mark.parametrize(("status", "match"), [(401, "API key"), (404, "not available")])
def test_auth_and_model_errors_are_config_errors(status, match):
    client, _, _ = make([err(status)])
    with pytest.raises(LLMConfigError, match=match):
        client.complete(MESSAGES, SCHEMA)


def test_bad_request_is_not_retried():
    client, requests, _ = make([err(400, "json_validate_failed")])
    with pytest.raises(LLMError, match="json_validate_failed"):
        client.complete(MESSAGES, SCHEMA)
    assert len(requests) == 1


def test_unexpected_body_is_an_error():
    client, _, _ = make([httpx.Response(200, json={"choices": []})])
    with pytest.raises(LLMError, match="Unexpected"):
        client.complete(MESSAGES, SCHEMA)


def test_waits_for_token_budget_before_a_request_that_would_not_fit():
    low = {"x-ratelimit-remaining-tokens": "300", "x-ratelimit-reset-tokens": "12.5s"}
    client, requests, clock = make([ok(headers=low), ok()])
    client.complete(MESSAGES, SCHEMA)
    assert clock.sleeps == []
    client.complete(MESSAGES, SCHEMA)  # needs ~1,250 tokens; only 300 left
    assert clock.sleeps == [12.5]
    assert len(requests) == 2


def test_missing_key_or_model_is_reported_without_a_request():
    with pytest.raises(LLMConfigError, match="GROQ_API_KEY"):
        GroqClient(Settings(_env_file=None, llm_model="m"))
    with pytest.raises(LLMConfigError, match="LLM_MODEL"):
        GroqClient(Settings(_env_file=None, groq_api_key="k"))


def test_key_never_appears_in_errors():
    client, _, _ = make([err(401, "Invalid API Key")])
    with pytest.raises(LLMConfigError) as exc:
        client.complete(MESSAGES, SCHEMA)
    assert "gsk_test" not in str(exc.value)


@pytest.mark.parametrize(
    ("value", "seconds"),
    [("4.995s", 4.995), ("2m59.56s", 179.56), ("16h33m35.999s", 59615.999), ("120ms", 0.12),
     ("1m", 60.0), ("", None), (None, None), ("soon", None)],
)  # fmt: skip
def test_parse_duration(value, seconds):
    assert parse_duration(value) == (pytest.approx(seconds) if seconds is not None else None)
