"""Validate and normalise the model's JSON before it becomes a draft.

Limits are a little looser than the prompt's targets (models count words
loosely) but always inside what the reviewer form accepts (web
lib/validation/post.ts), so an unedited draft can be approved as is.
"""

import json
import re
from dataclasses import dataclass
from typing import Any

from inshortsai.generate.prompts import PromptVersion

HEADLINE_MIN_CHARS = 10
HEADLINE_HARD_MAX_CHARS = 140  # web allows 200
SUMMARY_HARD_WORDS = (35, 95)  # web allows 20-100
EXPANDED_MAX_CHARS = 4000  # web limit
MAX_CATEGORIES = 3
MAX_TAGS = 8  # web limit
MAX_TAG_CHARS = 40


@dataclass
class ValidDraft:
    headline: str
    summary: str
    expanded_summary: str
    categories: list[str]
    tags: list[str]
    importance: int
    source_refs: list[str]


class DraftValidationError(ValueError):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("; ".join(problems))
        self.problems = problems


def count_words(text: str) -> int:
    return len(text.split())


# Models like typographic look-alikes (non-breaking hyphen in "GPT‑5", narrow
# no-break space) that look odd in the app and break search. Plain ASCII instead.
_LOOKALIKES = str.maketrans({"\u2010": "-", "\u2011": "-", "\u00a0": " ", "\u202f": " "})


def _clean(text: Any) -> str:
    if not isinstance(text, str):
        return ""
    return re.sub(r"\s+", " ", text.translate(_LOOKALIKES)).strip()


def _clean_paragraphs(text: Any) -> str:
    if not isinstance(text, str):
        return ""
    paragraphs = [_clean(p) for p in re.split(r"\n\s*\n", text.translate(_LOOKALIKES))]
    return "\n\n".join(p for p in paragraphs if p)


def parse_json(content: str) -> dict[str, Any]:
    text = content.strip()
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.DOTALL)
    if fenced:
        text = fenced.group(1)
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise DraftValidationError([f"output is not valid JSON ({exc.msg})"]) from exc
    if not isinstance(data, dict):
        raise DraftValidationError(["output must be a JSON object"])
    return data


def validate_draft(
    data: dict[str, Any], prompt: PromptVersion, refs: list[str], category_slugs: list[str]
) -> ValidDraft:
    problems: list[str] = []

    headline = _clean(data.get("headline")).rstrip(".")
    if len(headline) < HEADLINE_MIN_CHARS:
        problems.append(f"headline must be at least {HEADLINE_MIN_CHARS} characters")
    elif len(headline) > HEADLINE_HARD_MAX_CHARS:
        problems.append(
            f"headline is {len(headline)} characters; keep it under {prompt.headline_max_chars}"
        )

    summary = _clean(data.get("summary"))
    words = count_words(summary)
    if not SUMMARY_HARD_WORDS[0] <= words <= SUMMARY_HARD_WORDS[1]:
        lo, hi = prompt.summary_words
        problems.append(f"summary has {words} words; it must have {lo}-{hi}")

    expanded = _clean_paragraphs(data.get("expanded_summary"))
    lo, hi = prompt.expanded_words
    e_words = count_words(expanded)
    if not (lo * 0.6 <= e_words <= hi * 1.5) or len(expanded) > EXPANDED_MAX_CHARS:
        problems.append(f"expanded_summary has {e_words} words; it must have {lo}-{hi}")

    raw_categories = data.get("categories") if isinstance(data.get("categories"), list) else []
    categories = list(dict.fromkeys(c for c in raw_categories if isinstance(c, str)))
    unknown = [c for c in categories if c not in category_slugs]
    categories = [c for c in categories if c in category_slugs][:MAX_CATEGORIES]
    if unknown:
        problems.append(f"unknown categories {unknown}; use only the listed slugs")
    elif not categories:
        problems.append("give at least one category")

    raw_tags = data.get("tags") if isinstance(data.get("tags"), list) else []
    tags = list(
        dict.fromkeys(
            t
            for t in (_clean(x).lstrip("#").strip().lower() for x in raw_tags)
            if 0 < len(t) <= MAX_TAG_CHARS
        )
    )[:MAX_TAGS]

    importance = data.get("importance")
    if isinstance(importance, float) and importance.is_integer():
        importance = int(importance)
    if not isinstance(importance, int) or isinstance(importance, bool) or not 1 <= importance <= 10:
        problems.append("importance must be a whole number from 1 to 10")
        importance = 0

    raw_refs = data.get("source_refs") if isinstance(data.get("source_refs"), list) else []
    source_refs = list(dict.fromkeys(r for r in raw_refs if isinstance(r, str)))
    bad_refs = [r for r in source_refs if r not in refs]
    if bad_refs:
        problems.append(f"source_refs {bad_refs} do not exist; use only {refs}")
    elif not source_refs:
        problems.append("cite at least one source in source_refs")

    if problems:
        raise DraftValidationError(problems)
    return ValidDraft(
        headline=headline,
        summary=summary,
        expanded_summary=expanded,
        categories=categories,
        tags=tags,
        importance=importance,
        source_refs=source_refs,
    )
