"""End-to-end ingestion against the local database, with HTTP mocked.

Skipped unless TEST_DATABASE_URL is set. Creates sources with slugs test-ingest-*
and articles on *.example hosts, and removes them afterwards.
"""

import os
import uuid
from datetime import UTC, datetime

import httpx
import pytest
from psycopg.types.json import Jsonb

from inshortsai.config import Settings
from inshortsai.db import connect
from inshortsai.ingest.http import HttpFetcher
from inshortsai.ingest.runner import AllSourcesFailedError, IngestOptions, run_ingest
from tests.ingest.conftest import fixture_bytes

TEST_DB = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not TEST_DB, reason="TEST_DATABASE_URL not set")

NOW = datetime(2026, 12, 20, tzinfo=UTC)
FEED = "https://lab.example.com/feed.xml"
BROKEN = "https://broken.example/feed.xml"
MODEL_Z = "https://lab.example.com/blog/model-z?utm_source=rss&utm_medium=feed"
FULL_TEXT = "https://lab.example.com/blog/full-text-post"


@pytest.fixture
def conn():
    with connect(database_url=TEST_DB) as c:
        _cleanup(c)
        yield c
        _cleanup(c)


def _cleanup(c):
    c.execute(
        "delete from public.articles a using public.sources s "
        "where a.source_id = s.id and s.slug like 'test-ingest-%'"
    )
    c.execute("delete from public.sources where slug like 'test-ingest-%'")
    c.execute("delete from public.pipeline_jobs where metadata ->> 'test' = 'true'")


@pytest.fixture
def slugs(conn):
    tag = uuid.uuid4().hex[:8]
    rows = {
        "lab": ("rss", FEED, {}),
        "broken": ("rss", BROKEN, {}),
        "inbox": ("newsletter", None, {}),
    }
    out = {}
    for key, (stype, feed, config) in rows.items():
        slug = f"test-ingest-{key}-{tag}"
        conn.execute(
            "insert into public.sources (slug, name, source_type, feed_url, config) "
            "values (%s, %s, %s, %s, %s)",
            (slug, f"Test {key}", stype, feed and f"{feed}?{tag}", Jsonb(config)),
        )
        out[key] = slug
    out["tag"] = tag
    return out


class Site:
    """Mock web: feed (with ETag support), article pages, robots.txt."""

    def __init__(self, tag: str) -> None:
        self.tag = tag
        self.requests: list[httpx.Request] = []
        self.robots = "User-agent: *\nAllow: /\n"

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        url = str(request.url)
        if url == f"{FEED}?{self.tag}":
            if request.headers.get("if-none-match") == '"v1"':
                return httpx.Response(304)
            return httpx.Response(
                200, content=fixture_bytes("feed.rss.xml"), headers={"etag": '"v1"'}
            )
        if url == f"{BROKEN}?{self.tag}":
            return httpx.Response(500)
        if url == "https://lab.example.com/robots.txt":
            return httpx.Response(200, text=self.robots)
        if url == MODEL_Z:
            return httpx.Response(200, content=fixture_bytes("article.html"),
                                  headers={"content-type": "text/html; charset=utf-8"})  # fmt: skip
        if url == FULL_TEXT:
            return httpx.Response(403)
        return httpx.Response(404)

    def article_requests(self) -> list[str]:
        return [str(r.url) for r in self.requests if "/blog/" in str(r.url)]


def make_fetcher(site: Site) -> HttpFetcher:
    settings = Settings(_env_file=None, ingest_host_delay_seconds=0, ingest_max_retries=1)
    return HttpFetcher(
        settings,
        client=httpx.Client(transport=httpx.MockTransport(site.handler)),
        resolver=lambda host: ["93.184.216.34"],
        sleep=lambda s: None,
    )


def ingest(conn, fetcher, slugs, keys=("lab", "broken", "inbox"), **opts):
    options = IngestOptions(slugs=[slugs[k] for k in keys], **opts)
    return run_ingest(
        conn, fetcher.settings, fetcher, options, job_metadata={"test": "true"}, now=NOW
    )


def articles(conn, slug):
    return conn.execute(
        "select a.* from public.articles a join public.sources s on s.id = a.source_id "
        "where s.slug = %s order by a.published_at desc",
        (slug,),
    ).fetchall()


def source_row(conn, slug):
    return conn.execute("select * from public.sources where slug = %s", (slug,)).fetchone()


def test_first_run_stores_normalized_articles_and_isolates_failures(conn, slugs):
    site = Site(slugs["tag"])
    report = ingest(conn, make_fetcher(site), slugs)

    by_slug = {s.slug: s for s in report.sources}
    lab = by_slug[slugs["lab"]]
    assert (lab.status, lab.new, lab.too_old, lab.extracted) == ("ok", 2, 1, 2)
    assert lab.extraction_failed == 1  # the 403 page (text came from the feed instead)
    assert by_slug[slugs["broken"]].status == "failed"
    assert "HTTP 500" in by_slug[slugs["broken"]].error
    assert by_slug[slugs["inbox"]].status == "skipped"

    model_z, full_text = articles(conn, slugs["lab"])
    assert model_z["url"] == MODEL_Z
    assert model_z["canonical_url"] == "https://lab.example.com/blog/model-z"
    assert model_z["title"] == "Example Lab releases Model Z"
    assert model_z["author"] == "Jane Example"
    assert model_z["published_at"] == datetime(2026, 12, 18, 8, 0, tzinfo=UTC)
    assert model_z["excerpt"] == "Model Z is faster.\n\nRead more."
    assert model_z["extracted_text"].startswith("Example Lab released Model Z on Friday")
    assert "Cookie settings" not in model_z["extracted_text"]
    assert model_z["image_url"] == "https://lab.example.com/images/model-z.png"
    assert model_z["language"] == "en"
    assert len(model_z["content_hash"]) == 64
    assert model_z["status"] == "ingested"
    assert model_z["embedding"] is None  # Job 7
    assert model_z["metadata"]["extraction"]["status"] == "ok"
    assert model_z["metadata"]["ingest_job_id"] == str(report.job_id)

    assert full_text["extracted_text"].startswith("This post carries its whole body")
    assert full_text["metadata"]["extraction"]["status"] == "failed"
    assert "403" in full_text["metadata"]["extraction"]["reason"]
    assert full_text["metadata"]["extraction"]["fallback"] == "feed_content"

    ok, broken = source_row(conn, slugs["lab"]), source_row(conn, slugs["broken"])
    assert ok["last_fetched_at"] is not None and ok["etag"] == '"v1"'
    assert ok["consecutive_failures"] == 0
    assert broken["consecutive_failures"] == 1 and "HTTP 500" in broken["last_error"]

    job = conn.execute(
        "select * from public.pipeline_jobs where id = %s", (report.job_id,)
    ).fetchone()
    assert job["job_type"] == "ingest" and job["status"] == "completed"
    assert job["metadata"]["totals"]["new"] == 2
    assert job["metadata"]["totals"]["sources_failed"] == 1


def test_reruns_are_cheap_and_never_duplicate(conn, slugs):
    site = Site(slugs["tag"])
    ingest(conn, make_fetcher(site), slugs, keys=("lab",))

    # Second run: the feed answers 304 to our stored ETag.
    site.requests.clear()
    report = ingest(conn, make_fetcher(site), slugs, keys=("lab",))
    assert report.sources[0].status == "not_modified"
    assert site.article_requests() == []

    # Feed changed (no ETag match): known articles are skipped before any page fetch.
    conn.execute("update public.sources set etag = null where slug = %s", (slugs["lab"],))
    site.requests.clear()
    report = ingest(conn, make_fetcher(site), slugs, keys=("lab",))
    lab = report.sources[0]
    assert (lab.new, lab.known) == (0, 2)
    assert site.article_requests() == []
    assert len(articles(conn, slugs["lab"])) == 2

    # A failing source recovers: its error state is cleared on success.
    conn.execute(
        "update public.sources set consecutive_failures = 3, last_error = 'x' where slug = %s",
        (slugs["lab"],),
    )
    ingest(conn, make_fetcher(site), slugs, keys=("lab",))
    row = source_row(conn, slugs["lab"])
    assert (row["consecutive_failures"], row["last_error"]) == (0, None)


def test_run_fails_when_every_source_fails(conn, slugs):
    with pytest.raises(AllSourcesFailedError):
        ingest(conn, make_fetcher(Site(slugs["tag"])), slugs, keys=("broken",))
    job = conn.execute(
        "select status, error_message from public.pipeline_jobs "
        "where metadata ->> 'test' = 'true' order by created_at desc limit 1"
    ).fetchone()
    assert job["status"] == "failed"
    assert "All 1 sources failed" in job["error_message"]


def test_dry_run_writes_nothing(conn, slugs):
    site = Site(slugs["tag"])
    report = ingest(conn, make_fetcher(site), slugs, keys=("lab", "broken"), dry_run=True)
    assert report.job_id is None
    lab = next(s for s in report.sources if s.slug == slugs["lab"])
    assert [p["title"] for p in lab.preview] == [
        "Example Lab releases Model Z",
        "A post with the full text in the feed",
    ]
    assert articles(conn, slugs["lab"]) == []
    assert source_row(conn, slugs["lab"])["last_fetched_at"] is None
    assert source_row(conn, slugs["broken"])["consecutive_failures"] == 0
    jobs = conn.execute(
        "select count(*) as n from public.pipeline_jobs where metadata ->> 'test' = 'true'"
    ).fetchone()
    assert jobs["n"] == 0


def test_robots_disallow_stores_feed_data_without_fetching_the_page(conn, slugs):
    site = Site(slugs["tag"])
    site.robots = "User-agent: *\nDisallow: /blog/\n"
    ingest(conn, make_fetcher(site), slugs, keys=("lab",))
    assert site.article_requests() == []
    model_z, full_text = articles(conn, slugs["lab"])
    assert model_z["extracted_text"] is None
    assert model_z["metadata"]["extraction"] == {"status": "skipped", "reason": "robots_disallow"}
    assert model_z["excerpt"] == "Model Z is faster.\n\nRead more."
    # The feed's own full text is still usable.
    assert full_text["extracted_text"].startswith("This post carries its whole body")


def test_limits_and_unknown_slugs(conn, slugs):
    report = ingest(conn, make_fetcher(Site(slugs["tag"])), slugs, keys=("lab",), max_items=1)
    lab = report.sources[0]
    assert (lab.new, lab.over_limit) == (1, 1)
    # Newest first: the most recent entry is the one taken.
    assert [a["title"] for a in articles(conn, slugs["lab"])] == ["Example Lab releases Model Z"]

    with pytest.raises(ValueError, match="Unknown source slug"):
        run_ingest(
            conn,
            Settings(_env_file=None),
            make_fetcher(Site(slugs["tag"])),
            IngestOptions(slugs=["test-ingest-nope"]),
        )
