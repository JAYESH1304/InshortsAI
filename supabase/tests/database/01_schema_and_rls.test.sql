-- Run with: npx supabase test db
-- Everything runs in one transaction and is rolled back.

begin;
create extension if not exists pgtap with schema extensions;
select plan(52);

-- -----------------------------------------------------------------------------
-- Fixtures (as postgres, bypassing RLS)
-- -----------------------------------------------------------------------------

-- Start from a known state: local seed data must not affect these counts.
-- (Rolled back with the rest of the transaction.)
delete from public.posts;
delete from public.story_clusters;
delete from public.articles;
delete from public.sources;

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local', '{"display_name":"Alice"}'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.local',   '{}'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'admin@test.local', '{}');

update public.profiles set role = 'admin' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

insert into public.sources (id, slug, name, source_type, feed_url) values
  ('50000000-0000-0000-0000-000000000001', 'example-blog', 'Example Blog', 'rss', 'https://example.com/feed');

insert into public.articles (id, source_id, url, canonical_url, title, extracted_text, image_url, published_at) values
  ('a0000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
   'https://example.com/a1?utm_source=x', 'https://example.com/a1', 'Model X released', 'text 1',
   'https://example.com/a1.png', now() - interval '2 hours'),
  ('a0000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001',
   'https://example.com/a2', 'https://example.com/a2', 'Model X: details', 'text 2', null, now() - interval '1 hour'),
  ('a0000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000001',
   'https://example.com/a3', 'https://example.com/a3', 'Unrelated story', 'text 3', null, now());

insert into public.story_clusters (id, title, status) values
  ('c0000000-0000-0000-0000-000000000001', 'Model X release', 'pending_review'),
  ('c0000000-0000-0000-0000-000000000002', 'Unrelated story', 'pending_review');

insert into public.cluster_articles (cluster_id, article_id, is_primary) values
  ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', true),
  ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', false),
  ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', true);

insert into public.editorial_drafts
  (id, cluster_id, headline, summary, suggested_categories, suggested_tags, importance_score,
   input_article_ids, model_name, prompt_version, generation_status) values
  ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001',
   'Model X released', 'Summary of model X.', '{models-benchmarks,research}', '{LLMs}', 8,
   '{a0000000-0000-0000-0000-000000000001,a0000000-0000-0000-0000-000000000002}',
   'test-model', 'v1', 'completed'),
  ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002',
   'Unrelated', 'Unrelated summary.', '{big-tech}', '{}', 3,
   '{a0000000-0000-0000-0000-000000000003}', 'test-model', 'v1', 'completed');

insert into public.posts (id, headline, summary, status) values
  ('b0000000-0000-0000-0000-000000000001', 'Published sample', 'Visible to users.', 'published'),
  ('b0000000-0000-0000-0000-000000000002', 'Hidden sample', 'Not visible.', 'unpublished');

insert into public.post_sources (post_id, source_name, url) values
  ('b0000000-0000-0000-0000-000000000001', 'Example Blog', 'https://example.com/sample');

-- -----------------------------------------------------------------------------
-- Schema basics
-- -----------------------------------------------------------------------------

select is((select count(*) from public.profiles
           where id in ('11111111-1111-1111-1111-111111111111',
                        '22222222-2222-2222-2222-222222222222',
                        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')),
          3::bigint, 'profile is auto-created for every new auth user');
select is((select display_name from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
          'Alice', 'display_name is copied from signup metadata');
select is((select role from public.profiles where id = '22222222-2222-2222-2222-222222222222'),
          'user', 'new users default to role user');
select is((select count(*) from public.categories), 8::bigint, 'the 8 categories are seeded');

-- -----------------------------------------------------------------------------
-- Idempotency / integrity constraints
-- -----------------------------------------------------------------------------

select throws_ok(
  $$insert into public.articles (source_id, url, canonical_url, title)
    values ('50000000-0000-0000-0000-000000000001', 'https://example.com/a1?ref=y', 'https://example.com/a1', 'dup')$$,
  '23505', null, 'duplicate canonical_url is rejected (ingestion idempotency)');

select throws_ok(
  $$insert into public.cluster_articles (cluster_id, article_id)
    values ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001')$$,
  '23505', null, 'an article can belong to only one cluster');

select throws_ok(
  $$insert into public.editorial_drafts (cluster_id, headline, summary, model_name, prompt_version, generation_status)
    values ('c0000000-0000-0000-0000-000000000001', 'h', 's', 'm', 'v1', 'completed')$$,
  '23505', null, 'only one active draft per cluster (generation re-run safety)');

select lives_ok(
  $$insert into public.editorial_drafts (cluster_id, model_name, prompt_version, generation_status, generation_error)
    values ('c0000000-0000-0000-0000-000000000001', 'm', 'v1', 'failed', 'timeout')$$,
  'failed generation attempts can be recorded alongside an active draft');

select throws_ok(
  $$insert into public.editorial_drafts (cluster_id, model_name, prompt_version, generation_status)
    values ('c0000000-0000-0000-0000-000000000002', 'm', 'v1', 'completed')$$,
  '23514', null, 'a completed draft must have a headline and summary');

insert into public.pipeline_jobs (job_type, status, started_at) values ('ingest', 'running', now());
select throws_ok(
  $$insert into public.pipeline_jobs (job_type, status, started_at) values ('ingest', 'running', now())$$,
  '23505', null, 'two runs of the same job type cannot be running at once');

select throws_ok(
  $$insert into public.pipeline_jobs (job_type, status) values ('ingest', 'exploded')$$,
  '23514', null, 'invalid job status is rejected');

-- -----------------------------------------------------------------------------
-- anon: categories only
-- -----------------------------------------------------------------------------

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select is((select count(*) from public.categories), 8::bigint, 'anon can read categories');
select throws_ok($$select * from public.posts$$, '42501', null, 'anon cannot read posts (login required)');
select throws_ok($$select * from public.articles$$, '42501', null, 'anon cannot read articles');
select throws_ok($$select public.approve_draft('d0000000-0000-0000-0000-000000000001')$$,
                 '42501', null, 'anon cannot call approve_draft');

reset role;

-- -----------------------------------------------------------------------------
-- Alice: regular user
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

select results_eq($$select id from public.posts$$,
  $$values ('b0000000-0000-0000-0000-000000000001'::uuid)$$,
  'user sees only published posts');
select is((select count(*) from public.post_sources), 1::bigint, 'user sees sources of published posts');
select is_empty($$select * from public.articles$$, 'user cannot see articles (extracted text)');
select is_empty($$select * from public.editorial_drafts$$, 'user cannot see editorial drafts');
select is_empty($$select * from public.story_clusters$$, 'user cannot see story clusters');
select is_empty($$select * from public.sources$$, 'user cannot see sources config');
select is_empty($$select * from public.pipeline_jobs$$, 'user cannot see pipeline jobs');
select is((select count(*) from public.profiles), 1::bigint, 'user sees only their own profile');

select lives_ok(
  $$update public.profiles set display_name = 'Alice B' where id = '11111111-1111-1111-1111-111111111111'$$,
  'user can update own display_name');
select throws_ok(
  $$update public.profiles set role = 'admin' where id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'user cannot make themselves admin');

select lives_ok(
  $$insert into public.user_interests (user_id, category_id)
    select '11111111-1111-1111-1111-111111111111', id from public.categories where slug = 'research'$$,
  'user can add own interest');
select throws_ok(
  $$insert into public.user_interests (user_id, category_id)
    select '22222222-2222-2222-2222-222222222222', id from public.categories where slug = 'research'$$,
  '42501', null, 'user cannot add interests for someone else');

select lives_ok(
  $$insert into public.bookmarks (user_id, post_id)
    values ('11111111-1111-1111-1111-111111111111', 'b0000000-0000-0000-0000-000000000001')$$,
  'user can bookmark a published post');
select throws_ok(
  $$insert into public.bookmarks (user_id, post_id)
    values ('11111111-1111-1111-1111-111111111111', 'b0000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'user cannot bookmark an unpublished post');
select throws_ok(
  $$insert into public.bookmarks (user_id, post_id)
    values ('22222222-2222-2222-2222-222222222222', 'b0000000-0000-0000-0000-000000000001')$$,
  '42501', null, 'user cannot create bookmarks for someone else');

select lives_ok(
  $$insert into public.user_interactions (user_id, post_id, interaction_type)
    values ('11111111-1111-1111-1111-111111111111', 'b0000000-0000-0000-0000-000000000001', 'view')$$,
  'user can record own interaction');

select throws_ok($$select public.approve_draft('d0000000-0000-0000-0000-000000000001')$$,
                 '42501', 'Only admins can approve drafts', 'regular user cannot approve drafts');
select throws_ok(
  $$insert into public.posts (headline, summary) values ('x', 'y')$$,
  '42501', null, 'regular user cannot create posts');

reset role;

-- -----------------------------------------------------------------------------
-- Bob: cannot see or touch Alice's data
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

select is_empty($$select * from public.bookmarks$$, 'other users cannot see your bookmarks');
select is_empty($$select * from public.user_interests$$, 'other users cannot see your interests');
select is_empty($$select * from public.user_interactions$$, 'other users cannot see your interactions');
delete from public.bookmarks where user_id = '11111111-1111-1111-1111-111111111111';

reset role;

select is((select count(*) from public.bookmarks where user_id = '11111111-1111-1111-1111-111111111111'),
          1::bigint, 'other users cannot delete your bookmarks');

-- -----------------------------------------------------------------------------
-- Admin: review flow
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

select is((select count(*) from public.editorial_drafts where generation_status = 'completed'),
          2::bigint, 'admin sees editorial drafts');
select is((select count(*) from public.posts), 2::bigint, 'admin sees unpublished posts too');

select throws_ok(
  $$select public.approve_draft('d0000000-0000-0000-0000-000000000001', p_category_slugs => array['nope'])$$,
  '22023', 'Unknown categories: nope', 'approve rejects unknown categories');

select isnt(
  public.approve_draft('d0000000-0000-0000-0000-000000000001', p_headline => 'Model X launches'),
  null, 'admin can approve a draft (with an edited headline)');

select is((select headline from public.posts where editorial_draft_id = 'd0000000-0000-0000-0000-000000000001'
           and status = 'published'),
          'Model X launches', 'approval publishes a post with the reviewer''s edits');
select is((select c.slug from public.post_categories pc
           join public.posts p on p.id = pc.post_id
           join public.categories c on c.id = pc.category_id
           where p.editorial_draft_id = 'd0000000-0000-0000-0000-000000000001' and pc.is_primary),
          'models-benchmarks', 'first suggested category becomes primary');
select is((select count(*) from public.post_sources ps
           join public.posts p on p.id = ps.post_id
           where p.editorial_draft_id = 'd0000000-0000-0000-0000-000000000001'),
          2::bigint, 'approval copies both source articles into post_sources');
select is((select image_url from public.posts where editorial_draft_id = 'd0000000-0000-0000-0000-000000000001'),
          'https://example.com/a1.png', 'post image falls back to the source article image');
select is((select reviewer_status || ':' || reviewer_id from public.editorial_drafts
           where id = 'd0000000-0000-0000-0000-000000000001'),
          'approved:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'draft is marked approved by the reviewer');
select is((select status from public.story_clusters where id = 'c0000000-0000-0000-0000-000000000001'),
          'published', 'cluster moves to published');
select throws_like(
  $$select public.approve_draft('d0000000-0000-0000-0000-000000000001')$$,
  '%already approved%', 'a draft cannot be approved twice');

select lives_ok($$select public.reject_draft('d0000000-0000-0000-0000-000000000002', 'off-topic')$$,
                'admin can reject a draft');
select is((select status from public.story_clusters where id = 'c0000000-0000-0000-0000-000000000002'),
          'rejected', 'rejected draft moves its cluster to rejected');
select is((select count(*) from public.posts where editorial_draft_id = 'd0000000-0000-0000-0000-000000000002'),
          0::bigint, 'a rejected draft creates no post');

reset role;

-- Alice now sees the newly approved post as well.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select is((select count(*) from public.posts), 2::bigint, 'approved post appears for regular users');
reset role;

select * from finish();
rollback;
