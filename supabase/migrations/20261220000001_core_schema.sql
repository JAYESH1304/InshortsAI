-- =============================================================================
-- InshortsAI: core schema
--
-- Pipeline 1 (aggregation/editorial): sources, articles, story_clusters,
--   cluster_articles, editorial_drafts, pipeline_jobs
-- Pipeline 2 (feed/distribution): profiles, categories, user_interests, posts,
--   post_categories, post_sources, bookmarks, user_interactions
--
-- Status columns use text + CHECK rather than Postgres enums, because CHECKs are
-- easier to change in later migrations.
-- =============================================================================

create extension if not exists vector with schema extensions;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- profiles: one row per auth.users row. Supabase Auth owns credentials; this
-- table holds only what the app needs. role is never self-assignable (see RLS).
-- -----------------------------------------------------------------------------

create table public.profiles (
  id                      uuid primary key references auth.users (id) on delete cascade,
  display_name            text check (char_length(display_name) <= 80),
  role                    text not null default 'user' check (role in ('user', 'admin')),
  onboarding_completed_at timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create a profile automatically when someone signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- categories: fixed reference data (seeded below, so it exists in every env)
-- -----------------------------------------------------------------------------

create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name        text not null unique,
  description text,
  sort_order  smallint not null default 0,
  created_at  timestamptz not null default now()
);

insert into public.categories (slug, name, description, sort_order) values
  ('models-benchmarks',   'AI Models and Benchmarks',      'New models, model updates and benchmark results',          1),
  ('big-tech',            'Big Tech Announcements',        'Announcements from major technology companies',            2),
  ('tools-launches',      'AI Tools and Product Launches', 'New AI products, tools and features',                      3),
  ('practical-use-cases', 'Practical AI Use Cases',        'How AI is being applied in real work and industries',      4),
  ('research',            'AI Research and Breakthroughs', 'Papers, research results and technical breakthroughs',     5),
  ('safety-risks',        'AI Safety and Risks',           'Safety, alignment, policy, regulation and risks',          6),
  ('startups-funding',    'AI Startups and Funding',       'Startup launches, funding rounds and acquisitions',        7),
  ('science-medicine',    'AI in Science and Medicine',    'AI applied to science, healthcare and medicine',           8);

-- -----------------------------------------------------------------------------
-- user_interests
-- -----------------------------------------------------------------------------

create table public.user_interests (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, category_id)
);

create index user_interests_category_id_idx on public.user_interests (category_id);

-- -----------------------------------------------------------------------------
-- sources: configured ingestion sources
-- -----------------------------------------------------------------------------

create table public.sources (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name            text not null,
  source_type     text not null check (source_type in ('rss', 'blog', 'arxiv', 'newsletter', 'api', 'other')),
  homepage_url    text,
  feed_url        text unique,
  is_active       boolean not null default true,
  config          jsonb not null default '{}'::jsonb,
  last_fetched_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create trigger sources_set_updated_at
  before update on public.sources
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- articles: raw ingested articles. canonical_url is the idempotency key.
-- embedding dimension must match EMBEDDING_DIM (384 = BAAI/bge-small-en-v1.5).
-- -----------------------------------------------------------------------------

create table public.articles (
  id              uuid primary key default gen_random_uuid(),
  source_id       uuid not null references public.sources (id) on delete restrict,
  url             text not null,
  canonical_url   text not null unique,
  title           text not null,
  author          text,
  published_at    timestamptz,
  fetched_at      timestamptz not null default now(),
  excerpt         text,
  extracted_text  text,
  image_url       text,
  language        text,
  content_hash    text,
  embedding       extensions.vector(384),
  embedding_model text,
  status          text not null default 'ingested' check (status in ('ingested', 'clustered', 'skipped')),
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create trigger articles_set_updated_at
  before update on public.articles
  for each row execute function public.set_updated_at();

create index articles_source_id_idx on public.articles (source_id);
create index articles_status_idx on public.articles (status);
create index articles_published_at_idx on public.articles (published_at desc);
create index articles_content_hash_idx on public.articles (content_hash);
create index articles_embedding_idx on public.articles
  using hnsw (embedding extensions.vector_cosine_ops);

-- -----------------------------------------------------------------------------
-- story_clusters: one cluster = one distinct development
-- -----------------------------------------------------------------------------

create table public.story_clusters (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  status           text not null default 'clustered' check (status in (
                     'clustered', 'generating', 'generated', 'generation_failed',
                     'pending_review', 'approved', 'rejected', 'published')),
  importance_score numeric(4, 2) check (importance_score between 0 and 10),
  centroid         extensions.vector(384),
  -- Set when an article joins a cluster that has already been generated/published.
  has_new_sources  boolean not null default false,
  first_seen_at    timestamptz not null default now(),
  last_article_at  timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create trigger story_clusters_set_updated_at
  before update on public.story_clusters
  for each row execute function public.set_updated_at();

create index story_clusters_status_idx on public.story_clusters (status);
create index story_clusters_last_article_at_idx on public.story_clusters (last_article_at desc);
create index story_clusters_centroid_idx on public.story_clusters
  using hnsw (centroid extensions.vector_cosine_ops);

-- -----------------------------------------------------------------------------
-- cluster_articles: each article belongs to at most one cluster
-- -----------------------------------------------------------------------------

create table public.cluster_articles (
  cluster_id uuid not null references public.story_clusters (id) on delete cascade,
  article_id uuid not null unique references public.articles (id) on delete cascade,
  similarity real,
  is_primary boolean not null default false,
  added_at   timestamptz not null default now(),
  primary key (cluster_id, article_id)
);

create unique index cluster_articles_one_primary_idx
  on public.cluster_articles (cluster_id) where is_primary;

-- -----------------------------------------------------------------------------
-- editorial_drafts: LLM output, kept for audit. The post holds the edited text.
-- -----------------------------------------------------------------------------

create table public.editorial_drafts (
  id                   uuid primary key default gen_random_uuid(),
  cluster_id           uuid not null references public.story_clusters (id) on delete cascade,
  headline             text,
  summary              text,
  expanded_summary     text,
  suggested_categories text[] not null default '{}',  -- category slugs
  suggested_tags       text[] not null default '{}',
  importance_score     smallint check (importance_score between 1 and 10),
  sources              jsonb not null default '[]'::jsonb,  -- [{article_id, url}] as cited by the LLM
  input_article_ids    uuid[] not null default '{}',        -- exactly what was sent to the LLM
  model_name           text not null,
  prompt_version       text not null,
  raw_output           jsonb,
  generation_status    text not null check (generation_status in ('completed', 'failed')),
  generation_error     text,
  reviewer_status      text not null default 'pending_review'
                         check (reviewer_status in ('pending_review', 'approved', 'rejected')),
  reviewer_id          uuid references public.profiles (id) on delete set null,
  reviewer_notes       text,
  generated_at         timestamptz not null default now(),
  reviewed_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint editorial_drafts_completed_has_content check (
    generation_status <> 'completed'
    or (headline is not null and summary is not null)
  )
);

create trigger editorial_drafts_set_updated_at
  before update on public.editorial_drafts
  for each row execute function public.set_updated_at();

create index editorial_drafts_cluster_id_idx on public.editorial_drafts (cluster_id);
create index editorial_drafts_review_queue_idx
  on public.editorial_drafts (reviewer_status, generated_at desc)
  where generation_status = 'completed';

-- At most one live (pending or approved) draft per cluster: makes generation re-runs safe.
create unique index editorial_drafts_one_active_per_cluster_idx
  on public.editorial_drafts (cluster_id)
  where generation_status = 'completed' and reviewer_status in ('pending_review', 'approved');

-- -----------------------------------------------------------------------------
-- posts: published, user-facing content. editorial_draft_id is null only for
-- posts created manually by an admin (Job 4 sample content).
-- -----------------------------------------------------------------------------

create table public.posts (
  id                 uuid primary key default gen_random_uuid(),
  editorial_draft_id uuid unique references public.editorial_drafts (id) on delete set null,
  cluster_id         uuid references public.story_clusters (id) on delete set null,
  headline           text not null check (char_length(headline) between 1 and 200),
  summary            text not null check (char_length(summary) between 1 and 1200),
  expanded_summary   text,
  image_url          text,
  tags               text[] not null default '{}',
  importance_score   smallint not null default 5 check (importance_score between 1 and 10),
  status             text not null default 'published' check (status in ('published', 'unpublished')),
  published_at       timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create trigger posts_set_updated_at
  before update on public.posts
  for each row execute function public.set_updated_at();

create index posts_feed_idx on public.posts (published_at desc, id) where status = 'published';
create index posts_cluster_id_idx on public.posts (cluster_id);

-- -----------------------------------------------------------------------------
-- post_categories: first-class many-to-many, with exactly one primary category
-- -----------------------------------------------------------------------------

create table public.post_categories (
  post_id     uuid not null references public.posts (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete restrict,
  is_primary  boolean not null default false,
  primary key (post_id, category_id)
);

create index post_categories_category_id_idx on public.post_categories (category_id);
create unique index post_categories_one_primary_idx
  on public.post_categories (post_id) where is_primary;

-- -----------------------------------------------------------------------------
-- post_sources: attribution shown to users. A snapshot (name, title, url) so
-- readers never need access to the internal articles table.
-- -----------------------------------------------------------------------------

create table public.post_sources (
  id           uuid primary key default gen_random_uuid(),
  post_id      uuid not null references public.posts (id) on delete cascade,
  article_id   uuid references public.articles (id) on delete set null,
  source_name  text not null,
  title        text,
  url          text not null,
  published_at timestamptz,
  position     smallint not null default 0,
  unique (post_id, url)
);

create index post_sources_article_id_idx on public.post_sources (article_id);

-- -----------------------------------------------------------------------------
-- bookmarks
-- -----------------------------------------------------------------------------

create table public.bookmarks (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  post_id    uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create index bookmarks_user_created_idx on public.bookmarks (user_id, created_at desc);
create index bookmarks_post_id_idx on public.bookmarks (post_id);

-- -----------------------------------------------------------------------------
-- user_interactions: append-only event log
-- -----------------------------------------------------------------------------

create table public.user_interactions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  post_id          uuid not null references public.posts (id) on delete cascade,
  interaction_type text not null check (interaction_type in (
                     'view', 'source_click', 'bookmark', 'unbookmark', 'share',
                     'interested', 'not_interested')),
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);

create index user_interactions_user_post_idx on public.user_interactions (user_id, post_id);
create index user_interactions_user_created_idx on public.user_interactions (user_id, created_at desc);
create index user_interactions_post_type_idx on public.user_interactions (post_id, interaction_type);

-- -----------------------------------------------------------------------------
-- pipeline_jobs: one row per job execution
-- -----------------------------------------------------------------------------

create table public.pipeline_jobs (
  id            uuid primary key default gen_random_uuid(),
  job_type      text not null check (job_type in ('ingest', 'cluster', 'generate')),
  status        text not null default 'pending' check (status in ('pending', 'running', 'completed', 'failed')),
  started_at    timestamptz,
  completed_at  timestamptz,
  error_message text,
  metadata      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create index pipeline_jobs_type_created_idx on public.pipeline_jobs (job_type, created_at desc);

-- Never two concurrent runs of the same job type.
create unique index pipeline_jobs_one_running_per_type_idx
  on public.pipeline_jobs (job_type) where status = 'running';
