"""pipeline_jobs: one row per job execution (pending → running → completed | failed)."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta
from typing import Any, Literal
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from inshortsai.db.connection import Connection
from inshortsai.log import get_logger

JobType = Literal["ingest", "cluster", "generate"]

log = get_logger(__name__)

# A run with no completion recorded after this long is assumed to have crashed.
DEFAULT_STALE_AFTER = timedelta(hours=6)


class JobAlreadyRunningError(RuntimeError):
    """Another run of the same job type is in progress."""


class PipelineJobRepository:
    def __init__(self, conn: Connection) -> None:
        self.conn = conn

    def fail_stale(self, job_type: JobType, stale_after: timedelta = DEFAULT_STALE_AFTER) -> int:
        cur = self.conn.execute(
            """
            update public.pipeline_jobs
            set status = 'failed', completed_at = now(),
                error_message = 'Marked stale: no completion recorded (process probably crashed)'
            where job_type = %s and status = 'running' and started_at < now() - %s
            """,
            (job_type, stale_after),
        )
        return cur.rowcount

    def start(self, job_type: JobType, metadata: dict[str, Any] | None = None) -> UUID:
        stale = self.fail_stale(job_type)
        if stale:
            log.warning("stale_jobs_marked_failed", job_type=job_type, count=stale)
        try:
            row = self.conn.execute(
                """
                insert into public.pipeline_jobs (job_type, status, started_at, metadata)
                values (%s, 'running', now(), %s)
                returning id
                """,
                (job_type, Jsonb(metadata or {})),
            ).fetchone()
        except psycopg.errors.UniqueViolation as exc:
            raise JobAlreadyRunningError(
                f"A '{job_type}' job is already running. Wait for it to finish, or if it "
                f"crashed it will be marked stale after {DEFAULT_STALE_AFTER}."
            ) from exc
        assert row is not None
        return row["id"]

    def complete(self, job_id: UUID, metadata: dict[str, Any] | None = None) -> None:
        self.conn.execute(
            """
            update public.pipeline_jobs
            set status = 'completed', completed_at = now(), metadata = metadata || %s
            where id = %s
            """,
            (Jsonb(metadata or {}), job_id),
        )

    def fail(self, job_id: UUID, error: str, metadata: dict[str, Any] | None = None) -> None:
        self.conn.execute(
            """
            update public.pipeline_jobs
            set status = 'failed', completed_at = now(), error_message = %s,
                metadata = metadata || %s
            where id = %s
            """,
            (error[:4000], Jsonb(metadata or {}), job_id),
        )

    def get(self, job_id: UUID) -> dict[str, Any] | None:
        return self.conn.execute(
            "select * from public.pipeline_jobs where id = %s", (job_id,)
        ).fetchone()

    def recent(self, limit: int = 20, job_type: JobType | None = None) -> list[dict[str, Any]]:
        return self.conn.execute(
            """
            select id, job_type, status, started_at, completed_at, error_message, metadata
            from public.pipeline_jobs
            where %(job_type)s::text is null or job_type = %(job_type)s
            order by created_at desc
            limit %(limit)s
            """,
            {"job_type": job_type, "limit": limit},
        ).fetchall()


class JobRun:
    """Handle given to a running job so it can report result metadata."""

    def __init__(self, job_id: UUID) -> None:
        self.id = job_id
        self.metadata: dict[str, Any] = {}


@contextmanager
def track_job(
    conn: Connection, job_type: JobType, metadata: dict[str, Any] | None = None
) -> Iterator[JobRun]:
    """Record a job run. Exceptions mark it failed (with the error) and re-raise."""
    repo = PipelineJobRepository(conn)
    run = JobRun(repo.start(job_type, metadata))
    bound = log.bind(job_type=job_type, job_id=str(run.id))
    bound.info("job_started")
    try:
        yield run
    except BaseException as exc:
        repo.fail(run.id, f"{type(exc).__name__}: {exc}", run.metadata)
        bound.error("job_failed", error=str(exc), error_type=type(exc).__name__)
        raise
    repo.complete(run.id, run.metadata)
    bound.info("job_completed", **run.metadata)
