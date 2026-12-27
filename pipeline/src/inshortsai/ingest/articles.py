"""public.articles writes for ingestion. canonical_url is the idempotency key."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from psycopg.types.json import Jsonb

from inshortsai.db.connection import Connection


@dataclass
class NewArticle:
    source_id: UUID
    url: str
    canonical_url: str
    title: str
    author: str | None
    published_at: datetime | None
    excerpt: str | None
    extracted_text: str | None
    image_url: str | None
    language: str | None
    content_hash: str
    metadata: dict[str, Any] = field(default_factory=dict)


class ArticleRepository:
    def __init__(self, conn: Connection) -> None:
        self.conn = conn

    def known_urls(self, urls: list[str]) -> set[str]:
        """Which of these URLs (original or canonical form) are already stored."""
        if not urls:
            return set()
        rows = self.conn.execute(
            """
            select url, canonical_url from public.articles
            where url = any(%(urls)s) or canonical_url = any(%(urls)s)
            """,
            {"urls": urls},
        ).fetchall()
        return {r["url"] for r in rows} | {r["canonical_url"] for r in rows}

    def insert(self, article: NewArticle) -> UUID | None:
        """Insert unless the canonical URL exists. Returns the new id, or None if skipped."""
        row = self.conn.execute(
            """
            insert into public.articles (
              source_id, url, canonical_url, title, author, published_at, excerpt,
              extracted_text, image_url, language, content_hash, status, metadata
            ) values (
              %(source_id)s, %(url)s, %(canonical_url)s, %(title)s, %(author)s, %(published_at)s,
              %(excerpt)s, %(extracted_text)s, %(image_url)s, %(language)s, %(content_hash)s,
              'ingested', %(metadata)s
            )
            on conflict (canonical_url) do nothing
            returning id
            """,
            {**article.__dict__, "metadata": Jsonb(article.metadata)},
        ).fetchone()
        return row["id"] if row else None
