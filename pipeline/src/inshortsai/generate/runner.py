"""Draft generation: eligible story clusters → one editorial draft each.

For each eligible cluster (most sources first, up to the run limit):
  1. claim it (status 'generating', committed at once)
  2. send its best articles (primary source first) to the LLM with the versioned
     prompt, asking for JSON in a fixed schema
  3. validate the output; if invalid, tell the model what was wrong and ask again
     (GENERATE_OUTPUT_ATTEMPTS)
  4. success → an editorial_drafts row (completed, pending_review) with the model,
     prompt version, the articles sent and the ones cited; cluster 'pending_review'
     failure → a failed draft row with the error; cluster 'generation_failed'
     (picked again on later runs until GENERATE_MAX_FAILURES)

If the API quota runs out, the current cluster is released untouched and the run
stops; the remaining clusters are picked up next time. Nothing reaches readers:
drafts wait for a reviewer (Job 5 dashboard).
"""

from collections import Counter
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any
from uuid import UUID

from inshortsai.config import Settings
from inshortsai.db.connection import Connection
from inshortsai.db.jobs import track_job
from inshortsai.generate.llm import LLMClient, LLMConfigError, LLMError, RateLimitExhausted
from inshortsai.generate.output import DraftValidationError, ValidDraft, parse_json, validate_draft
from inshortsai.generate.prompts import (
    PromptVersion,
    SourceArticle,
    get_prompt,
    output_schema,
    system_message,
    user_message,
)
from inshortsai.generate.store import EligibleCluster, GenerateStore
from inshortsai.log import get_logger

log = get_logger(__name__)

MIN_SOURCE_CHARS = 200  # less text than this in total and the model would have to invent


@dataclass
class GenerateOptions:
    limit: int | None = None  # None = GENERATE_MAX_CLUSTERS_PER_RUN
    cluster_ids: list[UUID] | None = None  # these clusters only
    force: bool = False  # ignore the age and failure limits (for named clusters)
    dry_run: bool = False  # list what would be sent; no API calls, no writes


@dataclass
class ClusterResult:
    cluster_id: str
    title: str
    status: str  # generated | failed | not_started | would_generate
    draft_id: str | None = None
    headline: str | None = None
    importance: int | None = None
    error: str | None = None
    attempts: int = 0
    articles_sent: int = 0
    tokens: int = 0


@dataclass
class GenerateReport:
    job_id: UUID | None
    results: list[ClusterResult] = field(default_factory=list)
    stopped: str | None = None  # why the run ended early (rate limit)
    interrupted_reset: int = 0

    def totals(self) -> dict[str, Any]:
        counts = Counter(r.status for r in self.results)
        return {
            "clusters": len(self.results),
            "generated": counts.get("generated", 0),
            "failed": counts.get("failed", 0),
            "tokens": sum(r.tokens for r in self.results),
            "stopped": self.stopped,
        }


def run_generate(
    conn: Connection,
    settings: Settings,
    client: LLMClient | None,
    options: GenerateOptions | None = None,
    job_metadata: dict[str, Any] | None = None,
) -> GenerateReport:
    options = options or GenerateOptions()
    prompt = get_prompt(settings.llm_prompt_version)
    store = GenerateStore(conn)
    if options.dry_run:
        return _dry_run(store, settings, options)
    if client is None:
        raise LLMConfigError("An LLM client is required unless this is a dry run.")
    started = {"model": client.model_name, "prompt_version": prompt.version}
    with track_job(conn, "generate", {**started, **(job_metadata or {})}) as run:
        report = GenerateReport(job_id=run.id, interrupted_reset=store.reset_interrupted())
        if report.interrupted_reset:
            log.warning("interrupted_clusters_reset", count=report.interrupted_reset)
        generator = _Generator(store, settings, client, prompt)
        for cluster in _eligible(store, settings, options):
            if not store.claim(cluster):
                continue
            try:
                result = generator.generate(cluster)
            except RateLimitExhausted as exc:
                store.release(cluster)
                report.stopped = str(exc)
                log.warning("generation_stopped_rate_limit", error=str(exc))
                break
            except BaseException:
                store.release(cluster)
                raise
            report.results.append(result)
            run.metadata = report.totals()
        run.metadata = report.totals()
    return report


def _eligible(store: GenerateStore, settings: Settings, options: GenerateOptions):
    return store.eligible(
        max_age=timedelta(hours=settings.generate_max_age_hours),
        max_failures=settings.generate_max_failures,
        limit=options.limit or settings.generate_max_clusters_per_run,
        cluster_ids=options.cluster_ids,
        force=options.force,
    )


def _dry_run(store: GenerateStore, settings: Settings, options: GenerateOptions) -> GenerateReport:
    report = GenerateReport(job_id=None)
    for cluster in _eligible(store, settings, options):
        articles = store.input_articles(
            cluster.id, settings.generate_max_articles, settings.generate_max_chars_per_article
        )
        chars = sum(len(a.text) for a in articles)
        report.results.append(
            ClusterResult(
                cluster_id=str(cluster.id),
                title=cluster.title,
                status="would_generate" if chars >= MIN_SOURCE_CHARS else "failed",
                error=None if chars >= MIN_SOURCE_CHARS else "not enough source text",
                articles_sent=len(articles),
                tokens=chars // 4 + 900,  # rough estimate incl. prompt and output
            )
        )
    return report


class _Generator:
    def __init__(
        self, store: GenerateStore, settings: Settings, client: LLMClient, prompt: PromptVersion
    ) -> None:
        self.store = store
        self.settings = settings
        self.client = client
        self.prompt = prompt
        self.categories = store.categories()
        self.category_slugs = [c.slug for c in self.categories]

    def generate(self, cluster: EligibleCluster) -> ClusterResult:
        s = self.settings
        result = ClusterResult(cluster_id=str(cluster.id), title=cluster.title, status="failed")
        articles = self.store.input_articles(
            cluster.id, s.generate_max_articles, s.generate_max_chars_per_article
        )
        input_ids = [a.article_id for a in articles]
        result.articles_sent = len(articles)
        bound = log.bind(cluster_id=str(cluster.id))

        if sum(len(a.text) for a in articles) < MIN_SOURCE_CHARS:
            return self._fail(result, cluster, "not enough source text", input_ids, None)

        refs = [a.ref for a in articles]
        schema = output_schema(refs, self.category_slugs)
        messages = [
            {"role": "system", "content": system_message(self.prompt)},
            {"role": "user", "content": user_message(articles, self.categories)},
        ]
        attempts_log: list[dict[str, Any]] = []
        problems: list[str] = []
        for attempt in range(1, s.generate_output_attempts + 1):
            result.attempts = attempt
            try:
                response = self.client.complete(messages, schema, "editorial_draft")
            except (RateLimitExhausted, LLMConfigError):
                raise
            except LLMError as exc:
                # e.g. Groq 400 json_validate_failed: the model broke the schema.
                problems = [str(exc)]
                attempts_log.append({"error": str(exc)[:1000]})
                bound.warning("generation_attempt_failed", attempt=attempt, error=str(exc)[:200])
                continue
            result.tokens += int(response.usage.get("total_tokens") or 0)
            entry: dict[str, Any] = {
                "finish_reason": response.finish_reason,
                "usage": response.usage,
                "model": response.model,
            }
            try:
                if response.finish_reason == "length":
                    raise DraftValidationError(["the reply was cut off; keep it shorter"])
                data = parse_json(response.content)
                entry["output"] = data
                draft = validate_draft(data, self.prompt, refs, self.category_slugs)
            except DraftValidationError as exc:
                entry.setdefault("output", response.content[:20_000])
                entry["problems"] = exc.problems
                attempts_log.append(entry)
                problems = exc.problems
                bound.warning("draft_invalid", attempt=attempt, problems=exc.problems)
                messages = messages[:2] + [
                    {"role": "assistant", "content": response.content[:20_000]},
                    {
                        "role": "user",
                        "content": "Your reply had these problems:\n- "
                        + "\n- ".join(exc.problems)
                        + "\nReply again with the complete corrected JSON object.",
                    },
                ]
                continue
            attempts_log.append(entry)
            return self._succeed(result, cluster, draft, articles, input_ids, attempts_log)

        error = "invalid output after {} attempt(s): {}".format(
            result.attempts, "; ".join(problems) or "unknown"
        )
        return self._fail(result, cluster, error, input_ids, {"attempts": attempts_log})

    def _succeed(
        self,
        result: ClusterResult,
        cluster: EligibleCluster,
        draft: ValidDraft,
        articles: list[SourceArticle],
        input_ids: list[str],
        attempts_log: list[dict[str, Any]],
    ) -> ClusterResult:
        by_ref = {a.ref: a for a in articles}
        cited = [
            {"ref": r, "article_id": by_ref[r].article_id, "url": by_ref[r].url}
            for r in draft.source_refs
        ]
        with self.store.conn.transaction():
            draft_id = self.store.save_completed(
                cluster.id,
                draft,
                sources=cited,
                input_ids=input_ids,
                model_name=self.client.model_name,
                prompt_version=self.prompt.version,
                raw_output={"attempts": attempts_log},
            )
        result.status = "generated"
        result.draft_id = str(draft_id)
        result.headline = draft.headline
        result.importance = draft.importance
        log.info(
            "draft_generated",
            cluster_id=str(cluster.id),
            draft_id=str(draft_id),
            attempts=result.attempts,
            tokens=result.tokens,
        )
        return result

    def _fail(
        self,
        result: ClusterResult,
        cluster: EligibleCluster,
        error: str,
        input_ids: list[str],
        raw_output: dict[str, Any] | None,
    ) -> ClusterResult:
        with self.store.conn.transaction():
            draft_id = self.store.save_failed(
                cluster.id,
                error,
                input_ids=input_ids,
                model_name=self.client.model_name,
                prompt_version=self.prompt.version,
                raw_output=raw_output,
            )
        result.status = "failed"
        result.error = error
        result.draft_id = str(draft_id)
        log.warning("draft_failed", cluster_id=str(cluster.id), error=error[:300])
        return result
