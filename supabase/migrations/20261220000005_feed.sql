-- =============================================================================
-- InshortsAI: basic feed
--
-- post_cards: one row per post with everything a news card needs. It is a
--   SECURITY INVOKER view, so the RLS on posts / post_categories / post_sources
--   applies to whoever queries it (users see published posts only).
-- admin_create_post: create a post with categories and sources in one
--   transaction (manual sample posts now; the review flow uses approve_draft).
-- =============================================================================

create view public.post_cards
with (security_invoker = true)
as
select
  p.id,
  p.headline,
  p.summary,
  p.expanded_summary,
  p.image_url,
  p.tags,
  p.importance_score,
  p.status,
  p.published_at,
  (
    select jsonb_build_object('slug', c.slug, 'name', c.name)
    from public.post_categories pc
    join public.categories c on c.id = pc.category_id
    where pc.post_id = p.id and pc.is_primary
  ) as primary_category,
  coalesce((
    select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name)
                     order by pc.is_primary desc, c.sort_order)
    from public.post_categories pc
    join public.categories c on c.id = pc.category_id
    where pc.post_id = p.id
  ), '[]'::jsonb) as categories,
  coalesce((
    select array_agg(c.slug order by c.sort_order)
    from public.post_categories pc
    join public.categories c on c.id = pc.category_id
    where pc.post_id = p.id
  ), '{}'::text[]) as category_slugs,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'name', ps.source_name, 'title', ps.title, 'url', ps.url,
             'published_at', ps.published_at)
           order by ps.position, ps.id)
    from public.post_sources ps
    where ps.post_id = p.id
  ), '[]'::jsonb) as sources
from public.posts p;

revoke all on public.post_cards from anon;
grant select on public.post_cards to authenticated;

-- -----------------------------------------------------------------------------
-- admin_create_post
--   p_category_slugs: first slug is the primary category
--   p_sources: [{"name": "...", "url": "https://...", "title": "..."}], at least one
-- -----------------------------------------------------------------------------

create or replace function public.admin_create_post(
  p_headline         text,
  p_summary          text,
  p_category_slugs   text[],
  p_sources          jsonb,
  p_expanded_summary text     default null,
  p_image_url        text     default null,
  p_tags             text[]   default '{}',
  p_importance_score smallint default 5
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_post_id uuid;
  v_slugs   text[];
  v_unknown text[];
begin
  if not public.is_admin() then
    raise exception 'Only admins can create posts' using errcode = '42501';
  end if;

  select coalesce(array_agg(slug order by ord), '{}') into v_slugs
  from (
    select slug, min(ord) as ord
    from unnest(p_category_slugs) with ordinality as t(slug, ord)
    group by slug
  ) s;

  if cardinality(v_slugs) = 0 then
    raise exception 'At least one category is required' using errcode = '22023';
  end if;

  select array_agg(u.slug) into v_unknown
  from unnest(v_slugs) as u(slug)
  where not exists (select 1 from public.categories c where c.slug = u.slug);
  if v_unknown is not null then
    raise exception 'Unknown categories: %', array_to_string(v_unknown, ', ') using errcode = '22023';
  end if;

  if p_sources is null or jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) = 0 then
    raise exception 'At least one source is required' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_sources) s
    where coalesce(trim(s ->> 'name'), '') = ''
       or coalesce(s ->> 'url', '') !~ '^https?://'
  ) then
    raise exception 'Every source needs a name and an http(s) URL' using errcode = '22023';
  end if;

  insert into public.posts (headline, summary, expanded_summary, image_url, tags,
                            importance_score, status, published_at, created_by)
  values (trim(p_headline), trim(p_summary), nullif(trim(p_expanded_summary), ''),
          nullif(trim(p_image_url), ''), coalesce(p_tags, '{}'), p_importance_score,
          'published', now(), auth.uid())
  returning id into v_post_id;

  insert into public.post_categories (post_id, category_id, is_primary)
  select v_post_id, c.id, t.ord = 1
  from unnest(v_slugs) with ordinality as t(slug, ord)
  join public.categories c on c.slug = t.slug;

  insert into public.post_sources (post_id, source_name, title, url, position)
  select v_post_id, trim(s.value ->> 'name'), nullif(trim(s.value ->> 'title'), ''),
         trim(s.value ->> 'url'), (s.ordinality - 1)::smallint
  from jsonb_array_elements(p_sources) with ordinality as s(value, ordinality)
  on conflict (post_id, url) do nothing;

  return v_post_id;
end;
$$;

revoke execute on function public.admin_create_post(text, text, text[], jsonb, text, text, text[], smallint) from public, anon;
grant execute on function public.admin_create_post(text, text, text[], jsonb, text, text, text[], smallint) to authenticated;
