"""Connector registry: which connector handles each sources.source_type."""

from inshortsai.ingest.connectors.base import (
    Connector,
    ConnectorError,
    FeedItem,
    FetchResult,
    SourceRecord,
)
from inshortsai.ingest.connectors.rss import RssConnector

# 'newsletter', 'api' and 'other' have no connector yet; such sources are skipped
# with a clear message instead of failing the run.
CONNECTORS: dict[str, Connector] = {
    "rss": RssConnector(),
    "blog": RssConnector(),  # company blogs through their RSS/Atom feed
    "arxiv": RssConnector(),  # arXiv listing feeds
}


def get_connector(source_type: str) -> Connector | None:
    return CONNECTORS.get(source_type)


__all__ = [
    "CONNECTORS",
    "Connector",
    "ConnectorError",
    "FeedItem",
    "FetchResult",
    "SourceRecord",
    "get_connector",
]
