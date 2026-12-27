"""Source configuration: pipeline/sources.toml (reviewed in git) → public.sources (runtime).

`inshortsai sources sync` upserts the file into the table by slug. The table also holds
runtime state (etag, last error, ...), which the file never touches.
"""

import tomllib
from pathlib import Path
from typing import Any, Literal
from uuid import UUID

from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from inshortsai.db.connection import Connection
from inshortsai.ingest.connectors.base import SourceRecord
from inshortsai.ingest.urls import is_http_url

SourceType = Literal["rss", "blog", "arxiv", "newsletter", "api", "other"]


class SourceOptions(BaseModel):
    """Optional per-source settings, stored in sources.config."""

    model_config = ConfigDict(extra="forbid")

    max_items: int | None = Field(None, ge=1, le=200)
    lookback_hours: int | None = Field(None, ge=1, le=24 * 30)
    # false: don't fetch article pages; store the feed's own text only.
    extract: bool = True


class SourceConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slug: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=80)
    name: str = Field(min_length=1, max_length=120)
    type: SourceType
    feed_url: str | None = None
    homepage_url: str | None = None
    active: bool = True
    options: SourceOptions = Field(default_factory=SourceOptions)

    @field_validator("feed_url", "homepage_url")
    @classmethod
    def _http(cls, value: str | None) -> str | None:
        if value is not None and not is_http_url(value):
            raise ValueError("must be an http(s) URL")
        return value

    @model_validator(mode="after")
    def _feed_needed(self) -> "SourceConfig":
        if self.type in ("rss", "blog", "arxiv") and not self.feed_url:
            raise ValueError(f"type '{self.type}' needs a feed_url")
        return self


class SourcesFileError(ValueError):
    """sources.toml is missing or invalid. The message says what to fix."""


def load_sources_file(path: str | Path) -> list[SourceConfig]:
    path = Path(path)
    if not path.is_file():
        raise SourcesFileError(f"Sources file not found: {path.resolve()}")
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as exc:
        raise SourcesFileError(f"{path}: invalid TOML: {exc}") from exc

    raw = data.get("sources")
    if not isinstance(raw, list) or not raw:
        raise SourcesFileError(f"{path}: expected at least one [[sources]] table")

    sources: list[SourceConfig] = []
    problems: list[str] = []
    for i, item in enumerate(raw, start=1):
        try:
            sources.append(SourceConfig.model_validate(item))
        except ValidationError as exc:
            label = item.get("slug", f"#{i}") if isinstance(item, dict) else f"#{i}"
            for err in exc.errors():
                where = ".".join(str(p) for p in err["loc"]) or "source"
                problems.append(f"source {label}: {where}: {err['msg']}")

    for field in ("slug", "feed_url"):
        seen: set[str] = set()
        for s in sources:
            value = getattr(s, field)
            if value and value in seen:
                problems.append(f"duplicate {field}: {value}")
            if value:
                seen.add(value)

    if problems:
        raise SourcesFileError(f"{path} has problems:\n  - " + "\n  - ".join(problems))
    return sources


class SourceRepository:
    def __init__(self, conn: Connection) -> None:
        self.conn = conn

    def sync(self, sources: list[SourceConfig]) -> dict[str, list[str]]:
        """Upsert by slug in one transaction. Returns created/updated slugs, and slugs
        in the database that the file doesn't mention (left unchanged)."""
        created: list[str] = []
        updated: list[str] = []
        with self.conn.transaction():
            for s in sources:
                row = self.conn.execute(
                    """
                    insert into public.sources
                      (slug, name, source_type, feed_url, homepage_url, is_active, config)
                    values (%s, %s, %s, %s, %s, %s, %s)
                    on conflict (slug) do update set
                      name = excluded.name, source_type = excluded.source_type,
                      feed_url = excluded.feed_url, homepage_url = excluded.homepage_url,
                      is_active = excluded.is_active, config = excluded.config
                    returning (xmax = 0) as inserted
                    """,
                    (
                        s.slug,
                        s.name,
                        s.type,
                        s.feed_url,
                        s.homepage_url,
                        s.active,
                        Jsonb(s.options.model_dump(exclude_defaults=True)),
                    ),
                ).fetchone()
                assert row is not None
                (created if row["inserted"] else updated).append(s.slug)
            file_slugs = [s.slug for s in sources]
            others = self.conn.execute(
                "select slug from public.sources where slug <> all(%s) order by slug",
                (file_slugs,),
            ).fetchall()
        return {"created": created, "updated": updated, "not_in_file": [r["slug"] for r in others]}

    def for_ingest(self, slugs: list[str] | None = None) -> list[SourceRecord]:
        """Active sources, or exactly the named ones (even if inactive) when slugs is given."""
        rows = self.conn.execute(
            """
            select id, slug, name, source_type, feed_url, homepage_url, config, etag, last_modified
            from public.sources
            where (%(slugs)s::text[] is null and is_active) or slug = any(%(slugs)s::text[])
            order by slug
            """,
            {"slugs": slugs},
        ).fetchall()
        return [SourceRecord(**r) for r in rows]

    def status(self) -> list[dict[str, Any]]:
        return self.conn.execute(
            """
            select s.slug, s.name, s.source_type, s.is_active, s.last_fetched_at,
                   s.consecutive_failures, s.last_error, s.last_error_at,
                   (select count(*) from public.articles a where a.source_id = s.id) as articles
            from public.sources s
            order by s.is_active desc, s.slug
            """
        ).fetchall()

    def record_success(self, source_id: UUID, etag: str | None, last_modified: str | None) -> None:
        self.conn.execute(
            """
            update public.sources
            set last_fetched_at = now(), etag = %s, last_modified = %s,
                last_error = null, last_error_at = null, consecutive_failures = 0
            where id = %s
            """,
            (etag, last_modified, source_id),
        )

    def record_failure(self, source_id: UUID, error: str) -> None:
        self.conn.execute(
            """
            update public.sources
            set last_error = %s, last_error_at = now(),
                consecutive_failures = consecutive_failures + 1
            where id = %s
            """,
            (error[:1000], source_id),
        )
