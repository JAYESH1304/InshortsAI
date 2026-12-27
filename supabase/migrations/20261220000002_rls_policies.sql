-- =============================================================================
-- InshortsAI: Row Level Security
--
-- Access model
--   anon           : categories only. Every other read requires login (posts
--                    included, so shared links go through login first).
--   authenticated  : published posts and their sources/categories; their own
--                    profile, interests, bookmarks and interactions.
--   admin          : profiles.role = 'admin'; full access to editorial tables.
--   pipeline       : connects as the postgres role, which bypasses RLS.
--
-- Policies call (select public.is_admin()) / (select auth.uid()) in a subselect
-- so Postgres evaluates them once per statement, not once per row.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- is_admin(): security definer so it can read profiles regardless of RLS.
-- -----------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Internal trigger functions must not be callable through the API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Enable RLS on every table
-- -----------------------------------------------------------------------------

alter table public.profiles          enable row level security;
alter table public.categories        enable row level security;
alter table public.user_interests    enable row level security;
alter table public.sources           enable row level security;
alter table public.articles          enable row level security;
alter table public.story_clusters    enable row level security;
alter table public.cluster_articles  enable row level security;
alter table public.editorial_drafts  enable row level security;
alter table public.posts             enable row level security;
alter table public.post_categories   enable row level security;
alter table public.post_sources      enable row level security;
alter table public.bookmarks         enable row level security;
alter table public.user_interactions enable row level security;
alter table public.pipeline_jobs     enable row level security;

-- Defence in depth: anon gets no table privileges except reading categories.
revoke all on
  public.profiles, public.user_interests, public.sources, public.articles,
  public.story_clusters, public.cluster_articles, public.editorial_drafts,
  public.posts, public.post_categories, public.post_sources, public.bookmarks,
  public.user_interactions, public.pipeline_jobs
from anon;
revoke all on public.categories from anon;
grant select on public.categories to anon;

-- -----------------------------------------------------------------------------
-- profiles: users read/update their own row, but only these columns.
-- role can only be changed by the postgres role (SQL editor / migration).
-- -----------------------------------------------------------------------------

revoke insert, update, delete on public.profiles from authenticated;
grant update (display_name, onboarding_completed_at) on public.profiles to authenticated;

create policy "profiles: read own or admin"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "profiles: update own"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- categories: public reference data; changed only by migrations.
-- -----------------------------------------------------------------------------

revoke insert, update, delete on public.categories from authenticated;

create policy "categories: readable by everyone"
  on public.categories for select to anon, authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- user_interests: own rows only
-- -----------------------------------------------------------------------------

create policy "user_interests: read own"
  on public.user_interests for select to authenticated
  using (user_id = (select auth.uid()));

create policy "user_interests: insert own"
  on public.user_interests for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "user_interests: delete own"
  on public.user_interests for delete to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Editorial / pipeline tables: admin only. Regular users see nothing.
-- -----------------------------------------------------------------------------

create policy "sources: admin all"
  on public.sources for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "articles: admin all"
  on public.articles for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "story_clusters: admin all"
  on public.story_clusters for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "cluster_articles: admin all"
  on public.cluster_articles for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "editorial_drafts: admin all"
  on public.editorial_drafts for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Job history is written only by the pipeline; admins can read it.
revoke insert, update, delete on public.pipeline_jobs from authenticated;

create policy "pipeline_jobs: admin read"
  on public.pipeline_jobs for select to authenticated
  using ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- posts and their attribution: signed-in users read published; admin all
-- -----------------------------------------------------------------------------

create policy "posts: signed-in users read published"
  on public.posts for select to authenticated
  using (status = 'published' or (select public.is_admin()));

create policy "posts: admin insert"
  on public.posts for insert to authenticated
  with check ((select public.is_admin()));

create policy "posts: admin update"
  on public.posts for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "posts: admin delete"
  on public.posts for delete to authenticated
  using ((select public.is_admin()));

create policy "post_categories: read with visible post"
  on public.post_categories for select to authenticated
  using (exists (
    select 1 from public.posts p
    where p.id = post_id and (p.status = 'published' or (select public.is_admin()))
  ));

create policy "post_categories: admin write"
  on public.post_categories for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "post_sources: read with visible post"
  on public.post_sources for select to authenticated
  using (exists (
    select 1 from public.posts p
    where p.id = post_id and (p.status = 'published' or (select public.is_admin()))
  ));

create policy "post_sources: admin write"
  on public.post_sources for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- -----------------------------------------------------------------------------
-- bookmarks: own rows, published posts only
-- -----------------------------------------------------------------------------

create policy "bookmarks: read own"
  on public.bookmarks for select to authenticated
  using (user_id = (select auth.uid()));

create policy "bookmarks: insert own on published post"
  on public.bookmarks for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'published')
  );

create policy "bookmarks: delete own"
  on public.bookmarks for delete to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- user_interactions: append-only; users write/read own, admins read all
-- -----------------------------------------------------------------------------

revoke update, delete on public.user_interactions from authenticated;

create policy "user_interactions: read own or admin"
  on public.user_interactions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "user_interactions: insert own on published post"
  on public.user_interactions for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'published')
  );
