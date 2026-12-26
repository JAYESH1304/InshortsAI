"""Headline similarity and the merge decision. Pure functions, unit-tested."""

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

# Words that say nothing about which development a headline is about.
STOPWORDS = frozenset(
    """a an the and or but of for to in on at by with from as into over after about
    is are was were be been being it its this that these those their his her our your
    new says said say will can could may might just now how why what who which when
    than then more most up out not no yes vs via amid""".split()  # noqa: SIM905
)
_TOKEN = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")


def title_tokens(title: str) -> set[str]:
    text = unicodedata.normalize("NFKD", title).lower()
    text = re.sub(r"['’]s\b", "", text)  # possessives: "OpenAI's" -> "openai"
    return {t for t in _TOKEN.findall(text) if t not in STOPWORDS}


def title_similarity(a: str, b: str) -> float:
    """Dice coefficient of content words (0 = nothing shared, 1 = same words)."""
    ta, tb = title_tokens(a), title_tokens(b)
    if not ta or not tb:
        return 0.0
    return 2 * len(ta & tb) / (len(ta) + len(tb))


@dataclass(frozen=True)
class Thresholds:
    merge: float
    title_assist: float
    title_min: float
    uncertain: float


Decision = Literal["merge", "uncertain", "new"]


def decide(semantic: float, title_sim: float, t: Thresholds) -> tuple[Decision, str]:
    """Same development or not. Uncertain cases are never merged automatically."""
    if semantic >= t.merge:
        return "merge", "semantic"
    if semantic >= t.title_assist and title_sim >= t.title_min:
        return "merge", "semantic+title"
    if semantic >= t.uncertain:
        return "uncertain", "below merge threshold"
    return "new", "no close cluster"
