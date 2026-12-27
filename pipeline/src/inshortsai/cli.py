"""Command-line entry point: `inshortsai <command>`.

Each pipeline job is an independent command, so ingestion, clustering and
generation can be run (and re-run) separately.
"""

import json
from typing import Annotated, NoReturn
from uuid import UUID

import psycopg
import typer

from inshortsai import __version__
from inshortsai.cluster.embeddings import EmbeddingConfigError, LocalEmbedder
from inshortsai.cluster.runner import ClusterOptions, ClusterReport, run_cluster
from inshortsai.cluster.store import ClusterStore
from inshortsai.config import get_settings
from inshortsai.db import DatabaseConfigError, DatabaseConnectionError, connect
from inshortsai.db.connection import check_database
from inshortsai.db.jobs import JobAlreadyRunningError, PipelineJobRepository
from inshortsai.generate.llm import GroqClient, LLMConfigError
from inshortsai.generate.runner import GenerateOptions, GenerateReport, run_generate
from inshortsai.ingest.http import HttpFetcher
from inshortsai.ingest.runner import AllSourcesFailedError, IngestOptions, IngestReport, run_ingest
from inshortsai.ingest.sources import SourceRepository, SourcesFileError, load_sources_file
from inshortsai.log import configure_logging

app = typer.Typer(
    name="inshortsai",
    help="InshortsAI content pipeline. Each job runs independently.",
    no_args_is_help=True,
    add_completion=False,
)


@app.callback()
def main() -> None:
    settings = get_settings()
    configure_logging(settings.log_level, settings.log_format)


@app.command()
def version() -> None:
    """Print the pipeline version."""
    typer.echo(__version__)


@app.command("config")
def show_config() -> None:
    """Show the loaded configuration (secrets masked)."""
    typer.echo(json.dumps(get_settings().public_summary(), indent=2))


def _fail(message: str) -> NoReturn:
    typer.secho(message, fg=typer.colors.RED, err=True)
    raise typer.Exit(code=1)


@app.command("db-check")
def db_check() -> None:
    """Check database connectivity, pgvector and migrations."""
    try:
        with connect() as conn:
            info = check_database(conn)
    except (DatabaseConfigError, DatabaseConnectionError) as exc:
        _fail(str(exc))
    typer.echo(json.dumps(info, indent=2, default=str))
    if not info["schema_migrated"]:
        _fail(
            "Connected, but migrations have not run. "
            "Repo root: `npx supabase migration up` (local) or `npm run db:push` (hosted)."
        )
    if not info["pgvector_version"]:
        _fail("Connected, but the pgvector extension is missing.")
    typer.secho("Database OK", fg=typer.colors.GREEN)


@app.command()
def jobs(
    limit: int = typer.Option(20, min=1, max=200, help="How many recent runs to show."),
) -> None:
    """List recent pipeline job runs."""
    try:
        with connect() as conn:
            rows = PipelineJobRepository(conn).recent(limit=limit)
    except (DatabaseConfigError, DatabaseConnectionError) as exc:
        _fail(str(exc))
    if not rows:
        typer.echo("No pipeline jobs recorded yet.")
        return
    for r in rows:
        started = r["started_at"].strftime("%Y-%m-%d %H:%M:%S") if r["started_at"] else "-"
        line = f"{started}  {r['job_type']:<9} {r['status']:<10} {r['id']}"
        if r["error_message"]:
            line += f"  error: {r['error_message'][:120]}"
        typer.echo(line)


sources_app = typer.Typer(
    help="Manage ingestion sources (pipeline/sources.toml).", no_args_is_help=True
)
app.add_typer(sources_app, name="sources")


@sources_app.command("sync")
def sources_sync(
    file: Annotated[
        str | None, typer.Option("--file", "-f", help="Sources file (default: SOURCES_FILE).")
    ] = None,
) -> None:
    """Apply the sources file to the database (insert or update by slug)."""
    path = file or get_settings().sources_file
    try:
        sources = load_sources_file(path)
        with connect() as conn:
            result = SourceRepository(conn).sync(sources)
    except SourcesFileError as exc:
        _fail(str(exc))
    except psycopg.errors.UniqueViolation as exc:
        _fail(f"Two sources share a feed_url with existing rows: {exc.diag.message_detail}")
    except (DatabaseConfigError, DatabaseConnectionError) as exc:
        _fail(str(exc))
    active = sum(s.active for s in sources)
    typer.secho(
        f"Synced {len(sources)} sources ({active} active): "
        f"{len(result['created'])} created, {len(result['updated'])} updated.",
        fg=typer.colors.GREEN,
    )
    if result["not_in_file"]:
        typer.echo(
            "In the database but not in the file (left unchanged): "
            + ", ".join(result["not_in_file"])
        )


@sources_app.command("list")
def sources_list() -> None:
    """Show every source with its health: last success, failures, last error."""
    try:
        with connect() as conn:
            rows = SourceRepository(conn).status()
    except (DatabaseConfigError, DatabaseConnectionError) as exc:
        _fail(str(exc))
    if not rows:
        typer.echo("No sources yet. Run `inshortsai sources sync`.")
        return
    for r in rows:
        last = r["last_fetched_at"].strftime("%Y-%m-%d %H:%M") if r["last_fetched_at"] else "never"
        state = "active  " if r["is_active"] else "inactive"
        line = f"{state} {r['slug']:<32} {r['articles']:>5} articles  last ok: {last}"
        if r["consecutive_failures"]:
            line += f"  FAILING x{r['consecutive_failures']}: {(r['last_error'] or '')[:100]}"
        typer.secho(line, fg=typer.colors.RED if r["consecutive_failures"] else None)


@app.command()
def ingest(
    source: Annotated[
        list[str] | None,
        typer.Option("--source", "-s", help="Only this source slug (repeatable; may be inactive)."),
    ] = None,
    lookback_hours: Annotated[
        int | None, typer.Option(min=1, max=24 * 30, help="Ignore older entries.")
    ] = None,
    max_items: Annotated[
        int | None, typer.Option(min=1, max=200, help="New articles per source.")
    ] = None,
    extract: Annotated[
        bool, typer.Option(help="Fetch article pages and extract their text.")
    ] = True,
    dry_run: Annotated[
        bool, typer.Option("--dry-run", help="Fetch and show what would be stored; write nothing.")
    ] = False,
) -> None:
    """Fetch articles from configured sources and store new ones. (Job 6)"""
    settings = get_settings()
    options = IngestOptions(
        slugs=source or None,
        lookback_hours=lookback_hours,
        max_items=max_items,
        extract=extract,
        dry_run=dry_run,
    )
    fetcher = HttpFetcher(settings)
    try:
        with connect() as conn:
            report = run_ingest(conn, settings, fetcher, options)
    except (DatabaseConfigError, DatabaseConnectionError, ValueError) as exc:
        _fail(str(exc))
    except JobAlreadyRunningError as exc:
        _fail(str(exc))
    except AllSourcesFailedError as exc:
        _fail(f"{exc} Is the network available?")
    finally:
        fetcher.close()
    _print_ingest_report(report)


def _print_ingest_report(report: IngestReport) -> None:
    for s in report.sources:
        if s.status == "failed":
            typer.secho(f"  FAILED   {s.slug:<32} {s.error}", fg=typer.colors.RED)
        elif s.status == "skipped":
            typer.secho(f"  skipped  {s.slug:<32} {s.error}", fg=typer.colors.YELLOW)
        elif s.status == "not_modified":
            typer.echo(f"  ok       {s.slug:<32} feed unchanged since last run")
        else:
            detail = (
                f"{s.new} new, {s.known} known, {s.too_old} too old"
                + (f", {s.over_limit} over limit" if s.over_limit else "")
                + (f", text for {s.extracted}/{s.new}" if s.new else "")
                + (f", {s.item_errors} errors" if s.item_errors else "")
            )
            typer.echo(f"  ok       {s.slug:<32} {detail}")
        for p in s.preview:
            typer.echo(f"             + {p['title'][:90]}  ({p['text_chars']} chars)")
    t = report.totals()
    prefix = "Dry run: would store" if report.job_id is None else "Stored"
    typer.secho(
        f"{prefix} {t['new']} new articles from {t['sources']} sources "
        f"({t['sources_failed']} failed)." + (f" Job {report.job_id}" if report.job_id else ""),
        fg=typer.colors.YELLOW if t["sources_failed"] else typer.colors.GREEN,
    )


@app.command()
def cluster(
    limit: Annotated[
        int | None, typer.Option(min=1, max=10_000, help="At most this many pending articles.")
    ] = None,
    source: Annotated[
        list[str] | None,
        typer.Option("--source", "-s", help="Only articles from this source slug (repeatable)."),
    ] = None,
    dry_run: Annotated[
        bool,
        typer.Option("--dry-run", help="Show the decisions without saving anything."),
    ] = False,
    verbose: Annotated[
        bool, typer.Option("--verbose", "-v", help="Show every article, not just merges.")
    ] = False,
) -> None:
    """Deduplicate new articles and group them into story clusters. (Job 7)"""
    settings = get_settings()
    embedder = LocalEmbedder(settings)
    try:
        with connect() as conn:
            source_ids = _source_ids(conn, source) if source else None
            report = run_cluster(
                conn,
                settings,
                embedder,
                ClusterOptions(source_ids=source_ids, limit=limit, dry_run=dry_run),
            )
    except (DatabaseConfigError, DatabaseConnectionError, EmbeddingConfigError, ValueError) as exc:
        _fail(str(exc))
    except JobAlreadyRunningError as exc:
        _fail(str(exc))
    _print_cluster_report(report, verbose)


def _source_ids(conn, slugs: list[str]) -> list:
    rows = conn.execute(
        "select id, slug from public.sources where slug = any(%s)", (slugs,)
    ).fetchall()
    missing = set(slugs) - {r["slug"] for r in rows}
    if missing:
        raise ValueError(f"Unknown source slug(s): {', '.join(sorted(missing))}")
    return [r["id"] for r in rows]


def _print_cluster_report(report: ClusterReport, verbose: bool) -> None:
    for o in report.outcomes:
        scores = f"sim {o.semantic:.2f} title {o.title_sim:.2f}" if o.semantic is not None else ""
        if o.action == "merged":
            typer.secho(f"  merged     {o.title[:70]}", fg=typer.colors.GREEN)
            typer.echo(f"             into: {(o.cluster_title or '')[:70]}  ({scores}, {o.reason})")
        elif o.action == "uncertain":
            typer.secho(f"  uncertain  {o.title[:70]}", fg=typer.colors.YELLOW)
            typer.echo(f"             kept apart from: {(o.near_title or '')[:60]}  ({scores})")
        elif o.action == "duplicate":
            typer.secho(f"  duplicate  {o.title[:70]}", fg=typer.colors.YELLOW)
            typer.echo(f"             same as: {(o.cluster_title or '')[:60]}  ({o.reason})")
        elif verbose:
            typer.echo(f"  new        {o.title[:70]}" + (f"  (nearest {scores})" if scores else ""))
    t = report.totals()
    if not t["articles"]:
        typer.echo("No new articles to cluster. Run `inshortsai ingest` first.")
        return
    prefix = "Dry run (nothing saved): " if report.job_id is None else ""
    typer.secho(
        f"{prefix}{t['articles']} articles ({t['embedded']} embedded): {t['merged']} merged into "
        f"existing stories, {t['clusters_created']} new clusters ({t['uncertain']} flagged "
        f"uncertain), {t['duplicate']} exact duplicates skipped."
        + (f" Job {report.job_id}" if report.job_id else ""),
        fg=typer.colors.GREEN,
    )


@app.command()
def clusters(
    limit: Annotated[int, typer.Option(min=1, max=500, help="How many to show.")] = 30,
    multi: Annotated[
        bool, typer.Option("--multi", help="Only clusters with more than one article.")
    ] = False,
) -> None:
    """List recent story clusters with their sources."""
    try:
        with connect() as conn:
            rows = ClusterStore(conn).recent_clusters(limit * 20 if multi else limit)
    except (DatabaseConfigError, DatabaseConnectionError) as exc:
        _fail(str(exc))
    if multi:
        rows = [r for r in rows if r["articles"] > 1][:limit]
    if not rows:
        typer.echo("No clusters yet. Run `inshortsai cluster`.")
        return
    for r in rows:
        flags = (" NEW SOURCES" if r["has_new_sources"] else "") + (
            " possible-duplicate" if r["possible_duplicate"] else ""
        )
        typer.echo(f"{r['articles']:>2} art  {r['status']:<15} {r['title'][:80]}{flags}")
        typer.echo(f"         {', '.join(r['source_slugs'])}")


@app.command()
def generate(
    limit: Annotated[
        int | None,
        typer.Option(min=1, max=1000, help="At most this many clusters (default: setting)."),
    ] = None,
    cluster: Annotated[
        list[str] | None,
        typer.Option(
            "--cluster", "-c", help="Only this cluster id (repeatable); ignores age/failure limits."
        ),
    ] = None,
    dry_run: Annotated[
        bool,
        typer.Option("--dry-run", help="List the clusters that would be sent; no API calls."),
    ] = False,
) -> None:
    """Generate an editorial draft for each eligible story cluster with the LLM. (Job 8)"""
    settings = get_settings()
    try:
        cluster_ids = [UUID(c) for c in cluster] if cluster else None
    except ValueError:
        _fail("--cluster takes a cluster id (UUID); see `inshortsai clusters`.")
    client = None
    try:
        if not dry_run:
            client = GroqClient(settings)
        with connect() as conn:
            report = run_generate(
                conn,
                settings,
                client,
                GenerateOptions(
                    limit=limit,
                    cluster_ids=cluster_ids,
                    force=cluster_ids is not None,
                    dry_run=dry_run,
                ),
            )
    except (DatabaseConfigError, DatabaseConnectionError, LLMConfigError, ValueError) as exc:
        _fail(str(exc))
    except JobAlreadyRunningError as exc:
        _fail(str(exc))
    finally:
        if client is not None:
            client.close()
    _print_generate_report(report)


def _print_generate_report(report: GenerateReport) -> None:
    for r in report.results:
        if r.status == "generated":
            typer.secho(f"  drafted    [{r.importance:>2}] {r.headline}", fg=typer.colors.GREEN)
            typer.echo(
                f"             from {r.articles_sent} article(s), {r.attempts} attempt(s), "
                f"{r.tokens} tokens  (cluster: {r.title[:60]})"
            )
        elif r.status == "would_generate":
            typer.echo(
                f"  would send {r.articles_sent} article(s), ~{r.tokens} tokens: {r.title[:80]}"
            )
        else:
            typer.secho(f"  FAILED     {r.title[:80]}", fg=typer.colors.RED)
            typer.echo(f"             {(r.error or '')[:300]}")
    t = report.totals()
    if report.job_id is None:
        typer.echo(f"Dry run: {t['clusters']} eligible clusters. Nothing was sent or saved.")
        return
    if not t["clusters"] and not report.stopped:
        typer.echo(
            "No clusters need a draft. Run `inshortsai ingest` and `inshortsai cluster` first."
        )
        return
    if report.stopped:
        typer.secho(
            f"Stopped early: {report.stopped}\nThe remaining clusters will be picked up next run.",
            fg=typer.colors.YELLOW,
        )
    typer.secho(
        f"{t['generated']} drafts ready for review, {t['failed']} failed, {t['tokens']} tokens. "
        f"Job {report.job_id}. Review at /admin/review.",
        fg=typer.colors.YELLOW if t["failed"] else typer.colors.GREEN,
    )
