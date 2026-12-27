"""Shared fakes for generation tests."""

import json
from typing import Any

from inshortsai.generate.llm import LLMResponse

CATEGORY_SLUGS = [
    "models-benchmarks", "big-tech", "tools-launches", "practical-use-cases",
    "research", "safety-risks", "startups-funding", "science-medicine",
]  # fmt: skip


def words(n: int, word: str = "word") -> str:
    return " ".join([word] * n)


def draft_json(**overrides: Any) -> str:
    data = {
        "headline": "Lab releases model Z with faster reasoning",
        "summary": words(55),
        "expanded_summary": words(70) + "\n\n" + words(60),
        "categories": ["models-benchmarks", "research"],
        "tags": ["Lab", "#model-z", "lab"],
        "importance": 7,
        "source_refs": ["S1"],
    }
    data.update(overrides)
    return json.dumps(data)


class FakeLLM:
    """Returns queued replies (str content, or an exception to raise)."""

    model_name = "fake-llm"

    def __init__(self, *replies: Any) -> None:
        self.replies = list(replies)
        self.calls: list[dict[str, Any]] = []

    def complete(self, messages, schema, schema_name="output"):
        self.calls.append({"messages": messages, "schema": schema, "name": schema_name})
        if not self.replies:
            raise AssertionError("FakeLLM called more times than expected")
        reply = self.replies.pop(0)
        if isinstance(reply, BaseException):
            raise reply
        if isinstance(reply, LLMResponse):
            return reply
        return LLMResponse(
            content=reply, model="fake-llm", finish_reason="stop", usage={"total_tokens": 1000}
        )
