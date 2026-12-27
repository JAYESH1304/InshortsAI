"""SQL for draft generation (story_clusters, editorial_drafts)."""

from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from psycopg.types.json import Jsonb

from inshortsai.db.connection import Connection
from inshortsai.generate.prompts import Category, SourceArticle
from inshortsai.ingest.text import truncate

GENERATABLE = ("clustered", "generation_failed")


@dataclass
class EligibleCluster:
    id: UUID
    title: str
    status: str
    articles: int
    failures: int


class GenerateStore:
    def __init__(self, conn: Connection) -> None:
        self.conn = conn

    def reset_interrupted(self) -> int:
        """Clusters left 'generating' by a crashed run. Only one generate job runs at a
        time (pipeline_jobs), so at the start of a run every such cluster is stale."""
        cur = self.conn.execute(
            """
            update public.story_clusters c
            set status = case when exists (
                  select 1 from public.editorial_drafts d
                  where d.cluster_id = c.id and d.generation_status = 'failed')
                then 'generation_failed' else 'clustered' end
            where c.status = 'generating'
            """
        )
        return cur.rowcount

    def eligible(
        self,
        *,
        max_age: timedelta,
        max_failures: int,
        limit: int,
        cluster_ids: list[UUID] | None = None,
        force: bool = False,
    ) -> list[EligibleCluster]:
        """Clusters that need a draft: not yet successfully generated (no pending or
        approved draft), not given up on, and recent. `force` ignores the age and
        failure limits (for clusters named explicitly). Most sources first."""
        rows = self.conn.execute(
            """
            select c.id, c.title, c.status,
                   (select count(*) from public.cluster_articles ca where ca.cluster_id = c.id)
                     as articles,
                   (select count(*) from public.editorial_drafts d
                    where d.cluster_id = c.id and d.generation_status = 'failed') as failures
            from public.story_clusters c
            where c.status = any(%(statuses)s)
              and not exists (
                select 1 from public.editorial_drafts d
                where d.cluster_id = c.id and d.generation_status = 'completed'
                  and d.reviewer_status in ('pending_review', 'approved'))
              and exists (select 1 from public.cluster_articles ca where ca.cluster_id = c.id)
              and (%(ids)s::uuid[] is null or c.id = any(%(ids)s::uuid[]))
              and (%(force)s
                   or c.last_article_at >= now() - %(max_age)s
                      and (select count(*) from public.editorial_drafts d
                           where d.cluster_id = c.id and d.generation_status = 'failed')
                          < %(max_failures)s)
            order by articles desc, c.last_article_at desc nulls last, c.id
            limit %(limit)s
            """,
            {
                "statuses": list(GENERATABLE),
                "ids": cluster_ids,
                "force": force,
                "max_age": max_age,
                "max_failures": max_failures,
                "limit": limit,
            },
        ).fetchall()
        return [EligibleCluster(**r) for r in rows]

    def claim(self, cluster: EligibleCluster) -> bool:
        """Mark the cluster as being generated. False if its status changed meanwhile."""
        cur = self.conn.execute(
            "update public.story_clusters set status = 'generating' where id = %s and status = %s",
            (cluster.id, cluster.status),
        )
        return cur.rowcount == 1

    def release(self, cluster: EligibleCluster) -> None:
        """Undo a claim without recording an attempt (e.g. the API quota ran out)."""
        self.conn.execute(
            "update public.story_clusters set status = %s where id = %s and status = 'generating'",
            (cluster.status, cluster.id),
        )

    def input_articles(
        self, cluster_id: UUID, max_articles: int, max_chars: int
    ) -> list[SourceArticle]:
        """What the model reads: the primary source first, then articles with real
        text, closest to the story first."""
        rows = self.conn.execute(
            """
            select a.id, s.name as source_name, a.title, a.url, a.published_at,
                   coalesce(nullif(a.extracted_text, ''), a.excerpt, '') as text
            from public.cluster_articles ca
            join public.articles a on a.id = ca.article_id
            join public.sources s on s.id = a.source_id
            where ca.cluster_id = %s
            order by ca.is_primary desc,
                     length(coalesce(nullif(a.extracted_text, ''), a.excerpt, '')) >= 200 desc,
                     ca.similarity desc nulls last, a.published_at, a.id
            limit %s
            """,
            (cluster_id, max_articles),
        ).fetchall()
        return [
            SourceArticle(
                ref=f"S{i}",
                article_id=str(r["id"]),
                source_name=r["source_name"],
                title=r["title"],
                url=r["url"],
                published_at=r["published_at"],
                text=truncate(r["text"], max_chars) or "",
            )
            for i, r in enumerate(rows, start=1)
        ]

    def categories(self) -> list[Category]:
        rows = self.conn.execute(
            "select slug, name, description from public.categories order by sort_order, slug"
        ).fetchall()
        return [Category(**r) for r in rows]

    def save_completed(
        self,
        cluster_id: UUID,
        draft: Any,
        *,
        sources: list[dict[str, str]],
        input_ids: list[str],
        model_name: str,
        prompt_version: str,
        raw_output: dict[str, Any],
    ) -> UUID:
        row = self.conn.execute(
            """
            insert into public.editorial_drafts (
              cluster_id, headline, summary, expanded_summary, suggested_categories,
              suggested_tags, importance_score, sources, input_article_ids, model_name,
              prompt_version, raw_output, generation_status)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s::uuid[], %s, %s, %s, 'completed')
            returning id
            """,
            (
                cluster_id,
                draft.headline,
                draft.summary,
                draft.expanded_summary,
                draft.categories,
                draft.tags,
                draft.importance,
                Jsonb(sources),
                input_ids,
                model_name,
                prompt_version,
                Jsonb(raw_output),
            ),
        ).fetchone()
        assert row is not None
        self.conn.execute(
            """
            update public.story_clusters
            set status = 'pending_review', has_new_sources = false,
                importance_score = %s
            where id = %s
            """,
            (draft.importance, cluster_id),
        )
        return row["id"]

    def save_failed(
        self,
        cluster_id: UUID,
        error: str,
        *,
        input_ids: list[str],
        model_name: str,
        prompt_version: str,
        raw_output: dict[str, Any] | None,
    ) -> UUID:
        row = self.conn.execute(
            """
            insert into public.editorial_drafts (
              cluster_id, input_article_ids, model_name, prompt_version, raw_output,
              generation_status, generation_error)
            values (%s, %s::uuid[], %s, %s, %s, 'failed', %s)
            returning id
            """,
            (
                cluster_id,
                input_ids,
                model_name,
                prompt_version,
                Jsonb(raw_output) if raw_output is not None else None,
                error[:4000],
            ),
        ).fetchone()
        assert row is not None
        self.conn.execute(
            "update public.story_clusters set status = 'generation_failed' where id = %s",
            (cluster_id,),
        )
        return row["id"]
