"""Main-text and metadata extraction from article pages (trafilatura)."""

import warnings
from dataclasses import dataclass
from datetime import UTC, date, datetime

# trafilatura imports urllib3's optional SOCKS support, which warns when PySocks is
# absent. We never use SOCKS (all HTTP goes through httpx), so silence it.
with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    import trafilatura

from inshortsai.ingest.text import normalize_text, single_line
from inshortsai.ingest.urls import absolute_url

# Shorter than this is usually a paywall teaser, cookie wall or error page.
MIN_TEXT_CHARS = 200
# Stored text is capped; the LLM step only needs the substance of the article.
MAX_TEXT_CHARS = 60_000


@dataclass
class Extracted:
    text: str | None
    title: str | None = None
    author: str | None = None
    published_at: datetime | None = None
    image_url: str | None = None
    canonical_url: str | None = None
    language: str | None = None
    error: str | None = None  # why text is None


def extract_article(html: str, url: str) -> Extracted:
    try:
        doc = trafilatura.bare_extraction(
            html,
            url=url,
            with_metadata=True,
            include_comments=False,
            include_tables=True,
            favor_precision=True,
        )
    except Exception as exc:  # trafilatura can raise on badly broken markup
        return Extracted(text=None, error=f"extractor_error: {type(exc).__name__}")
    if doc is None:
        return Extracted(text=None, error="no_main_content")

    title = single_line(doc.title, 500) or None
    text = _clean_text(doc.text or "", title)
    error = None
    if len(text) < MIN_TEXT_CHARS:
        error, text = "too_short", ""

    return Extracted(
        text=text[:MAX_TEXT_CHARS] or None,
        title=title,
        author=single_line(doc.author, 200) or None,
        published_at=_page_date(doc.date),
        image_url=absolute_url(doc.image, url),
        canonical_url=absolute_url(doc.url, url),
        language=(doc.language or None),
        error=error,
    )


def _clean_text(text: str, title: str | None) -> str:
    lines = [line.strip() for line in normalize_text(text).split("\n") if line.strip()]
    if lines and title and lines[0].casefold() == title.casefold():
        lines = lines[1:]  # the headline repeated as the first line
    return "\n\n".join(lines)


def _page_date(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        d = date.fromisoformat(value[:10])
    except ValueError:
        return None
    return datetime(d.year, d.month, d.day, tzinfo=UTC)
