"""Deduplication and clustering against the local database, with a fake embedder.

Skipped unless TEST_DATABASE_URL is set. Creates sources with slugs test-cluster-*,
their articles and clusters, and removes them afterwards. Candidate clusters are
restricted to these test sources, so real data is never compared or changed.

The fake embedder gives each headline a chosen vector, so similarities are exact:
vec(axis, cos, noise) has cosine `cos` with the unit vector on `axis`.
"""

import math
import os
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from inshortsai.cluster.runner import ClusterOptions, run_cluster
from inshortsai.config import Settings
from inshortsai.db import connect

TEST_DB = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not TEST_DB, reason="TEST_DATABASE_URL not set")

DIM = 384
T0 = datetime(2026, 12, 18, 9, tzinfo=UTC)
_noise_axes = iter(range(100, DIM))


def vec(axis: int, cos: float = 1.0) -> list[float]:
    """Unit vector with cosine `cos` to axis `axis`, otherwise orthogonal to all others."""
    v = [0.0] * DIM
    v[axis] = cos
    if cos < 1.0:
        v[next(_noise_axes)] = math.sqrt(1 - cos * cos)
    return v


class FakeEmbedder:
    model_name = "fake-test-embedder"

    def __init__(self, vectors: dict[str, list[float]], dim: int = DIM) -> None:
        self.vectors = vectors
        self.dim = dim
        self.calls = 0

    def embed(self, texts):
        self.calls += 1
        return [self.vectors[t.split("\n")[0]] for t in texts]


def settings(**overrides) -> Settings:
    return Settings(
        _env_file=None,
        cluster_merge_threshold=0.88,
        cluster_title_assist_threshold=0.84,
        cluster_title_min=0.45,
        cluster_uncertain_threshold=0.80,
        cluster_window_hours=96,
        **overrides,
    )


@pytest.fixture
def conn():
    with connect(database_url=TEST_DB) as c:
        _cleanup(c)
        yield c
        _cleanup(c)


def _cleanup(c):
    c.execute(
        """
        delete from public.story_clusters where id in (
          select ca.cluster_id from public.cluster_articles ca
          join public.articles a on a.id = ca.article_id
          join public.sources s on s.id = a.source_id
          where s.slug like 'test-cluster-%')
        """
    )
    c.execute(
        "delete from public.articles a using public.sources s "
        "where a.source_id = s.id and s.slug like 'test-cluster-%'"
    )
    c.execute("delete from public.sources where slug like 'test-cluster-%'")
    c.execute("delete from public.pipeline_jobs where metadata ->> 'test' = 'cluster'")


class World:
    """Test sources and a helper to add articles to them."""

    def __init__(self, conn) -> None:
        self.conn = conn
        self.tag = uuid.uuid4().hex[:8]
        self.sources = {}
        for key, stype in (("news", "rss"), ("wire", "rss"), ("lab", "blog")):
            row = conn.execute(
                "insert into public.sources (slug, name, source_type, is_active) "
                "values (%s, %s, %s, false) returning id",
                (f"test-cluster-{key}-{self.tag}", f"Test {key}", stype),
            ).fetchone()
            self.sources[key] = row["id"]
        self.vectors: dict[str, list[float]] = {}

    def article(
        self,
        title: str,
        vector: list[float],
        *,
        source: str = "news",
        hours: float = 0,
        text: str | None = None,
        metadata: dict | None = None,
        slug: str | None = None,
    ) -> uuid.UUID:
        from psycopg.types.json import Jsonb

        from inshortsai.ingest.text import content_hash

        self.vectors[title] = vector
        slug = slug or uuid.uuid4().hex[:10]
        body = text or f"{title}. Unique body {slug}."
        row = self.conn.execute(
            """
            insert into public.articles (source_id, url, canonical_url, title, published_at,
              extracted_text, content_hash, metadata)
            values (%s, %s, %s, %s, %s, %s, %s, %s) returning id
            """,
            (
                self.sources[source],
                f"https://{source}.example/{self.tag}/{slug}",
                f"https://{source}.example/{self.tag}/{slug}",
                title,
                T0 + timedelta(hours=hours),
                body,
                content_hash(body),
                Jsonb(metadata or {}),
            ),
        ).fetchone()
        return row["id"]

    def run(self, s: Settings | None = None, embedder=None, **options):
        return run_cluster(
            self.conn,
            s or settings(),
            embedder or FakeEmbedder(self.vectors),
            ClusterOptions(
                source_ids=list(self.sources.values()),
                restrict_candidates_to_sources=True,
                **options,
            ),
            job_metadata={"test": "cluster"},
        )

    def cluster_of(self, article_id):
        return self.conn.execute(
            """
            select c.*, ca.similarity, ca.is_primary,
                   (select count(*) from public.cluster_articles x where x.cluster_id = c.id) as n
            from public.cluster_articles ca join public.story_clusters c on c.id = ca.cluster_id
            where ca.article_id = %s
            """,
            (article_id,),
        ).fetchone()

    def article_row(self, article_id):
        return self.conn.execute(
            "select status, metadata, embedding is not null as embedded, embedding_model "
            "from public.articles where id = %s",
            (article_id,),
        ).fetchone()


@pytest.fixture
def world(conn):
    return World(conn)


def by_title(report):
    return {o.title: o for o in report.outcomes}


def test_same_story_merges_and_different_story_stays_apart(world):
    a = world.article("Lab ships model Z", vec(0), source="lab")
    b = world.article("Model Z arrives with fanfare", vec(0, 0.93), source="news", hours=2)
    c = world.article("Chip export rules tightened", vec(1), source="wire", hours=3)

    report = world.run()

    out = by_title(report)
    assert out["Lab ships model Z"].action == "new"
    assert out["Model Z arrives with fanfare"].action == "merged"
    assert out["Model Z arrives with fanfare"].reason == "semantic"
    assert out["Chip export rules tightened"].action == "new"
    assert report.totals() == {
        "articles": 3, "embedded": 3, "merged": 1, "new": 2,
        "uncertain": 0, "duplicate": 0, "clusters_created": 2,
    }  # fmt: skip

    ca, cb, cc = (world.cluster_of(x) for x in (a, b, c))
    assert ca["id"] == cb["id"] != cc["id"]
    assert ca["n"] == 2 and ca["status"] == "clustered"
    assert ca["title"] == "Lab ships model Z"  # first-party source stays primary
    assert ca["is_primary"] and not cb["is_primary"]
    assert cb["similarity"] == pytest.approx(0.93, abs=1e-3)
    assert ca["last_article_at"] == T0 + timedelta(hours=2)
    # Centroid is the members' average.
    sim = world.conn.execute(
        "select 1 - (centroid operator(extensions.<=>) %s::extensions.vector) as s "
        "from public.story_clusters where id = %s",
        ("[" + ",".join(map(str, vec(0))) + "]", ca["id"]),
    ).fetchone()["s"]
    assert 0.93 < sim < 1.0

    row = world.article_row(b)
    assert row["status"] == "clustered" and row["embedded"]
    assert row["embedding_model"] == "fake-test-embedder"
    assert row["metadata"]["clustering"]["decision"] == "merge"
    assert row["metadata"]["clustering"]["cluster_id"] == str(ca["id"])

    job = world.conn.execute(
        "select status, metadata from public.pipeline_jobs where id = %s", (report.job_id,)
    ).fetchone()
    assert job["status"] == "completed" and job["metadata"]["merged"] == 1


def test_uncertain_is_kept_apart_and_flagged(world):
    world.article("Startup raises big round", vec(2))
    u = world.article("Different startup news entirely", vec(2, 0.83), hours=1)

    out = by_title(world.run())["Different startup news entirely"]

    assert out.action == "uncertain"
    assert out.near_title == "Startup raises big round"
    cluster = world.cluster_of(u)
    assert cluster["n"] == 1 and cluster["is_primary"]
    meta = world.article_row(u)["metadata"]["clustering"]
    assert meta["decision"] == "uncertain"
    assert meta["possible_duplicate_of"] != meta["cluster_id"]
    assert meta["semantic"] == pytest.approx(0.83, abs=1e-3)


def test_headline_agreement_tips_a_close_call_into_a_merge(world):
    world.article("Acme launches Rocket robot vacuum", vec(3))
    world.article("Acme Rocket robot vacuum launches today", vec(3, 0.86), source="wire", hours=1)
    world.article("Unrelated headline here", vec(4))
    world.article("Something else about chips", vec(4, 0.86), hours=1)

    out = by_title(world.run())

    assert out["Acme Rocket robot vacuum launches today"].action == "merged"
    assert out["Acme Rocket robot vacuum launches today"].reason == "semantic+title"
    assert out["Something else about chips"].action == "uncertain"


def test_exact_duplicates_are_skipped(world):
    first = world.article("Original report", vec(5), text="Same text everywhere. " * 20)
    copy = world.article(
        "Syndicated copy", vec(5), source="wire", hours=1, text="same TEXT everywhere. " * 20
    )
    # Different address in the feed, but the page declares the first article as canonical.
    canonical = world.conn.execute(
        "select canonical_url from public.articles where id = %s", (first,)
    ).fetchone()["canonical_url"]
    alias = world.article(
        "Same article via another link",
        vec(5),
        source="wire",
        hours=2,
        metadata={"page_canonical_url": canonical + "?utm_source=feed"},
    )

    report = world.run()

    out = by_title(report)
    assert out["Syndicated copy"].action == "duplicate"
    assert out["Syndicated copy"].reason == "same_content"
    assert out["Same article via another link"].action == "duplicate"
    assert out["Same article via another link"].reason == "same_url"
    for dup in (copy, alias):
        row = world.article_row(dup)
        assert row["status"] == "skipped"
        assert row["metadata"]["deduplication"]["duplicate_of"] == str(first)
        assert world.cluster_of(dup) is None
    assert world.cluster_of(first)["n"] == 1


def test_first_party_source_becomes_primary(world):
    news = world.article("Outlet: Lab quietly ships model Q", vec(6), source="news")
    lab = world.article("Introducing model Q", vec(6, 0.95), source="lab", hours=1)

    world.run()

    cluster = world.cluster_of(lab)
    assert cluster["is_primary"] and not world.cluster_of(news)["is_primary"]
    assert cluster["title"] == "Introducing model Q"


def test_joining_a_drafted_story_sets_has_new_sources(world):
    first = world.article("Big launch", vec(7))
    world.run()
    cluster_id = world.cluster_of(first)["id"]
    world.conn.execute(
        "update public.story_clusters set status = 'pending_review', title = 'Edited' "
        "where id = %s",
        (cluster_id,),
    )

    late = world.article("Big launch follow-up from another outlet", vec(7, 0.95), hours=5)
    world.run()

    cluster = world.cluster_of(late)
    assert cluster["id"] == cluster_id
    assert cluster["has_new_sources"] is True
    assert cluster["status"] == "pending_review"  # drafting state is not touched
    assert cluster["title"] == "Edited"


def test_old_clusters_outside_the_window_are_not_joined(world):
    world.article("Old story", vec(8))
    late = world.article("Same story, a week later", vec(8, 0.99), hours=24 * 7)

    out = by_title(world.run())

    assert out["Same story, a week later"].action == "new"
    assert out["Same story, a week later"].semantic is None  # no candidate in window
    assert world.cluster_of(late)["n"] == 1


def test_rerun_is_idempotent_and_reuses_embeddings(world):
    world.article("Story one", vec(9))
    world.article("Story two", vec(10))
    first = world.run()
    assert len(first.outcomes) == 2

    embedder = FakeEmbedder(world.vectors)
    second = world.run(embedder=embedder)
    assert second.outcomes == [] and second.embedded == 0
    assert embedder.calls == 0


def test_limit_processes_oldest_first(world):
    world.article("Newer", vec(11), hours=5)
    world.article("Older", vec(12), hours=1)

    report = world.run(limit=1)

    assert [o.title for o in report.outcomes] == ["Older"]


def test_dry_run_writes_nothing(world):
    a = world.article("Dry A", vec(13))
    world.article("Dry B", vec(13, 0.95), hours=1)

    report = world.run(dry_run=True)

    assert report.job_id is None
    assert {o.action for o in report.outcomes} == {"new", "merged"}
    row = world.article_row(a)
    assert row["status"] == "ingested" and not row["embedded"]
    assert world.cluster_of(a) is None
    jobs = world.conn.execute(
        "select count(*) as n from public.pipeline_jobs where metadata ->> 'test' = 'cluster'"
    ).fetchone()["n"]
    assert jobs == 0


def test_wrong_embedding_size_fails_the_job_without_changes(world):
    a = world.article("Any", vec(14))

    with pytest.raises(ValueError, match="dimensions"):
        world.run(embedder=FakeEmbedder(world.vectors, dim=128))

    assert world.article_row(a)["status"] == "ingested"
    job = world.conn.execute(
        "select status, error_message from public.pipeline_jobs "
        "where metadata ->> 'test' = 'cluster' order by created_at desc limit 1"
    ).fetchone()
    assert job["status"] == "failed" and "dimensions" in job["error_message"]


def test_new_coverage_never_revives_a_rejected_story(world):
    """A rejected story stays rejected when more articles about it arrive: they join it
    (so they don't become a fresh duplicate story), and it is never generated again."""
    from inshortsai.generate.runner import GenerateOptions, run_generate
    from tests.generate.helpers import FakeLLM

    first = world.article("Rejected story", vec(15))
    world.run()
    cluster_id = world.cluster_of(first)["id"]
    world.conn.execute(
        "update public.story_clusters set status = 'rejected' where id = %s", (cluster_id,)
    )

    late = world.article("More coverage of the rejected story", vec(15, 0.95), hours=3)
    world.run()

    cluster = world.cluster_of(late)
    assert cluster["id"] == cluster_id
    assert cluster["status"] == "rejected" and cluster["has_new_sources"] is True

    report = run_generate(
        world.conn,
        settings(),
        FakeLLM(),  # fails the test if called
        GenerateOptions(cluster_ids=[cluster_id]),
        job_metadata={"test": "cluster"},
    )
    assert report.results == []
    posts = world.conn.execute(
        "select count(*) as n from public.posts where cluster_id = %s", (cluster_id,)
    ).fetchone()["n"]
    assert posts == 0
