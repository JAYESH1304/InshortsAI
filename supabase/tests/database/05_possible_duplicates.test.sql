-- Job 9: cluster_possible_duplicates view. Run with: npm run db:test

begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'admin@test.local');
update public.profiles set role = 'admin' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

insert into public.sources (id, slug, name, source_type)
values ('50000000-0000-0000-0000-000000000001', 'test-source', 'Test Source', 'rss');

insert into public.story_clusters (id, title, status) values
  ('c1000000-0000-0000-0000-000000000001', 'Older story', 'pending_review'),
  ('c1000000-0000-0000-0000-000000000002', 'Newer, maybe the same', 'clustered'),
  ('c1000000-0000-0000-0000-000000000003', 'Unrelated', 'clustered');

-- The newer cluster's founding article was recorded as a possible duplicate of the
-- older cluster; one article points at a cluster that no longer exists; one has junk.
insert into public.articles (id, source_id, url, canonical_url, title, metadata) values
  ('a1000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
   'https://t.example/1', 'https://t.example/1', 'Older', '{}'),
  ('a1000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001',
   'https://t.example/2', 'https://t.example/2', 'Newer',
   '{"clustering": {"decision": "uncertain", "semantic": 0.83,
     "possible_duplicate_of": "c1000000-0000-0000-0000-000000000001"}}'),
  ('a1000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000001',
   'https://t.example/3', 'https://t.example/3', 'Orphan pointer',
   '{"clustering": {"possible_duplicate_of": "c1000000-0000-0000-0000-00000000dead"}}'),
  ('a1000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000001',
   'https://t.example/4', 'https://t.example/4', 'Junk pointer',
   '{"clustering": {"possible_duplicate_of": "not-a-uuid"}}');
insert into public.cluster_articles (cluster_id, article_id, is_primary) values
  ('c1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', true),
  ('c1000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000002', true),
  ('c1000000-0000-0000-0000-000000000003', 'a1000000-0000-0000-0000-000000000003', true),
  ('c1000000-0000-0000-0000-000000000003', 'a1000000-0000-0000-0000-000000000004', false);

-- Regular user: sees nothing (RLS on the underlying tables applies).
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select is((select count(*) from public.cluster_possible_duplicates where cluster_id::text like 'c1%'),
  0::bigint, 'regular users see no possible duplicates');

-- Anonymous: no access at all.
reset role;
set local role anon;
select throws_ok('select * from public.cluster_possible_duplicates', '42501', null,
  'anonymous visitors cannot read the view');

-- Admin: the pair, in both directions, nothing else.
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select results_eq(
  $$select cluster_id::text, related_cluster_id::text, round(similarity::numeric, 2)
    from public.cluster_possible_duplicates where cluster_id::text like 'c1%' order by 1$$,
  $$values ('c1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 0.83),
           ('c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000001', 0.83)$$,
  'admins see each uncertain pair from both sides');
select is((select count(*) from public.cluster_possible_duplicates
           where cluster_id = 'c1000000-0000-0000-0000-000000000003'
              or related_cluster_id = 'c1000000-0000-0000-0000-000000000003'),
  0::bigint, 'pointers to missing clusters and malformed ids are ignored');

-- Recorded from both sides: still one row per direction.
reset role;
update public.articles
set metadata = '{"clustering": {"semantic": 0.81, "possible_duplicate_of": "c1000000-0000-0000-0000-000000000002"}}'
where id = 'a1000000-0000-0000-0000-000000000001';
select is((select count(*) from public.cluster_possible_duplicates where cluster_id::text like 'c1%'),
  2::bigint, 'a pair recorded from both sides is listed once per direction');
select is((select similarity from public.cluster_possible_duplicates
           where cluster_id = 'c1000000-0000-0000-0000-000000000001'),
  0.83::real, 'the higher similarity is reported');

-- Deleting one side removes the pair.
delete from public.story_clusters where id = 'c1000000-0000-0000-0000-000000000001';
select is((select count(*) from public.cluster_possible_duplicates where cluster_id::text like 'c1%'),
  0::bigint, 'deleting a cluster removes its pairs');

select * from finish();
rollback;
