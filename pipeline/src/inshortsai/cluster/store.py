"""SQL for deduplication and clustering (public.articles, story_clusters, cluster_articles)."""

from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from psycopg.types.json import Jsonb

from inshortsai.db.connection import Connection

# First-party sources (lab and company blogs, papers) make the best primary source
# for a story: the cluster takes its headline and the draft leads with it.
FIRST_PARTY_TYPES = ("blog", "arxiv")


@dataclass
class PendingArticle:
    id: UUID
    source_id: UUID
    source_type: str
    url: str
    canonical_url: str
    title: str
    excerpt: str | None
    extracted_text: str | None
    content_hash: str | None
    seen_at: datetime  # published_at, or fetched_at when the feed gave no date
    has_embedding: bool
    metadata: dict[str, Any]


@dataclass
class Candidate:
    id: UUID
    title: str
    status: str
    semantic: float
    member_titles: list[str]


class ClusterStore:
    def __init__(self, conn: Connection) -> None:
        self.conn = conn

    def pending(
        self,
        model_name: str,
        source_ids: list[UUID] | None = None,
        limit: int | None = None,
    ) -> list[PendingArticle]:
        """Articles not yet clustered, oldest first, so a story's first report founds
        its cluster. has_embedding is false when missing or made by another model."""
        rows = self.conn.execute(
            """
            select a.id, a.source_id, s.source_type, a.url, a.canonical_url, a.title,
                   a.excerpt, a.extracted_text, a.content_hash,
                   coalesce(a.published_at, a.fetched_at) as seen_at,
                   (a.embedding is not null and a.embedding_model = %(model)s) as has_embedding,
                   a.metadata
            from public.articles a
            join public.sources s on s.id = a.source_id
            where a.status = 'ingested'
              and (%(source_ids)s::uuid[] is null or a.source_id = any(%(source_ids)s::uuid[]))
            order by coalesce(a.published_at, a.fetched_at), a.created_at, a.id
            limit %(limit)s
            """,
            {"model": model_name, "source_ids": source_ids, "limit": limit},
        ).fetchall()
        return [PendingArticle(**r) for r in rows]

    def save_embedding(self, article_id: UUID, vector: str, model_name: str) -> None:
        self.conn.execute(
            """
            update public.articles
            set embedding = %s::extensions.vector, embedding_model = %s
            where id = %s
            """,
            (vector, model_name, article_id),
        )

    def find_exact_duplicate(self, article: PendingArticle, url_keys: list[str]) -> dict | None:
        """An already clustered article with the same address or the same text.

        url_keys: this article's canonical URL plus any other canonical forms it is
        known by (the page's own rel=canonical, the address after redirects).
        """
        return self.conn.execute(
            """
            select a.id, a.title,
                   case when a.content_hash = %(hash)s then 'same_content' else 'same_url' end
                     as reason
            from public.articles a
            where a.id <> %(id)s
              and a.status = 'clustered'
              and (a.canonical_url = any(%(keys)s)
                   or a.url = any(%(keys)s)
                   or a.metadata ->> 'page_canonical_url' = any(%(keys)s)
                   or (%(hash)s::text is not null and a.content_hash = %(hash)s))
            order by (a.content_hash = %(hash)s) desc, a.created_at
            limit 1
            """,
            {"id": article.id, "keys": url_keys, "hash": article.content_hash},
        ).fetchone()

    def candidates(
        self,
        article_id: UUID,
        since: datetime,
        k: int,
        restrict_to_sources: list[UUID] | None = None,
    ) -> list[Candidate]:
        """The k clusters whose average embedding is closest to the article's, among
        clusters with an article since `since`. Cosine similarity, 1 = identical."""
        # Keep scanning the vector index until k rows pass the time filter (pgvector 0.8+).
        self.conn.execute("set local hnsw.iterative_scan = strict_order")
        rows = self.conn.execute(
            """
            with me as (select embedding from public.articles where id = %(article_id)s)
            select c.id, c.title, c.status,
                   1 - (c.centroid operator(extensions.<=>) me.embedding) as semantic,
                   array(select a.title from public.cluster_articles ca
                         join public.articles a on a.id = ca.article_id
                         where ca.cluster_id = c.id) as member_titles
            from public.story_clusters c, me
            where c.centroid is not null
              and c.last_article_at >= %(since)s
              and (%(sources)s::uuid[] is null or exists (
                     select 1 from public.cluster_articles ca
                     join public.articles a on a.id = ca.article_id
                     where ca.cluster_id = c.id and a.source_id = any(%(sources)s::uuid[])))
            order by c.centroid operator(extensions.<=>) me.embedding
            limit %(k)s
            """,
            {"article_id": article_id, "since": since, "k": k, "sources": restrict_to_sources},
        ).fetchall()
        return [Candidate(**r) for r in rows]

    def create_cluster(self, article: PendingArticle) -> UUID:
        row = self.conn.execute(
            """
            insert into public.story_clusters (title, status, centroid, last_article_at)
            select %(title)s, 'clustered', a.embedding, %(seen_at)s
            from public.articles a where a.id = %(id)s
            returning id
            """,
            {"title": article.title, "seen_at": article.seen_at, "id": article.id},
        ).fetchone()
        assert row is not None
        self.conn.execute(
            """
            insert into public.cluster_articles (cluster_id, article_id, similarity, is_primary)
            values (%s, %s, 1, true)
            """,
            (row["id"], article.id),
        )
        return row["id"]

    def add_to_cluster(self, cluster_id: UUID, article: PendingArticle, similarity: float) -> bool:
        """Add the article and refresh the cluster. Returns True if the article became
        the cluster's primary source."""
        self.conn.execute(
            """
            insert into public.cluster_articles (cluster_id, article_id, similarity, is_primary)
            values (%s, %s, %s, false)
            """,
            (cluster_id, article.id, similarity),
        )
        became_primary = False
        if article.source_type in FIRST_PARTY_TYPES:
            # A first-party report replaces a news outlet's as primary.
            current = self.conn.execute(
                """
                select s.source_type from public.cluster_articles ca
                join public.articles a on a.id = ca.article_id
                join public.sources s on s.id = a.source_id
                where ca.cluster_id = %s and ca.is_primary
                """,
                (cluster_id,),
            ).fetchone()
            if current is None or current["source_type"] not in FIRST_PARTY_TYPES:
                self.conn.execute(
                    "update public.cluster_articles set is_primary = (article_id = %s) "
                    "where cluster_id = %s",
                    (article.id, cluster_id),
                )
                became_primary = True
        self.conn.execute(
            """
            update public.story_clusters c
            set centroid = (select avg(a.embedding) from public.cluster_articles ca
                            join public.articles a on a.id = ca.article_id
                            where ca.cluster_id = c.id and a.embedding is not null),
                last_article_at = greatest(c.last_article_at, %(seen_at)s),
                -- An editorial draft already exists: tell the reviewer there's more.
                has_new_sources = c.has_new_sources or c.status <> 'clustered',
                -- The headline follows the primary source until a draft is written.
                title = case when %(primary)s and c.status = 'clustered'
                             then %(title)s else c.title end
            where c.id = %(cluster_id)s
            """,
            {
                "seen_at": article.seen_at,
                "primary": became_primary,
                "title": article.title,
                "cluster_id": cluster_id,
            },
        )
        return became_primary

    def mark_article(self, article_id: UUID, status: str, info: dict[str, Any]) -> None:
        key = "clustering" if status == "clustered" else "deduplication"
        self.conn.execute(
            """
            update public.articles
            set status = %s, metadata = metadata || jsonb_build_object(%s::text, %s::jsonb)
            where id = %s
            """,
            (status, key, Jsonb(info), article_id),
        )

    def recent_clusters(self, limit: int) -> list[dict[str, Any]]:
        return self.conn.execute(
            """
            select c.id, c.title, c.status, c.has_new_sources, c.last_article_at,
                   count(ca.article_id) as articles,
                   count(distinct a.source_id) as sources,
                   array_agg(s.slug order by ca.is_primary desc, a.published_at) as source_slugs,
                   bool_or(a.metadata #> '{clustering,possible_duplicate_of}' is not null)
                     as possible_duplicate
            from public.story_clusters c
            join public.cluster_articles ca on ca.cluster_id = c.id
            join public.articles a on a.id = ca.article_id
            join public.sources s on s.id = a.source_id
            where c.centroid is not null
            group by c.id
            order by c.last_article_at desc nulls last
            limit %s
            """,
            (limit,),
        ).fetchall()
