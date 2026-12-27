-- =============================================================================
-- InshortsAI: ingestion state per source (Job 6)
--
-- etag / last_modified let the pipeline make conditional requests, so an
-- unchanged feed costs one cheap 304. last_error and consecutive_failures make
-- broken feeds visible (`inshortsai sources list`) without failing the whole run.
-- last_fetched_at (from Job 2) is the last *successful* fetch.
-- =============================================================================

alter table public.sources
  add column etag                 text,
  add column last_modified        text,
  add column last_error           text,
  add column last_error_at        timestamptz,
  add column consecutive_failures integer not null default 0
    check (consecutive_failures >= 0);

comment on column public.sources.config is
  'Per-source options from pipeline/sources.toml: max_items, lookback_hours, extract.';
