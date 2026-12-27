-- =============================================================================
-- InshortsAI: user onboarding
--
-- set_my_interests replaces the caller's interests in one transaction and marks
-- onboarding complete. It is SECURITY INVOKER, so all RLS rules on
-- user_interests and profiles still apply. It only ever touches auth.uid()'s rows.
-- =============================================================================

create or replace function public.set_my_interests(p_category_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_category_ids is null or cardinality(p_category_ids) = 0 then
    raise exception 'Select at least one interest' using errcode = '22023';
  end if;

  if exists (
    select 1 from unnest(p_category_ids) as u(id)
    where not exists (select 1 from public.categories c where c.id = u.id)
  ) then
    raise exception 'Unknown category' using errcode = '22023';
  end if;

  delete from public.user_interests
  where user_id = v_uid and category_id <> all (p_category_ids);

  insert into public.user_interests (user_id, category_id)
  select distinct v_uid, u.id from unnest(p_category_ids) as u(id)
  on conflict (user_id, category_id) do nothing;

  update public.profiles
  set onboarding_completed_at = coalesce(onboarding_completed_at, now())
  where id = v_uid;
end;
$$;

revoke execute on function public.set_my_interests(uuid[]) from public, anon;
grant execute on function public.set_my_interests(uuid[]) to authenticated;
