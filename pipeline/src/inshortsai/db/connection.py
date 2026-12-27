"""Postgres connections.

Connections are autocommit by default, so each job-status update is saved
immediately, even if the job's own work later fails. Code that needs several
statements to succeed or fail together wraps them in `with conn.transaction():`.
"""

from collections.abc import Iterator
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row

from inshortsai.config import Settings, get_settings


class DatabaseConfigError(RuntimeError):
    """DATABASE_URL is missing or unusable."""


class DatabaseConnectionError(RuntimeError):
    """The database could not be reached."""


Connection = psycopg.Connection[dict]


@contextmanager
def connect(
    settings: Settings | None = None, *, database_url: str | None = None
) -> Iterator[Connection]:
    settings = settings or get_settings()
    url = database_url or (
        settings.database_url.get_secret_value() if settings.database_url else None
    )
    if not url:
        raise DatabaseConfigError(
            "DATABASE_URL is not set. Copy pipeline/.env.example to pipeline/.env and set it "
            "(local Supabase: postgresql://postgres:postgres@127.0.0.1:54322/postgres)."
        )
    _check_url_syntax(url)
    is_local = any(h in url for h in ("@127.0.0.1", "@localhost"))
    try:
        conn = psycopg.connect(
            url,
            autocommit=True,
            row_factory=dict_row,
            connect_timeout=10,
            application_name="inshortsai-pipeline",
            # Supabase's transaction pooler does not support prepared statements.
            prepare_threshold=None,
        )
    except psycopg.OperationalError as exc:
        raise DatabaseConnectionError(
            f"Could not connect to the database: {exc}".strip()
            + (
                "\nIs Supabase running? Locally, check with `npx supabase status`."
                if is_local
                else "\nCheck DATABASE_URL in pipeline/.env (Supabase → Connect → Session pooler)"
                " and that the project isn't paused."
            )
        ) from exc
    try:
        yield conn
    finally:
        conn.close()


def check_database(conn: Connection) -> dict[str, object]:
    """Connectivity check: server version, pgvector, and that migrations have run."""
    row = conn.execute(
        """
        select
          current_setting('server_version') as server_version,
          (select extversion from pg_extension where extname = 'vector') as pgvector_version,
          to_regclass('public.pipeline_jobs') is not null as schema_migrated,
          (select count(*) from pg_tables where schemaname = 'public') as public_tables
        """
    ).fetchone()
    assert row is not None
    # Which database this is (local or hosted). Host and port only, never credentials.
    result: dict[str, object] = {"host": f"{conn.info.host}:{conn.info.port}", **row}
    result["categories"] = (
        conn.execute("select count(*) as n from public.categories").fetchone()["n"]
        if result["schema_migrated"]
        else None
    )
    return result


def _check_url_syntax(url: str) -> None:
    """Catch a password with URL special characters before it is misread as a host name.

    Never puts any part of the URL in the message: it would include the password.
    """
    if "://" not in url:
        return  # key=value connection string: nothing to check
    rest = url.split("://", 1)[1]
    authority = rest.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
    credentials = authority.rsplit("@", 1)[0] if "@" in authority else ""
    if ":[" in credentials and credentials.endswith("]"):
        raise DatabaseConfigError(
            "DATABASE_URL still has the square brackets from Supabase's [YOUR-PASSWORD] "
            "placeholder around the password. Remove the [ and ]."
        )
    if rest.count("@") > 1 or ("@" in rest and "@" not in authority):
        raise DatabaseConfigError(
            "The password in DATABASE_URL contains a character that breaks the URL "
            "(@ / : # ? or %). Either reset the database password to letters and digits only "
            "(Supabase → Project Settings → Database), or write those characters encoded: "
            "@ as %40, / as %2F, : as %3A, # as %23, ? as %3F, % as %25."
        )
