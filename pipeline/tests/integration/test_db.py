"""Integration tests against a real (local) Supabase database.

Skipped unless TEST_DATABASE_URL is set. Never point it at production: these
tests write and delete pipeline_jobs rows.

    TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres uv run pytest
"""

import os
from datetime import timedelta

import pytest

from inshortsai.db import connect
from inshortsai.db.connection import check_database
from inshortsai.db.jobs import JobAlreadyRunningError, PipelineJobRepository, track_job

TEST_DB = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not TEST_DB, reason="TEST_DATABASE_URL not set")


@pytest.fixture
def conn():
    with connect(database_url=TEST_DB) as c:
        # Start clean and leave clean: no stray running jobs from other tests.
        c.execute("delete from public.pipeline_jobs where metadata ->> 'test' = 'true'")
        yield c
        c.execute("delete from public.pipeline_jobs where metadata ->> 'test' = 'true'")


TEST_META = {"test": "true"}


def test_database_is_migrated(conn):
    info = check_database(conn)
    assert info["schema_migrated"] is True
    assert info["pgvector_version"]
    assert info["categories"] == 8
    assert info["host"] == f"{conn.info.host}:{conn.info.port}"
    assert conn.info.password not in str(info["host"])


def test_successful_job_is_recorded(conn):
    with track_job(conn, "ingest", TEST_META) as run:
        assert PipelineJobRepository(conn).get(run.id)["status"] == "running"
        run.metadata["articles_inserted"] = 3
    job = PipelineJobRepository(conn).get(run.id)
    assert job["status"] == "completed"
    assert job["started_at"] is not None and job["completed_at"] is not None
    assert job["metadata"] == {"test": "true", "articles_inserted": 3}


def test_failed_job_records_error_and_reraises(conn):
    with pytest.raises(ValueError), track_job(conn, "cluster", TEST_META) as run:
        raise ValueError("feed returned 500")
    job = PipelineJobRepository(conn).get(run.id)
    assert job["status"] == "failed"
    assert job["error_message"] == "ValueError: feed returned 500"
    assert job["completed_at"] is not None


def test_concurrent_run_of_same_job_is_blocked(conn):
    with track_job(conn, "generate", TEST_META):
        with pytest.raises(JobAlreadyRunningError):
            PipelineJobRepository(conn).start("generate", TEST_META)
        # A different job type is allowed to run at the same time.
        with track_job(conn, "ingest", TEST_META):
            pass


def test_stale_running_job_is_marked_failed(conn):
    repo = PipelineJobRepository(conn)
    stale_id = repo.start("ingest", TEST_META)
    conn.execute(
        "update public.pipeline_jobs set started_at = now() - interval '7 hours' where id = %s",
        (stale_id,),
    )
    new_id = repo.start("ingest", TEST_META)  # does not raise: stale run is cleared first
    assert repo.get(stale_id)["status"] == "failed"
    assert "stale" in repo.get(stale_id)["error_message"]
    assert repo.get(new_id)["status"] == "running"
    repo.complete(new_id)
    assert repo.fail_stale("ingest", timedelta(hours=1)) == 0
