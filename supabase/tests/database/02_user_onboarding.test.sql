-- Run with: npm run db:test

begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'bob@test.local');

-- Bob already has an interest; Alice must never be able to affect it.
insert into public.user_interests (user_id, category_id)
select '22222222-2222-2222-2222-222222222222', id from public.categories where slug = 'big-tech';

select is((select onboarding_completed_at from public.profiles
           where id = '11111111-1111-1111-1111-111111111111'),
          null, 'new users start with onboarding incomplete');

-- anon cannot call it
set local role anon;
select throws_ok($$select public.set_my_interests(array[gen_random_uuid()])$$,
                 '42501', null, 'anon cannot set interests');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

select throws_ok($$select public.set_my_interests('{}')$$,
                 '22023', 'Select at least one interest', 'empty selection is rejected');
select throws_ok($$select public.set_my_interests(array[gen_random_uuid()])$$,
                 '22023', 'Unknown category', 'unknown category is rejected');

select lives_ok(
  $$select public.set_my_interests(array(
      select id from public.categories where slug in ('research', 'safety-risks')))$$,
  'user can set interests');
select is((select count(*) from public.user_interests), 2::bigint, 'two interests saved');
select isnt((select onboarding_completed_at from public.profiles
             where id = '11111111-1111-1111-1111-111111111111'),
            null, 'onboarding is marked complete');

-- Replace: keep research, drop safety-risks, add tools-launches (duplicates ignored).
select lives_ok(
  $$select public.set_my_interests(array(
      select id from public.categories where slug in ('research', 'tools-launches', 'research')))$$,
  'user can edit interests');
select results_eq(
  $$select c.slug from public.user_interests ui join public.categories c on c.id = ui.category_id
    order by c.slug$$,
  $$values ('research'), ('tools-launches')$$,
  'interests are replaced, not appended');

reset role;

select is((select count(*) from public.user_interests
           where user_id = '22222222-2222-2222-2222-222222222222'),
          1::bigint, 'another user''s interests are untouched');

select is((select count(*) from public.user_interests
           where user_id = '11111111-1111-1111-1111-111111111111'),
          2::bigint, 'only the caller''s rows changed');

select * from finish();
rollback;
