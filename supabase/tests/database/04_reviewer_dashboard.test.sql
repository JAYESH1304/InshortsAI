-- Job 5: reviewer dashboard functions. Run with: npm run db:test

begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'admin@test.local');
update public.profiles set role = 'admin' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

insert into public.sources (id, slug, name, source_type)
values ('50000000-0000-0000-0000-000000000001', 'test-source', 'Test Source', 'rss');

insert into public.articles (id, source_id, url, canonical_url, title, image_url) values
  ('a0000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
   'https://t.example/1', 'https://t.example/1', 'Article one', 'https://t.example/1.png');

insert into public.story_clusters (id, title, status) values
  ('c0000000-0000-0000-0000-000000000001', 'Cluster one', 'pending_review'),
  ('c0000000-0000-0000-0000-000000000002', 'Cluster two', 'generation_failed');
insert into public.cluster_articles (cluster_id, article_id, is_primary)
values ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', true);

insert into public.editorial_drafts (id, cluster_id, headline, summary, suggested_categories,
  importance_score, input_article_ids, model_name, prompt_version, generation_status, generation_error)
values
  ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Generated', 'Generated summary.',
   array['research'], 4, array['a0000000-0000-0000-0000-000000000001']::uuid[], 'm', 'v1', 'completed', null),
  ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', null, null,
   '{}', null, '{}', 'm', 'v1', 'failed', 'timeout');

insert into public.posts (id, headline, summary, tags, importance_score)
values ('b0000000-0000-0000-0000-000000000001', 'Original', 'Original summary.', array['old'], 5);
insert into public.post_categories (post_id, category_id, is_primary)
select 'b0000000-0000-0000-0000-000000000001', id, true from public.categories where slug = 'research';

-- -----------------------------------------------------------------------------
-- Regular user: no access to any reviewer function
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

select throws_ok(
  $$select public.admin_update_post('b0000000-0000-0000-0000-000000000001', 'Hacked', 'Hacked.', array['research'])$$,
  '42501', 'Only admins can edit posts', 'regular users cannot edit posts');
select throws_ok($$select public.reject_draft('d0000000-0000-0000-0000-000000000001')$$,
  '42501', 'Only admins can reject drafts', 'regular users cannot reject drafts');
select is_empty($$select 1 from public.editorial_drafts$$, 'regular users cannot read drafts');
select is_empty($$select 1 from public.articles$$, 'regular users cannot read extracted articles');

update public.posts set status = 'unpublished' where id = 'b0000000-0000-0000-0000-000000000001';
reset role;
select is((select status from public.posts where id = 'b0000000-0000-0000-0000-000000000001'),
  'published', 'regular users cannot unpublish posts');

-- -----------------------------------------------------------------------------
-- Admin
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

select throws_ok($$select public.approve_draft('d0000000-0000-0000-0000-000000000002')$$,
  '55000', null, 'a failed generation cannot be approved');
select throws_ok($$select public.approve_draft('d0000000-0000-0000-0000-0000000000ff')$$,
  'P0002', null, 'approving a missing draft says not found');

select isnt(public.approve_draft('d0000000-0000-0000-0000-000000000001',
  p_headline => 'Edited', p_image_url => '', p_importance_score => 9::smallint,
  p_reviewer_notes => 'Tightened headline'), null, 'admin approves with edits');

select is((select importance_score from public.posts where editorial_draft_id = 'd0000000-0000-0000-0000-000000000001'),
  9::smallint, 'reviewer importance overrides the generated score');
select is((select image_url from public.posts where editorial_draft_id = 'd0000000-0000-0000-0000-000000000001'),
  'https://t.example/1.png', 'an empty image URL falls back to the article image');
select is((select reviewer_notes from public.editorial_drafts where id = 'd0000000-0000-0000-0000-000000000001'),
  'Tightened headline', 'approval keeps reviewer notes');
select is((select headline from public.editorial_drafts where id = 'd0000000-0000-0000-0000-000000000001'),
  'Generated', 'the draft keeps the original generated text for audit');
select throws_ok($$select public.approve_draft('d0000000-0000-0000-0000-000000000001')$$,
  '55000', null, 'approving twice gives a clear "already reviewed" error');
select throws_ok($$select public.reject_draft('d0000000-0000-0000-0000-000000000001')$$,
  '55000', null, 'an approved draft cannot then be rejected');

select throws_ok(
  $$select public.admin_update_post('b0000000-0000-0000-0000-000000000001', 'x', 'y', array['nope'])$$,
  '22023', 'Unknown categories: nope', 'post edits reject unknown categories');
select throws_ok(
  $$select public.admin_update_post('b0000000-0000-0000-0000-0000000000ff', 'x', 'y', array['research'])$$,
  'P0002', null, 'editing a missing post says not found');

select lives_ok(
  $$select public.admin_update_post('b0000000-0000-0000-0000-000000000001', '  New headline ', 'New summary.',
      array['safety-risks', 'research', 'safety-risks'], '', '', array['new'], 3::smallint)$$,
  'admin edits a post');
select is((select headline || '|' || summary || '|' || coalesce(expanded_summary, 'null') || '|' ||
                  coalesce(image_url, 'null') || '|' || array_to_string(tags, ',') || '|' || importance_score
           from public.posts where id = 'b0000000-0000-0000-0000-000000000001'),
  'New headline|New summary.|null|null|new|3', 'post content is updated and blanks become null');
select results_eq(
  $$select c.slug, pc.is_primary from public.post_categories pc
    join public.categories c on c.id = pc.category_id
    where pc.post_id = 'b0000000-0000-0000-0000-000000000001' order by pc.is_primary desc, c.slug$$,
  $$values ('safety-risks', true), ('research', false)$$,
  'categories are replaced, de-duplicated, first is primary');

update public.posts set status = 'unpublished' where id = 'b0000000-0000-0000-0000-000000000001';
select is((select status from public.posts where id = 'b0000000-0000-0000-0000-000000000001'),
  'unpublished', 'admins can unpublish posts');

reset role;
select * from finish();
rollback;
