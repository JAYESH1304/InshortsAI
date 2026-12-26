"""Text normalization helpers shared by connectors and extraction."""

import hashlib
import re
import unicodedata
from html import unescape
from html.parser import HTMLParser

_WS = re.compile(r"[ \t\r\f\v\u00a0\u200b]+")
_BLANK_LINES = re.compile(r"\n\s*\n+")
_BLOCK_TAGS = frozenset(
    {"p", "div", "br", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "blockquote"}
)


class _TextCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag: str, attrs: object) -> None:
        if tag in ("script", "style"):
            self._skip += 1
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style") and self._skip:
            self._skip -= 1
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._skip:
            self.parts.append(data)


def strip_html(value: str | None) -> str:
    """HTML fragment (e.g. a feed summary) to plain text, keeping paragraph breaks."""
    if not value:
        return ""
    if "<" not in value:
        return normalize_text(unescape(value))
    parser = _TextCollector()
    parser.feed(value)
    parser.close()
    return normalize_text("".join(parser.parts))


def normalize_text(value: str | None) -> str:
    """NFC, collapse spaces, keep single blank lines between paragraphs, trim."""
    if not value:
        return ""
    text = unicodedata.normalize("NFC", value)
    lines = [_WS.sub(" ", line).strip() for line in text.split("\n")]
    text = "\n".join(lines)
    return _BLANK_LINES.sub("\n\n", text).strip()


def single_line(value: str | None, max_chars: int | None = None) -> str:
    """For titles and author names: no line breaks."""
    text = " ".join(strip_html(value).split())
    return truncate(text, max_chars) if max_chars else text


def truncate(value: str, max_chars: int) -> str:
    """Cut at a word boundary and add an ellipsis if needed."""
    if len(value) <= max_chars:
        return value
    cut = value[: max_chars - 1]
    ends_on_word = value[len(cut)].isspace()
    space = cut.rfind(" ")
    if not ends_on_word and space > max_chars * 0.6:
        cut = cut[:space]
    return cut.rstrip(" ,;:.") + "…"


def content_hash(text: str) -> str:
    """Stable fingerprint of article content: case- and whitespace-insensitive SHA-256."""
    basis = " ".join(unicodedata.normalize("NFC", text).lower().split())
    return hashlib.sha256(basis.encode("utf-8")).hexdigest()
