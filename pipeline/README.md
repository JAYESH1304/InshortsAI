# pipeline: InshortsAI aggregation engine

The Python pipeline that ingests, clusters and generates content. It talks
only to the Supabase Postgres database and never to the Next.js app. See the
[root README](../README.md) for the full setup.

```bash
cp .env.example .env      # then fill in values
uv sync                   # creates .venv and installs dependencies
uv run inshortsai --help    # list jobs
uv run inshortsai config    # show loaded config (secrets masked)
uv run inshortsai db-check  # which database, connectivity, pgvector, migrations
uv run inshortsai jobs      # recent job runs
uv run pytest             # unit tests (integration tests need TEST_DATABASE_URL)
uv run ruff check .       # lint
```

| Command | Job | Status |
|---|---|---|
| `inshortsai sources sync` / `sources list` | Apply `sources.toml`; show source health | ✅ Job 6 |
| `inshortsai ingest` | Fetch articles from sources | ✅ Job 6 |
| `inshortsai cluster` / `clusters` | Deduplicate and cluster articles; list clusters | ✅ Job 7 |
| `inshortsai generate` | Generate editorial drafts with Groq | ✅ Job 8 |

## Ingestion (Job 6)

```bash
uv run inshortsai sources sync                 # after editing sources.toml
uv run inshortsai ingest                       # all active sources
uv run inshortsai ingest -s techcrunch-ai      # one source (repeatable; may be inactive)
uv run inshortsai ingest --dry-run             # fetch and show what would be stored; write nothing
uv run inshortsai ingest --no-extract          # feed data only, skip article pages (fast)
uv run inshortsai sources list                 # last success, failures, last error per source
uv run inshortsai jobs                         # run history (counters are in pipeline_jobs.metadata)
```

**Sources** live in [`sources.toml`](sources.toml), which is reviewed in git. `sources sync` upserts
them into `public.sources` by slug. To stop fetching a source, set `active = false`; don't delete it,
because its articles keep their provenance. The starting set is 7 AI lab and company blogs and 4
news sites' AI sections. arXiv and the AWS ML blog are configured but inactive.

**What a run does, per source:**
1. Fetches the feed with a conditional request. An unchanged feed costs one `304`.
2. Drops entries older than `INGEST_LOOKBACK_HOURS` and entries already stored. The stored check
   covers both the original and canonical URL, and happens *before* any page is fetched, so re-runs
   are cheap and never duplicate.
3. For up to `INGEST_MAX_ITEMS_PER_SOURCE` new entries, newest first: checks robots.txt, fetches the
   page, extracts the main text and metadata (trafilatura), normalizes it, then hashes and inserts it
   (`on conflict (canonical_url) do nothing`).
4. Records success, or the error, on the source row.

**When a page can't be read** (paywall, robots.txt, or bot blocking such as Ars Technica's HTTP 405),
the article is still stored from the feed. If the feed carries the full post, that text is used.
`metadata.extraction` records what happened.

**Errors:** one failing source never stops the others. A run is marked failed only if every
source fails. Temporary failures (timeouts, 429, 5xx) are retried with backoff.

**Safety:** requests identify themselves (`HTTP_USER_AGENT`), wait `INGEST_HOST_DELAY_SECONDS`
between hits to the same site, are size- and time-limited, and refuse private or internal
addresses, including on redirects.

**Canonical URL** (the dedup key): https, lowercase host without `www.`, no fragment, no tracking
parameters (`utm_*`, `fbclid`, …), sorted query, no trailing slash. A same-site redirect's final URL
wins; redirects to other sites or to the homepage are ignored.

| Code | Purpose |
|---|---|
| `ingest/sources.py` | `sources.toml` validation and sync, source state |
| `ingest/connectors/` | Connector interface (`base.py`), RSS/Atom connector, registry by `source_type` |
| `ingest/http.py` | Polite, defensive HTTP fetcher |
| `ingest/extract.py` | Main-text extraction |
| `ingest/urls.py`, `ingest/text.py` | Canonicalization, normalization, content hash |
| `ingest/articles.py`, `ingest/runner.py` | Storage and orchestration |

To add a new kind of source, implement `Connector.fetch` and register it in
`ingest/connectors/__init__.py`. Deduplication, extraction, storage and error tracking come for free.

## Deduplication and clustering (Job 7)

```bash
uv run inshortsai cluster --dry-run -v   # show every decision; save nothing
uv run inshortsai cluster                # embed and cluster all new articles
uv run inshortsai cluster --limit 20     # oldest 20 pending articles only
uv run inshortsai clusters --multi       # stories with more than one source
```

The first run downloads the embedding model (`BAAI/bge-small-en-v1.5`, ~130 MB) into
`~/.cache/huggingface`. After that it runs offline on the CPU: about 5 s to load, then roughly
15 articles a second. Hugging Face prints a warning about unauthenticated requests. It is harmless;
set `HF_TOKEN` to silence it.

**What a run does.** It processes articles with `status = 'ingested'`, oldest first, each in its
own transaction:

1. **Embed.** The input is the headline plus the first 2,000 characters of text (or the feed
   excerpt). The vector is stored in `articles.embedding`, with `embedding_model`.
2. **Exact duplicates.** An article is skipped (`status = 'skipped'`, `metadata.deduplication`)
   when it matches an article already clustered in either of these ways:
   - **Same URL**, in any canonical form: the cleaned address, the page's `rel=canonical`, or the
     address after redirects.
   - **Same text**, by content hash: identical text, ignoring case and whitespace.
3. **Candidates.** The run finds the `CLUSTER_CANDIDATES` nearest story clusters by cosine
   similarity to each cluster's *average* embedding (a pgvector index search). Only clusters with an
   article within `CLUSTER_WINDOW_HOURS` of this one count.
4. **Decide.** Title similarity is the headline word overlap with the cluster's closest member.

   | Similarity | Headline overlap | Result |
   |---|---|---|
   | ≥ `CLUSTER_MERGE_THRESHOLD` (0.88) | any | **merge** into the cluster |
   | ≥ `CLUSTER_TITLE_ASSIST_THRESHOLD` (0.84) | ≥ `CLUSTER_TITLE_MIN` (0.45) | **merge** |
   | ≥ `CLUSTER_UNCERTAIN_THRESHOLD` (0.80) | any | **uncertain**: new cluster, recorded as a possible duplicate (`metadata.clustering.possible_duplicate_of`). Never merged automatically. |
   | lower | | **new** cluster |

5. **Merge effects.**
   - The cluster's average embedding and `last_article_at` are updated.
   - A first-party source (`blog` or `arxiv` type) becomes the primary source over a news outlet,
     and the cluster takes its headline. The headline changes only until a draft exists.
   - Joining a cluster that already has a draft, or is published or rejected, sets
     `has_new_sources = true`. Nothing is regenerated automatically.
6. **Record.** The article gets `status = 'clustered'`, and `metadata.clustering` holds the
   decision, scores and cluster id.

**Re-runs** only see articles that are still `ingested`, and stored embeddings are reused, so
repeating a run is safe and cheap.

**Thresholds.** They were calibrated on 49 real articles from December 2026. With this model,
unrelated AI news still scores about 0.6, because every article is about AI.
- **Same story from different outlets** scored 0.90–0.94. Examples: OpenAI's GPT-Live post and
  TechCrunch's report; The Verge's and Ars Technica's pieces on the same Anthropic biology story.
- **Different stories about the same person or company** scored 0.80–0.86. Examples: two
  separate interviews with the same investor.

Hence merge at 0.88, with 0.80–0.88 flagged as uncertain for the reviewer. If real duplicates show up
as separate drafts, lower `CLUSTER_MERGE_THRESHOLD` a little. If unrelated stories merge, raise it.
`cluster --dry-run -v` shows the scores behind every decision, so you can try a change safely.

| Code | Purpose |
|---|---|
| `cluster/embeddings.py` | Local Hugging Face embedder, embedding text, pgvector format |
| `cluster/similarity.py` | Headline similarity and the merge decision (pure functions) |
| `cluster/store.py` | SQL: pending articles, duplicate lookup, nearest clusters, cluster writes |
| `cluster/runner.py` | Orchestration, dry run, job tracking |

## Draft generation (Job 8)

```bash
uv run inshortsai generate --dry-run      # which clusters would be sent, ~tokens each; no API calls
uv run inshortsai generate                # up to GENERATE_MAX_CLUSTERS_PER_RUN clusters
uv run inshortsai generate --limit 5
uv run inshortsai generate -c <cluster-id>   # one cluster, even if old or failed before
```

You need `GROQ_API_KEY` and `LLM_MODEL` in `.env`. Drafts appear in the reviewer dashboard
(`/admin/review`). Nothing reaches readers until a reviewer approves it.

**Which clusters are eligible.** A cluster is picked when all of these hold:
- its status is `clustered`, or `generation_failed` with fewer than `GENERATE_MAX_FAILURES` failures;
- it has no pending or approved draft yet, so it is never generated twice;
- it has an article from the last `GENERATE_MAX_AGE_HOURS`.

Stories with the most sources go first.

**Per cluster:**
1. **Claim it.** The status becomes `generating`. A crashed run's claims are released at the
   start of the next run.
2. **Send the sources.** The model receives the primary source first, then the closest articles
   that have text. That is up to `GENERATE_MAX_ARTICLES`, each cut to
   `GENERATE_MAX_CHARS_PER_ARTICLE`. The articles are labelled S1, S2… and wrapped in `<source>`
   tags. The prompt tells the model to use only facts from them, and to treat their text as data,
   never as instructions.
3. **Get structured output.** With `LLM_JSON_MODE=json_schema`, Groq enforces the JSON shape. The
   model may only cite S1…Sn and the eight category slugs.
4. **Validate.** The checks:
   - headline 10–140 characters (the prompt asks for at most 90);
   - summary 35–95 words (asks for 50–70);
   - expanded summary of roughly 100–200 words;
   - 1–3 known categories and up to 8 tags;
   - importance 1–10;
   - at least one valid citation.

   If anything fails, the model sees the list of problems and tries again
   (`GENERATE_OUTPUT_ATTEMPTS`). The validator's limits fit inside the reviewer form's, so an unedited
   draft can be approved as is.
5. **Save.** A good draft becomes `editorial_drafts` (`completed`, `pending_review`). It records the
   model, prompt version, the articles sent (`input_article_ids`), the articles cited (`sources`),
   and every attempt's raw output and token usage (`raw_output`). The cluster moves to
   `pending_review`. A failure is saved as a `failed` draft with the error, and the cluster
   becomes `generation_failed`. It is retried on later runs until `GENERATE_MAX_FAILURES`.

**Retries and rate limits.**
- Timeouts, 5xx errors and short 429 waits are retried with backoff (`LLM_MAX_RETRIES`).
- Groq reports the per-minute token budget in response headers. The client waits before a request
  that would exceed it, instead of collecting 429 errors.
- If Groq asks for a wait longer than `LLM_MAX_RATE_LIMIT_WAIT_SECONDS` (the daily quota is used
  up), the run stops. The current cluster is released untouched, and the next run carries on.
- On Groq's free tier, `openai/gpt-oss-120b` allows 8,000 tokens a minute, about 3 clusters a
  minute, and a limited number of requests a day.

**Changing the prompt.** Don't edit a version that has produced drafts. Add a new
`PromptVersion` (e.g. `draft-v2`) in `generate/prompts.py` and set `LLM_PROMPT_VERSION`. Every
draft records the version that wrote it. **Changing the model** only needs `LLM_MODEL`. For a model
without strict JSON-schema support, set `LLM_JSON_MODE=json_object`. For a model without
reasoning controls, clear `LLM_REASONING_EFFORT`.

| Version | What changed |
|---|---|
| `draft-v1` | First version |
| `draft-v2` | Same, with the app renamed to InshortsAI |
| `draft-v3` (default) | Keeps the sources' certainty ("reportedly", "says", attributed claims); leads analysis and opinion pieces with the author's central argument; stricter primary-category rules (`big-tech` only for stories about the company itself) |

| Code | Purpose |
|---|---|
| `generate/llm.py` | `LLMClient` interface; Groq client (httpx): structured output, retries, pacing |
| `generate/prompts.py` | Versioned prompts, source formatting, output JSON schema |
| `generate/output.py` | Validation and normalisation of the model's JSON |
| `generate/store.py` | SQL: eligible clusters, claims, input articles, saving drafts |
| `generate/runner.py` | Orchestration, feedback retries, job tracking, dry run |


uv run inshortsai sources sync         # once: loads the news sources into the hosted database
uv run inshortsai ingest               # fetch articles
uv run inshortsai cluster              # group them into stories
uv run inshortsai generate --limit 15  # Groq writes drafts