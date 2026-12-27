"""RSS 2.0 / Atom / RDF feeds (company blogs, news sections, arXiv listings)."""

import calendar
import time
from datetime import UTC, datetime

import feedparser

from inshortsai.ingest.connectors.base import ConnectorError, FeedItem, FetchResult, SourceRecord
from inshortsai.ingest.http import HttpFetcher
from inshortsai.ingest.text import single_line, strip_html
from inshortsai.ingest.urls import absolute_url

ACCEPT = (
    "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5"
)


class RssConnector:
    def fetch(self, source: SourceRecord, http: HttpFetcher) -> FetchResult:
        if not source.feed_url:
            raise ConnectorError(f"Source {source.slug} has no feed_url")

        headers = {"Accept": ACCEPT}
        if source.etag:
            headers["If-None-Match"] = source.etag
        if source.last_modified:
            headers["If-Modified-Since"] = source.last_modified

        resp = http.get(source.feed_url, headers=headers)
        if resp.not_modified:
            return FetchResult(
                not_modified=True, etag=source.etag, last_modified=source.last_modified
            )

        result = parse_feed(resp.content, base_url=resp.url)
        result.etag = resp.headers.get("etag")
        result.last_modified = resp.headers.get("last-modified")
        return result


def parse_feed(content: bytes, base_url: str) -> FetchResult:
    parsed = feedparser.parse(content, response_headers={"content-location": base_url})
    if parsed.bozo and not parsed.entries:
        reason = getattr(parsed, "bozo_exception", None) or "no entries"
        raise ConnectorError(f"Not a readable RSS/Atom feed ({reason})")

    feed_lang = _language(parsed.feed.get("language"))
    items: list[FeedItem] = []
    for entry in parsed.entries:
        url = absolute_url(entry.get("link"), base_url)
        title = single_line(entry.get("title"), 500)
        if not url or not title:
            continue  # nothing we can store or show
        items.append(
            FeedItem(
                url=url,
                title=title,
                published_at=_entry_datetime(entry),
                author=single_line(entry.get("author"), 200) or None,
                summary=strip_html(entry.get("summary")),
                content=_content(entry),
                image_url=_image(entry, base_url),
                entry_id=entry.get("id") or None,
                language=feed_lang,
            )
        )
    return FetchResult(items=items)


def _entry_datetime(entry: feedparser.FeedParserDict) -> datetime | None:
    for key in ("published_parsed", "updated_parsed", "created_parsed"):
        value: time.struct_time | None = entry.get(key)
        if value:
            # feedparser normalizes to UTC struct_time.
            return datetime.fromtimestamp(calendar.timegm(value), tz=UTC)
    return None


def _content(entry: feedparser.FeedParserDict) -> str:
    """Longest full-content block (RSS content:encoded / Atom content), as plain text."""
    blocks = [strip_html(c.get("value")) for c in entry.get("content", []) or []]
    return max(blocks, key=len, default="")


def _image(entry: feedparser.FeedParserDict, base_url: str) -> str | None:
    candidates: list[str | None] = []
    for media in entry.get("media_content", []) or []:
        if media.get("medium") == "image" or str(media.get("type", "")).startswith("image/"):
            candidates.append(media.get("url"))
    candidates += [m.get("url") for m in entry.get("media_thumbnail", []) or []]
    for link in entry.get("links", []) or []:
        if link.get("rel") == "enclosure" and str(link.get("type", "")).startswith("image/"):
            candidates.append(link.get("href"))
    for candidate in candidates:
        url = absolute_url(candidate, base_url)
        if url:
            return url
    return None


def _language(value: object) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip().split("-")[0].split("_")[0].lower()[:8] or None
