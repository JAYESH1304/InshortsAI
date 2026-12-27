"""The connector interface. A connector turns one configured source into feed items.

To add a new kind of source (e.g. an API or a newsletter inbox), implement
`Connector.fetch` and register it in connectors/__init__.py. The runner handles
deduplication, article extraction, storage and error tracking for every connector.
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

from inshortsai.ingest.http import HttpFetcher


@dataclass(frozen=True)
class SourceRecord:
    """A row of public.sources, as the runner and connectors need it."""

    id: UUID
    slug: str
    name: str
    source_type: str
    feed_url: str | None
    homepage_url: str | None
    config: dict[str, Any]
    etag: str | None = None
    last_modified: str | None = None


@dataclass
class FeedItem:
    """One entry from a source, before its article page is fetched."""

    url: str
    title: str
    published_at: datetime | None = None
    author: str | None = None
    summary: str = ""  # plain text, usually a teaser
    content: str = ""  # plain text of the full post, when the feed includes it
    image_url: str | None = None
    entry_id: str | None = None
    language: str | None = None


@dataclass
class FetchResult:
    items: list[FeedItem] = field(default_factory=list)
    not_modified: bool = False
    # Validators to store for the next conditional request.
    etag: str | None = None
    last_modified: str | None = None


class Connector(Protocol):
    def fetch(self, source: SourceRecord, http: HttpFetcher) -> FetchResult:
        """Return the source's current items. Raise FetchError (or ConnectorError) on failure."""
        ...


class ConnectorError(Exception):
    """The source was reachable but its content could not be used (e.g. not a feed)."""
