"""Deduplication and clustering: ingested articles → story clusters.

1. Embed every pending article (status 'ingested') that has no embedding from the
   configured model, and store it.
2. Oldest first, for each article, in its own transaction:
   a. Exact duplicate? The same URL in any canonical form (cleaned address, the
      page's rel=canonical, the address after redirects) or identical text as an
      article already clustered → status 'skipped', nothing else changes.
   b. Otherwise compare it with the nearest story clusters active within the
      window (pgvector search on each cluster's average embedding) and decide
      (similarity.decide):
        merge     → join that cluster; the cluster's average embedding is updated
        uncertain → new cluster, recorded as a possible duplicate of the nearest one
        new       → new cluster
   c. Status 'clustered', with the decision and scores in metadata.clustering.

Re-running only touches articles still 'ingested', so it is safe to repeat. A dry
run does all of this inside a transaction that is rolled back.
"""

from collections import Counter
from dataclasses import asdict, dataclass, field
from datetime import timedelta
from typing import Any
from uuid import UUID

from inshortsai.cluster.embeddings import Embedder, article_embedding_text, to_pgvector
from inshortsai.cluster.similarity import Thresholds, decide, title_similarity
from inshortsai.cluster.store import Candidate, ClusterStore, PendingArticle
from inshortsai.config import Settings
from inshortsai.db.connection import Connection
from inshortsai.db.jobs import track_job
from inshortsai.ingest.urls import canonicalize_url, is_http_url
from inshortsai.log import get_logger

log = get_logger(__name__)


@dataclass
class ClusterOptions:
    source_ids: list[UUID] | None = None  # None = articles from every source
    limit: int | None = None  # at most this many pending articles
    dry_run: bool = False
    # Compare only with clusters that contain these sources' articles (tests).
    restrict_candidates_to_sources: bool = False


@dataclass
class ArticleOutcome:
    article_id: str
    title: str
    action: str  # merged | new | uncertain | duplicate
    cluster_id: str | None
    cluster_title: str | None = None
    semantic: float | None = None
    title_sim: float | None = None
    reason: str | None = None
    # For uncertain: the cluster it might belong to.
    near_title: str | None = None


@dataclass
class ClusterReport:
    job_id: UUID | None
    embedded: int = 0
    outcomes: list[ArticleOutcome] = field(default_factory=list)

    def totals(self) -> dict[str, int]:
        counts = Counter(o.action for o in self.outcomes)
        return {
            "articles": len(self.outcomes),
            "embedded": self.embedded,
            **{k: counts.get(k, 0) for k in ("merged", "new", "uncertain", "duplicate")},
            "clusters_created": counts.get("new", 0) + counts.get("uncertain", 0),
        }


def thresholds_from(settings: Settings) -> Thresholds:
    return Thresholds(
        merge=settings.cluster_merge_threshold,
        title_assist=settings.cluster_title_assist_threshold,
        title_min=settings.cluster_title_min,
        uncertain=settings.cluster_uncertain_threshold,
    )


def run_cluster(
    conn: Connection,
    settings: Settings,
    embedder: Embedder,
    options: ClusterOptions | None = None,
    job_metadata: dict[str, Any] | None = None,
) -> ClusterReport:
    options = options or ClusterOptions()
    runner = _Runner(conn, settings, embedder, options)
    if options.dry_run:
        with conn.transaction(force_rollback=True):
            return runner.run(job_id=None)
    started = {
        "model": embedder.model_name,
        "thresholds": asdict(runner.thresholds),
        "window_hours": settings.cluster_window_hours,
        "limit": options.limit,
    }
    with track_job(conn, "cluster", {**started, **(job_metadata or {})}) as run:
        report = runner.run(job_id=run.id, on_progress=lambda r: _set_meta(run, r))
        _set_meta(run, report)
    return report


def _set_meta(run: Any, report: ClusterReport) -> None:
    run.metadata = report.totals()


class _Runner:
    def __init__(
        self, conn: Connection, settings: Settings, embedder: Embedder, options: ClusterOptions
    ) -> None:
        self.conn = conn
        self.store = ClusterStore(conn)
        self.settings = settings
        self.embedder = embedder
        self.options = options
        self.thresholds = thresholds_from(settings)
        self.window = timedelta(hours=settings.cluster_window_hours)

    def run(self, job_id: UUID | None, on_progress=None) -> ClusterReport:
        report = ClusterReport(job_id=job_id)
        pending = self.store.pending(
            self.embedder.model_name, self.options.source_ids, self.options.limit
        )
        report.embedded = self._embed_missing(pending)
        for article in pending:
            with self.conn.transaction():
                outcome = self._process(article)
            report.outcomes.append(outcome)
            log.debug("article_clustered", **{k: v for k, v in asdict(outcome).items() if v})
            if on_progress:
                on_progress(report)
        return report

    def _embed_missing(self, pending: list[PendingArticle]) -> int:
        todo = [a for a in pending if not a.has_embedding]
        if not todo:
            return 0
        if self.embedder.dim != self.settings.embedding_dim:
            raise ValueError(
                f"Embedder produces {self.embedder.dim} dimensions; EMBEDDING_DIM is "
                f"{self.settings.embedding_dim}."
            )
        size = self.settings.embedding_batch_size
        for start in range(0, len(todo), size):
            batch = todo[start : start + size]
            texts = [article_embedding_text(a.title, a.excerpt, a.extracted_text) for a in batch]
            vectors = self.embedder.embed(texts)
            with self.conn.transaction():
                for article, vector in zip(batch, vectors, strict=True):
                    if len(vector) != self.settings.embedding_dim:
                        raise ValueError(
                            f"Embedding has {len(vector)} dimensions, expected "
                            f"{self.settings.embedding_dim}."
                        )
                    self.store.save_embedding(
                        article.id, to_pgvector(vector), self.embedder.model_name
                    )
            log.info("articles_embedded", count=start + len(batch), of=len(todo))
        return len(todo)

    def _process(self, article: PendingArticle) -> ArticleOutcome:
        base = {"article_id": str(article.id), "title": article.title}

        duplicate = self.store.find_exact_duplicate(article, url_keys(article))
        if duplicate:
            self.store.mark_article(
                article.id,
                "skipped",
                {"duplicate_of": str(duplicate["id"]), "reason": duplicate["reason"]},
            )
            return ArticleOutcome(
                **base,
                action="duplicate",
                cluster_id=None,
                cluster_title=duplicate["title"],
                reason=duplicate["reason"],
            )

        candidates = self.store.candidates(
            article.id,
            since=article.seen_at - self.window,
            k=self.settings.cluster_candidates,
            restrict_to_sources=self.options.source_ids
            if self.options.restrict_candidates_to_sources
            else None,
        )
        best, decision, reason, title_sim = self._choose(article, candidates)
        info: dict[str, Any] = {"decision": decision, "reason": reason}
        if best is not None:
            info.update(semantic=round(best.semantic, 4), title_similarity=round(title_sim, 4))

        if decision == "merge":
            assert best is not None
            self.store.add_to_cluster(best.id, article, best.semantic)
            cluster_id, cluster_title, action = best.id, best.title, "merged"
        else:
            if decision == "uncertain":
                assert best is not None
                info["possible_duplicate_of"] = str(best.id)
            cluster_id = self.store.create_cluster(article)
            cluster_title = article.title
            action = "uncertain" if decision == "uncertain" else "new"
        info["cluster_id"] = str(cluster_id)
        self.store.mark_article(article.id, "clustered", info)
        return ArticleOutcome(
            **base,
            action=action,
            cluster_id=str(cluster_id),
            cluster_title=cluster_title,
            semantic=info.get("semantic"),
            title_sim=info.get("title_similarity"),
            reason=reason,
            near_title=best.title if action == "uncertain" and best else None,
        )

    def _choose(
        self, article: PendingArticle, candidates: list[Candidate]
    ) -> tuple[Candidate | None, str, str, float]:
        """The best cluster for the article: the most similar one it can merge with,
        else the most similar uncertain one, else the nearest (decision "new")."""
        rank = {"merge": 0, "uncertain": 1, "new": 2}
        best: tuple[Candidate | None, str, str, float] = (None, "new", "no cluster in window", 0.0)
        for c in candidates:  # ordered by similarity, highest first
            t_sim = max((title_similarity(article.title, t) for t in c.member_titles), default=0.0)
            decision, reason = decide(c.semantic, t_sim, self.thresholds)
            # The nearest cluster is recorded even for "new", to help tune thresholds.
            if best[0] is None or rank[decision] < rank[best[1]]:
                best = (c, decision, reason, t_sim)
        return best


def url_keys(article: PendingArticle) -> list[str]:
    """Every canonical address this article is known by."""
    keys = {article.canonical_url, canonicalize_url(article.url)}
    for key in ("page_canonical_url", "final_url"):
        value = article.metadata.get(key)
        if isinstance(value, str) and is_http_url(value):
            keys.add(canonicalize_url(value))
            keys.add(value)
    return sorted(keys)
