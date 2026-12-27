"""Ingestion runner: sources → feed items → new articles in the database.

Per source:
  1. fetch the feed through its connector (conditional request; 304 = nothing new)
  2. drop items older than the lookback window, and items already stored
     (checked before any article page is fetched, so re-runs are cheap)
  3. for at most `max_items` new items: fetch the page (robots.txt permitting),
     extract main text and metadata, normalize, hash, insert
  4. record success or the error on the source row

A failing source never stops the others. The run is marked failed only if every
source failed (or something unexpected crashed the run itself).
"""

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from inshortsai.config import Settings
from inshortsai.db.connection import Connection
from inshortsai.db.jobs import track_job
from inshortsai.ingest.articles import ArticleRepository, NewArticle
from inshortsai.ingest.connectors import ConnectorError, FeedItem, SourceRecord, get_connector
from inshortsai.ingest.extract import MIN_TEXT_CHARS, Extracted, extract_article
from inshortsai.ingest.http import FetchError, HttpFetcher
from inshortsai.ingest.sources import SourceRepository
from inshortsai.ingest.text import content_hash, truncate
from inshortsai.ingest.urls import canonicalize_url
from inshortsai.log import get_logger

log = get_logger(__name__)

HTML_TYPES = ("text/html", "application/xhtml+xml")
MAX_EXCERPT_CHARS = 1000


class AllSourcesFailedError(RuntimeError):
    """Every source failed: probably no network, or a systemic problem."""


@dataclass
class IngestOptions:
    slugs: list[str] | None = None  # None = all active sources
    lookback_hours: int | None = None  # None = per-source option, else settings
    max_items: int | None = None
    extract: bool = True
    dry_run: bool = False


@dataclass
class SourceStats:
    slug: str
    status: str = "pending"  # ok | not_modified | failed | skipped
    items: int = 0
    new: int = 0
    known: int = 0
    too_old: int = 0
    over_limit: int = 0
    extracted: int = 0
    extraction_failed: int = 0
    item_errors: int = 0
    error: str | None = None
    # Dry runs only: what would have been inserted.
    preview: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class IngestReport:
    job_id: UUID | None
    sources: list[SourceStats]

    def totals(self) -> dict[str, int]:
        keys = ("items", "new", "known", "too_old", "over_limit", "extracted",
                "extraction_failed", "item_errors")  # fmt: skip
        out = {k: sum(getattr(s, k) for s in self.sources) for k in keys}
        out["sources"] = len(self.sources)
        out["sources_failed"] = sum(s.status == "failed" for s in self.sources)
        return out

    def job_metadata(self) -> dict[str, Any]:
        per_source = {
            s.slug: {k: v for k, v in asdict(s).items() if k not in ("slug", "preview") and v}
            for s in self.sources
        }
        return {"totals": self.totals(), "sources": per_source}


def run_ingest(
    conn: Connection,
    settings: Settings,
    fetcher: HttpFetcher,
    options: IngestOptions | None = None,
    *,
    job_metadata: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> IngestReport:
    options = options or IngestOptions()
    sources = SourceRepository(conn).for_ingest(options.slugs)
    if options.slugs:
        missing = sorted(set(options.slugs) - {s.slug for s in sources})
        if missing:
            raise ValueError(f"Unknown source slug(s): {', '.join(missing)}")

    ingestor = _Ingestor(conn, settings, fetcher, options, now or datetime.now(UTC))

    if options.dry_run:
        return IngestReport(None, [ingestor.ingest_source(s, job_id=None) for s in sources])

    started = {"options": {k: v for k, v in asdict(options).items() if v is not None}}
    with track_job(conn, "ingest", {**started, **(job_metadata or {})}) as run:
        report = IngestReport(run.id, [])
        for source in sources:
            report.sources.append(ingestor.ingest_source(source, job_id=run.id))
            run.metadata = report.job_metadata()  # kept current in case of a crash
        totals = report.totals()
        if totals["sources"] and totals["sources_failed"] == totals["sources"]:
            raise AllSourcesFailedError(
                f"All {totals['sources']} sources failed; see `inshortsai sources list`."
            )
    return report


class _Ingestor:
    def __init__(
        self,
        conn: Connection,
        settings: Settings,
        fetcher: HttpFetcher,
        options: IngestOptions,
        now: datetime,
    ) -> None:
        self.settings = settings
        self.fetcher = fetcher
        self.options = options
        self.now = now
        self.sources = SourceRepository(conn)
        self.articles = ArticleRepository(conn)

    def ingest_source(self, source: SourceRecord, job_id: UUID | None) -> SourceStats:
        stats = SourceStats(source.slug)
        slog = log.bind(source=source.slug)
        dry = self.options.dry_run

        connector = get_connector(source.source_type)
        if connector is None:
            stats.status = "skipped"
            stats.error = f"No connector for source type '{source.source_type}' yet"
            slog.warning("source_skipped", reason=stats.error)
            return stats

        try:
            result = connector.fetch(source, self.fetcher)
        except (FetchError, ConnectorError) as exc:
            return self._failed(source, stats, str(exc))
        except Exception as exc:  # a bug in one connector must not stop the run
            slog.exception("connector_crashed")
            return self._failed(source, stats, f"Unexpected {type(exc).__name__}: {exc}")

        if result.not_modified:
            stats.status = "not_modified"
            if not dry:
                self.sources.record_success(source.id, result.etag, result.last_modified)
            slog.info("source_not_modified")
            return stats

        stats.items = len(result.items)
        for item in self._select_new(source, result.items, stats):
            try:
                article = self._build_article(source, item, stats, job_id)
                if dry:
                    stats.new += 1
                    stats.preview.append(_preview(article))
                elif self.articles.insert(article):
                    stats.new += 1
                else:
                    stats.known += 1  # same canonical URL reached through a redirect
            except Exception as exc:
                stats.item_errors += 1
                slog.exception("item_failed", url=item.url, error=str(exc))

        stats.status = "ok"
        if not dry:
            self.sources.record_success(source.id, result.etag, result.last_modified)
        slog.info("source_done", **{k: v for k, v in asdict(stats).items() if k != "preview"})
        return stats

    def _failed(self, source: SourceRecord, stats: SourceStats, error: str) -> SourceStats:
        stats.status = "failed"
        stats.error = error
        if not self.options.dry_run:
            self.sources.record_failure(source.id, error)
        log.warning("source_failed", source=source.slug, error=error)
        return stats

    def _select_new(
        self, source: SourceRecord, items: list[FeedItem], stats: SourceStats
    ) -> list[FeedItem]:
        lookback = (
            self.options.lookback_hours
            or source.config.get("lookback_hours")
            or self.settings.ingest_lookback_hours
        )
        limit = (
            self.options.max_items
            or source.config.get("max_items")
            or self.settings.ingest_max_items_per_source
        )
        cutoff = self.now - timedelta(hours=lookback)

        # Newest first; undated items last (they are still considered).
        items = sorted(
            items,
            key=lambda i: i.published_at or datetime.min.replace(tzinfo=UTC),
            reverse=True,
        )
        recent = [i for i in items if i.published_at is None or i.published_at >= cutoff]
        stats.too_old = len(items) - len(recent)

        # De-duplicate within the feed, then against the database (both URL forms).
        unique: dict[str, FeedItem] = {}
        for item in recent:
            unique.setdefault(canonicalize_url(item.url), item)
        known = self.articles.known_urls([u for c, i in unique.items() for u in (c, i.url)])
        fresh = [i for c, i in unique.items() if c not in known and i.url not in known]
        stats.known = len(recent) - len(fresh)

        stats.over_limit = max(0, len(fresh) - limit)
        return fresh[:limit]

    def _build_article(
        self, source: SourceRecord, item: FeedItem, stats: SourceStats, job_id: UUID | None
    ) -> NewArticle:
        page_url = item.url
        extracted: Extracted | None = None
        extraction: dict[str, Any]

        if not (self.options.extract and source.config.get("extract", True)):
            extraction = {"status": "skipped", "reason": "extraction_disabled"}
        elif not self.fetcher.robots_allows(item.url):
            extraction = {"status": "skipped", "reason": "robots_disallow"}
        else:
            try:
                resp = self.fetcher.get(
                    item.url, headers={"Accept": "text/html,application/xhtml+xml"}
                )
                page_url = resp.url
                if resp.content_type and resp.content_type not in HTML_TYPES:
                    extraction = {"status": "failed", "reason": f"not_html ({resp.content_type})"}
                else:
                    extracted = extract_article(resp.text(), resp.url)
                    extraction = (
                        {"status": "ok", "chars": len(extracted.text)}
                        if extracted.text
                        else {"status": "failed", "reason": extracted.error}
                    )
            except FetchError as exc:
                extraction = {"status": "failed", "reason": str(exc)[:300]}

        text = extracted.text if extracted else None
        # Fall back to the full post text when the feed carries it, or, for sources
        # configured with extract = false (e.g. arXiv abstracts), to the feed summary.
        if not text and len(item.content) >= MIN_TEXT_CHARS:
            text = item.content
            extraction["fallback"] = "feed_content"
        elif not text and extraction.get("reason") == "extraction_disabled" and item.summary:
            text = item.summary
            extraction["fallback"] = "feed_summary"

        if text:
            stats.extracted += 1
        if extraction["status"] == "failed":
            stats.extraction_failed += 1

        published = item.published_at or (extracted.published_at if extracted else None)
        if published and published > self.now + timedelta(hours=1):
            published = None  # a date in the future is not trustworthy

        title = item.title or (extracted.title if extracted else None) or item.url
        excerpt = truncate(item.summary, MAX_EXCERPT_CHARS) if item.summary else None
        metadata: dict[str, Any] = {"extraction": extraction}
        if job_id:
            metadata["ingest_job_id"] = str(job_id)
        if item.entry_id:
            metadata["feed_entry_id"] = item.entry_id[:500]
        if page_url != item.url:
            metadata["final_url"] = page_url
        if extracted and extracted.canonical_url:
            metadata["page_canonical_url"] = extracted.canonical_url

        return NewArticle(
            source_id=source.id,
            url=item.url,
            canonical_url=canonical_for(item.url, page_url),
            title=title,
            author=item.author or (extracted.author if extracted else None),
            published_at=published,
            excerpt=excerpt,
            extracted_text=text,
            image_url=item.image_url or (extracted.image_url if extracted else None),
            language=(extracted.language if extracted else None) or item.language,
            content_hash=content_hash(text or f"{title}\n{excerpt or ''}"),
            metadata=metadata,
        )


def canonical_for(feed_url: str, final_url: str) -> str:
    """The page we reached after redirects identifies the article, unless the redirect
    looks like a detour (another site, e.g. a consent wall, or the homepage), which
    would make every article from that source collide."""
    feed_c, final_c = canonicalize_url(feed_url), canonicalize_url(final_url)
    feed_host, final_host = urlsplit(feed_c).hostname, urlsplit(final_c).hostname
    if final_host != feed_host or (urlsplit(final_c).path == "/" and urlsplit(feed_c).path != "/"):
        return feed_c
    return final_c


def _preview(article: NewArticle) -> dict[str, Any]:
    return {
        "title": article.title,
        "url": article.url,
        "published_at": article.published_at.isoformat() if article.published_at else None,
        "text_chars": len(article.extracted_text or ""),
    }
