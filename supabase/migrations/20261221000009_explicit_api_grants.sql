-- Job 11: explicit Data API privileges.
--
-- Supabase projects created since 30 May 2026 no longer give anon, authenticated
-- and service_role automatic access to new tables in `public`. Without this file the
-- web app gets "permission denied" on such a project, although it works on an older
-- setup. Listing every privilege makes both behave the same.
--
-- RLS still decides WHICH rows a user can touch. These grants decide which
-- operations are possible at all, and give each role only what the app uses.
-- Every future table or view needs grants like these in its own migration.

revoke all on all tables in schema public from anon, authenticated;

-- Logged out: only the category list (also used by /api/health).
grant select on public.categories to anon;

-- Signed in: reading. RLS limits editorial tables to admins and posts to published ones.
grant select on
  public.profiles, public.user_interests, public.categories,
  public.posts, public.post_categories, public.post_sources, public.post_cards,
  public.bookmarks, public.user_interactions,
  public.sources, public.articles, public.story_clusters, public.cluster_articles,
  public.editorial_drafts, public.pipeline_jobs, public.cluster_possible_duplicates
to authenticated;

-- Signed in: a reader's own data. Never profiles.role.
grant update (display_name, onboarding_completed_at) on public.profiles to authenticated;
grant insert, delete on public.user_interests to authenticated;
grant insert, delete on public.bookmarks to authenticated;
grant insert on public.user_interactions to authenticated;

-- Signed in, admins only through RLS: managing posts. approve_draft and reject_draft
-- are SECURITY DEFINER, so drafts need no write privilege.
grant insert, update on public.posts to authenticated;
grant insert, delete on public.post_categories to authenticated;
grant insert on public.post_sources to authenticated;
grant update (has_new_sources) on public.story_clusters to authenticated;

-- Server-side only role. The web app and the pipeline don't use it; the local
-- end-to-end tests do.
grant select, insert, update, delete on all tables in schema public to service_role;

-- Trigger function: nobody needs to call it directly.
revoke execute on function public.set_updated_at() from public, anon, authenticated;
