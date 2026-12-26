-- Run with: npm run db:test

begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'admin@test.local');
update public.profiles set role = 'admin' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- An unpublished post that nobody but admins may see through the view.
insert into public.posts (id, headline, summary, status)
values ('b0000000-0000-0000-0000-0000000000ff', 'Hidden', 'Hidden.', 'unpublished');

-- -----------------------------------------------------------------------------
-- admin_create_post
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

select throws_ok(
  $$select public.admin_create_post('h', 's', array['research'], '[{"name":"X","url":"https://x.example"}]')$$,
  '42501', 'Only admins can create posts', 'regular users cannot create posts');

reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}', true);

select throws_ok(
  $$select public.admin_create_post('h', 's', '{}', '[{"name":"X","url":"https://x.example"}]')$$,
  '22023', 'At least one category is required', 'a category is required');
select throws_ok(
  $$select public.admin_create_post('h', 's', array['nope'], '[{"name":"X","url":"https://x.example"}]')$$,
  '22023', 'Unknown categories: nope', 'unknown categories are rejected');
select throws_ok(
  $$select public.admin_create_post('h', 's', array['research'], '[]')$$,
  '22023', 'At least one source is required', 'a source is required');
select throws_ok(
  $$select public.admin_create_post('h', 's', array['research'], '[{"name":"X","url":"javascript:alert(1)"}]')$$,
  '22023', 'Every source needs a name and an http(s) URL', 'source URLs must be http(s)');

create temp table created as
select public.admin_create_post(
  'Example Labs releases a small open model',
  'A short summary.',
  array['models-benchmarks', 'research', 'models-benchmarks'],
  '[{"name":"Example Blog","url":"https://blog.example/a","title":"Launch post"},
    {"name":"Example News","url":"https://news.example/b"}]',
  p_tags => array['Open source', 'LLMs'],
  p_importance_score => 7::smallint
) as id;

select isnt((select id from created), null, 'admin can create a post');

reset role;

-- -----------------------------------------------------------------------------
-- post_cards view as a regular user
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

select is((select count(*) from public.post_cards where id = 'b0000000-0000-0000-0000-0000000000ff'),
          0::bigint, 'the view hides unpublished posts from users (RLS applies through it)');
select is((select status from public.post_cards where id = (select id from created)),
          'published', 'the new post is published');
select is((select primary_category ->> 'slug' from public.post_cards where id = (select id from created)),
          'models-benchmarks', 'first category is primary');
select is((select category_slugs from public.post_cards where id = (select id from created)),
          array['models-benchmarks', 'research'], 'duplicate categories are collapsed');
select is((select jsonb_array_length(sources) from public.post_cards where id = (select id from created)),
          2, 'both sources are included');
select is((select sources -> 0 ->> 'name' from public.post_cards where id = (select id from created)),
          'Example Blog', 'sources keep their order');
select is((select tags from public.post_cards where id = (select id from created)),
          array['Open source', 'LLMs'], 'tags are stored');

reset role;

set local role anon;
select throws_ok($$select * from public.post_cards$$, '42501', null, 'anon cannot read the view');
reset role;

select * from finish();
rollback;
