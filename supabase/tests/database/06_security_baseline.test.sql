-- Job 11: rules that must hold for EVERY object in `public`, including ones added
-- later. A failure prints the offending object. Run with: npm run db:test

begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

select is_empty($$
  select c.relname from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
$$, 'every table has row level security enabled');

select is_empty($$
  select c.relname from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
    and not coalesce(c.reloptions::text ~ 'security_invoker=(true|on)', false)
$$, 'every view is security_invoker, so RLS applies to the caller');

select is_empty($$
  select p.proname from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and not exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%')
$$, 'every SECURITY DEFINER function pins its search_path');

select is_empty($$
  select p.proname from pg_proc p
  where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
$$, 'logged-out visitors can call no function');

-- table_privs: one row per table/view and privilege a role holds.
create temporary view table_privs as
  select r.rolname as role, c.relname as rel, lower(priv) as priv
  from pg_class c
  cross join (values ('anon'), ('authenticated')) r(rolname)
  cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) priv
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
    and has_table_privilege(r.rolname, c.oid, priv);

select bag_eq(
  $$select rel::text, priv from table_privs where role = 'anon'$$,
  $$values ('categories', 'select')$$,
  'logged-out visitors can only read categories');

select bag_eq(
  $$select rel::text, priv from table_privs where role = 'authenticated' and priv <> 'select'$$,
  $$values ('user_interests', 'insert'), ('user_interests', 'delete'),
           ('bookmarks', 'insert'), ('bookmarks', 'delete'),
           ('user_interactions', 'insert'),
           ('posts', 'insert'), ('posts', 'update'),
           ('post_categories', 'insert'), ('post_categories', 'delete'),
           ('post_sources', 'insert')$$,
  'signed-in users hold exactly the table-wide write privileges the app needs');

select bag_eq($$
    select c.relname::text, a.attname::text
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'posts'
      and has_column_privilege('authenticated', c.oid, a.attnum, 'update')
  $$,
  $$values ('profiles', 'display_name'), ('profiles', 'onboarding_completed_at'),
           ('story_clusters', 'has_new_sources')$$,
  'outside posts, signed-in users can update only these columns (never profiles.role)');

-- A regular reader sees none of the editorial data, even when it exists.
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'reader@test.local');
insert into public.sources (id, slug, name, source_type)
values ('50000000-0000-0000-0000-000000000001', 'baseline-source', 'Baseline', 'rss');
insert into public.articles (id, source_id, url, canonical_url, title, extracted_text)
values ('a1000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
        'https://baseline.example/1', 'https://baseline.example/1', 'Internal', 'internal text');
insert into public.story_clusters (id, title, status)
values ('c1000000-0000-0000-0000-000000000001', 'Internal', 'pending_review');
insert into public.cluster_articles (cluster_id, article_id, is_primary)
values ('c1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', true);
insert into public.editorial_drafts (cluster_id, headline, summary, model_name, prompt_version, generation_status)
values ('c1000000-0000-0000-0000-000000000001', 'Internal', 'Internal', 'test-model', 'v1', 'completed');
insert into public.pipeline_jobs (job_type, status) values ('ingest', 'completed');
insert into public.posts (headline, summary, status) values ('Hidden', 'Hidden', 'unpublished');

select is((select count(*) > 0 from public.articles) and (select count(*) > 0 from public.editorial_drafts)
          and (select count(*) > 0 from public.pipeline_jobs), true, 'editorial rows exist (as postgres)');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is(
  (select count(*) from public.sources) + (select count(*) from public.articles)
  + (select count(*) from public.story_clusters) + (select count(*) from public.cluster_articles)
  + (select count(*) from public.editorial_drafts) + (select count(*) from public.pipeline_jobs)
  + (select count(*) from public.cluster_possible_duplicates),
  0::bigint, 'a regular reader sees no sources, articles, clusters, drafts or jobs');
select is((select count(*) from public.posts where status <> 'published'), 0::bigint,
  'a regular reader sees no unpublished posts');
reset role;

select * from finish();
rollback;
