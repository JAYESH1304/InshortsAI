"""Draft generation against the local database, with a fake LLM.

Skipped unless TEST_DATABASE_URL is set. Creates sources with slugs test-generate-*,
articles, clusters and drafts, and removes them afterwards. Every run is scoped to
the test clusters, so real clusters are never sent anywhere or changed.
"""

import os
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from inshortsai.config import Settings
from inshortsai.db import connect
from inshortsai.generate.llm import LLMConfigError, LLMError, LLMResponse, RateLimitExhausted
from inshortsai.generate.runner import GenerateOptions, run_generate
from tests.generate.helpers import FakeLLM, draft_json, words

TEST_DB = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not TEST_DB, reason="TEST_DATABASE_URL not set")
ADMIN_EMAIL = "admin@example.com"  # seeded dev admin (supabase/seed.sql)


def settings(**overrides) -> Settings:
    return Settings(
        _env_file=None,
        generate_output_attempts=2,
        generate_max_failures=2,
        generate_max_age_hours=96,
        generate_max_articles=3,
        generate_max_chars_per_article=1000,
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
        delete from public.posts where cluster_id in (
          select ca.cluster_id from public.cluster_articles ca
          join public.articles a on a.id = ca.article_id
          join public.sources s on s.id = a.source_id where s.slug like 'test-generate-%')
        """
    )
    c.execute(
        """
        delete from public.story_clusters where id in (
          select ca.cluster_id from public.cluster_articles ca
          join public.articles a on a.id = ca.article_id
          join public.sources s on s.id = a.source_id where s.slug like 'test-generate-%')
        """
    )
    c.execute(
        "delete from public.articles a using public.sources s "
        "where a.source_id = s.id and s.slug like 'test-generate-%'"
    )
    c.execute("delete from public.sources where slug like 'test-generate-%'")
    c.execute("delete from public.pipeline_jobs where metadata ->> 'test' = 'generate'")


class World:
    def __init__(self, conn) -> None:
        self.conn = conn
        self.tag = uuid.uuid4().hex[:8]
        self.sources = {}
        for key, name in (("lab", "Lab Blog"), ("news", "Daily News")):
            self.sources[key] = conn.execute(
                "insert into public.sources (slug, name, source_type, is_active) "
                "values (%s, %s, 'blog', false) returning id",
                (f"test-generate-{key}-{self.tag}", name),
            ).fetchone()["id"]
        self.cluster_ids: list[uuid.UUID] = []

    def cluster(self, *articles, status="clustered", age_hours=1.0, title=None):
        """articles: (source_key, title, text, similarity) tuples; the first is primary."""
        last = datetime.now(UTC) - timedelta(hours=age_hours)
        cid = self.conn.execute(
            "insert into public.story_clusters (title, status, last_article_at) "
            "values (%s, %s, %s) returning id",
            (title or articles[0][1], status, last),
        ).fetchone()["id"]
        for i, (source, a_title, text, sim) in enumerate(articles):
            slug = uuid.uuid4().hex[:10]
            aid = self.conn.execute(
                """
                insert into public.articles (source_id, url, canonical_url, title, published_at,
                  extracted_text, status)
                values (%s, %s, %s, %s, %s, %s, 'clustered') returning id
                """,
                (
                    self.sources[source],
                    f"https://{source}.example/{self.tag}/{slug}",
                    f"https://{source}.example/{self.tag}/{slug}",
                    a_title,
                    last - timedelta(minutes=i),
                    text,
                ),
            ).fetchone()["id"]
            self.conn.execute(
                "insert into public.cluster_articles (cluster_id, article_id, similarity, "
                "is_primary) values (%s, %s, %s, %s)",
                (cid, aid, sim, i == 0),
            )
        self.cluster_ids.append(cid)
        return cid

    def run(self, llm, s=None, **options):
        options.setdefault("cluster_ids", self.cluster_ids)
        return run_generate(
            self.conn, s or settings(), llm, GenerateOptions(**options),
            job_metadata={"test": "generate"},
        )  # fmt: skip

    def drafts(self, cid):
        return self.conn.execute(
            "select * from public.editorial_drafts where cluster_id = %s order by created_at",
            (cid,),
        ).fetchall()

    def status(self, cid):
        return self.conn.execute(
            "select status, importance_score from public.story_clusters where id = %s", (cid,)
        ).fetchone()

    def articles(self, cid):
        return self.conn.execute(
            "select a.id, a.url from public.cluster_articles ca "
            "join public.articles a on a.id = ca.article_id where ca.cluster_id = %s "
            "order by ca.is_primary desc, ca.similarity desc",
            (cid,),
        ).fetchall()


@pytest.fixture
def world(conn):
    return World(conn)


TEXT = "The lab released model Z today. " * 20


def test_generates_a_validated_draft_with_provenance(world):
    cid = world.cluster(
        ("lab", "Introducing model Z", TEXT * 3, 1.0),  # 1,920 chars: cut to 1,000
        ("news", "Thin item", "", 0.95),  # no text: sent after articles with text
        ("news", "Model Z is here", "Outlet coverage of model Z. " * 20, 0.93),
    )
    llm = FakeLLM(draft_json(source_refs=["S1", "S2"]))

    report = world.run(llm)

    [result] = report.results
    assert result.status == "generated" and result.attempts == 1 and result.articles_sent == 3
    [draft] = world.drafts(cid)
    arts = world.articles(cid)
    assert draft["generation_status"] == "completed"
    assert draft["reviewer_status"] == "pending_review"
    assert draft["headline"] == "Lab releases model Z with faster reasoning"
    assert draft["summary"] == words(55)
    assert draft["suggested_categories"] == ["models-benchmarks", "research"]
    assert draft["suggested_tags"] == ["lab", "model-z"]
    assert draft["importance_score"] == 7
    assert draft["model_name"] == "fake-llm" and draft["prompt_version"] == "draft-v3"
    arts = [arts[0], arts[2], arts[1]]  # primary, then with text, then thin
    assert draft["input_article_ids"] == [a["id"] for a in arts]
    assert draft["sources"] == [
        {"ref": "S1", "article_id": str(arts[0]["id"]), "url": arts[0]["url"]},
        {"ref": "S2", "article_id": str(arts[1]["id"]), "url": arts[1]["url"]},
    ]
    assert draft["raw_output"]["attempts"][0]["output"]["importance"] == 7
    assert world.status(cid) == {"status": "pending_review", "importance_score": 7}

    # What the model saw: rules, then the delimited sources (text truncated), no URLs.
    call = llm.calls[0]
    assert call["name"] == "editorial_draft"
    assert "untrusted" in call["messages"][0]["content"]
    user = call["messages"][1]["content"]
    assert user.index('<source ref="S1">') < user.index("Introducing model Z")
    assert "Publication: Lab Blog" in user and "Thin item" in user
    assert "…" in user and "model Z today. " * 40 not in user
    assert call["schema"]["properties"]["source_refs"]["items"]["enum"] == ["S1", "S2", "S3"]

    job = world.conn.execute(
        "select status, metadata from public.pipeline_jobs where id = %s", (report.job_id,)
    ).fetchone()
    assert job["status"] == "completed"
    assert job["metadata"]["generated"] == 1 and job["metadata"]["tokens"] == 1000


def test_invalid_output_is_fed_back_and_retried(world):
    cid = world.cluster(("lab", "Story", TEXT, 1.0))
    llm = FakeLLM(draft_json(summary="Too short.", source_refs=["S7"]), draft_json())

    [result] = world.run(llm).results

    assert result.status == "generated" and result.attempts == 2
    retry = llm.calls[1]["messages"]
    assert retry[2]["role"] == "assistant"
    assert "summary has 2 words" in retry[3]["content"]
    assert "source_refs ['S7'] do not exist" in retry[3]["content"]  # all problems at once
    [draft] = world.drafts(cid)
    assert len(draft["raw_output"]["attempts"]) == 2
    assert draft["raw_output"]["attempts"][0]["problems"]


def test_api_error_on_one_attempt_is_retried(world):
    world.cluster(("lab", "Story", TEXT, 1.0))
    llm = FakeLLM(LLMError("Groq HTTP 400: json_validate_failed"), draft_json())
    assert world.run(llm).results[0].status == "generated"


def test_cut_off_reply_counts_as_invalid(world):
    world.cluster(("lab", "Story", TEXT, 1.0))
    cut = LLMResponse(content='{"headline": "La', model="m", finish_reason="length")
    llm = FakeLLM(cut, draft_json())
    [result] = world.run(llm).results
    assert result.status == "generated"
    assert "cut off" in llm.calls[1]["messages"][3]["content"]


def test_failures_are_recorded_retried_later_and_then_given_up(world):
    cid = world.cluster(("lab", "Story", TEXT, 1.0))
    bad = draft_json(importance=42)

    first = world.run(FakeLLM(bad, bad)).results[0]
    assert first.status == "failed" and "importance" in first.error
    [failed] = world.drafts(cid)
    assert failed["generation_status"] == "failed"
    assert failed["headline"] is None and "importance" in failed["generation_error"]
    assert len(failed["raw_output"]["attempts"]) == 2
    assert world.status(cid)["status"] == "generation_failed"

    # Picked again on the next run; fails again → GENERATE_MAX_FAILURES (2) reached.
    assert world.run(FakeLLM(bad, bad)).results[0].status == "failed"
    assert world.run(FakeLLM()).results == []
    # Naming it explicitly (CLI --cluster) overrides the limit.
    assert world.run(FakeLLM(draft_json()), force=True).results[0].status == "generated"
    assert [d["generation_status"] for d in world.drafts(cid)] == ["failed", "failed", "completed"]


def test_generated_clusters_are_not_generated_again(world):
    world.cluster(("lab", "Story", TEXT, 1.0))
    world.run(FakeLLM(draft_json()))
    assert world.run(FakeLLM()).results == []  # FakeLLM() would fail if called


def test_reviewed_and_drafted_clusters_are_not_eligible(world):
    for status in ("pending_review", "approved", "rejected", "published", "generated"):
        world.cluster(("lab", f"Story {status}", TEXT, 1.0), status=status)
    assert world.run(FakeLLM()).results == []


def test_old_clusters_are_skipped_unless_forced(world):
    world.cluster(("lab", "Old story", TEXT, 1.0), age_hours=200)
    assert world.run(FakeLLM()).results == []
    assert world.run(FakeLLM(draft_json()), force=True).results[0].status == "generated"


def test_not_enough_text_fails_without_calling_the_model(world):
    cid = world.cluster(("lab", "Headline only", "", 1.0))
    [result] = world.run(FakeLLM()).results
    assert result.status == "failed" and result.error == "not enough source text"
    assert world.status(cid)["status"] == "generation_failed"


def test_most_covered_story_goes_first_and_limit_applies(world):
    world.cluster(("lab", "Single-source story", TEXT, 1.0))
    multi = world.cluster(("lab", "Big story", TEXT, 1.0), ("news", "Big story too", TEXT, 0.95))
    [result] = world.run(FakeLLM(draft_json()), limit=1).results
    assert result.cluster_id == str(multi)


def test_quota_exhaustion_releases_the_cluster_and_stops(world):
    a = world.cluster(("lab", "A", TEXT, 1.0), ("news", "A2", TEXT, 0.95))
    b = world.cluster(("lab", "B", TEXT, 1.0), ("news", "B2", TEXT, 0.95))
    world.cluster(("lab", "C", TEXT, 1.0))
    llm = FakeLLM(draft_json(), RateLimitExhausted("Groq rate limit reached; wait 5 h", 18000))

    report = world.run(llm)

    assert [r.status for r in report.results] == ["generated"]
    assert "rate limit" in report.stopped
    assert len(llm.calls) == 2  # C was never attempted
    statuses = {world.status(a)["status"], world.status(b)["status"]}
    assert statuses == {"pending_review", "clustered"}  # released, not failed
    assert sum(len(world.drafts(c)) for c in (a, b)) == 1
    job = world.conn.execute(
        "select status, metadata from public.pipeline_jobs where id = %s", (report.job_id,)
    ).fetchone()
    assert job["status"] == "completed" and "rate limit" in job["metadata"]["stopped"]


def test_config_error_releases_the_cluster_and_fails_the_job(world):
    cid = world.cluster(("lab", "Story", TEXT, 1.0))
    with pytest.raises(LLMConfigError):
        world.run(FakeLLM(LLMConfigError("Groq rejected the API key (401)")))
    assert world.status(cid)["status"] == "clustered"
    assert world.drafts(cid) == []
    job = world.conn.execute(
        "select status from public.pipeline_jobs where metadata ->> 'test' = 'generate'"
    ).fetchone()
    assert job["status"] == "failed"


def test_interrupted_run_is_recovered(world):
    cid = world.cluster(("lab", "Story", TEXT, 1.0), status="generating")
    report = world.run(FakeLLM(draft_json()))
    assert report.interrupted_reset >= 1
    assert world.status(cid)["status"] == "pending_review"


def test_dry_run_sends_and_writes_nothing(world):
    ok = world.cluster(("lab", "Story", TEXT, 1.0))
    thin = world.cluster(("lab", "No text", "", 1.0))
    report = run_generate(
        world.conn, settings(), None, GenerateOptions(cluster_ids=world.cluster_ids, dry_run=True)
    )
    by_id = {r.cluster_id: r for r in report.results}
    assert report.job_id is None
    assert by_id[str(ok)].status == "would_generate" and by_id[str(ok)].articles_sent == 1
    assert by_id[str(thin)].status == "failed"
    assert world.status(ok)["status"] == "clustered" and world.drafts(ok) == []


def test_generated_draft_can_be_approved_as_is(world):
    """The validator's limits match the reviewer form and approve_draft: an
    unedited generated draft publishes, with the articles sent as its sources."""
    cid = world.cluster(
        ("lab", "Introducing model Z", TEXT, 1.0), ("news", "Model Z is here", TEXT, 0.93)
    )
    world.run(FakeLLM(draft_json()))
    [draft] = world.drafts(cid)
    admin = world.conn.execute(
        "select id from auth.users where email = %s", (ADMIN_EMAIL,)
    ).fetchone()
    if admin is None:
        pytest.skip("seeded dev admin not present")
    with world.conn.transaction(force_rollback=True):
        world.conn.execute("set local role authenticated")
        world.conn.execute(
            "select set_config('request.jwt.claims', %s, true)",
            (f'{{"sub":"{admin["id"]}","role":"authenticated"}}',),
        )
        post_id = world.conn.execute(
            "select public.approve_draft(%s) as id", (draft["id"],)
        ).fetchone()["id"]
        world.conn.execute("reset role")
        post = world.conn.execute(
            "select headline, summary, importance_score from public.posts where id = %s",
            (post_id,),
        ).fetchone()
        sources = world.conn.execute(
            "select source_name from public.post_sources where post_id = %s order by position",
            (post_id,),
        ).fetchall()
    assert post["headline"] == draft["headline"] and post["importance_score"] == 7
    assert [s["source_name"] for s in sources] == ["Lab Blog", "Daily News"]
