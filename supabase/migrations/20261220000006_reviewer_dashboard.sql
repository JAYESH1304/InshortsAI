-- =============================================================================
-- InshortsAI: reviewer dashboard (Job 5)
--
-- 1. approve_draft gains an importance override (reviewers can re-rate a
--    story) and specific error codes the dashboard can show:
--      42501 not an admin · P0002 draft not found
--      55000 draft not reviewable (failed or already reviewed)
--      22023 invalid input (categories, sources)
--    An empty image URL now means "use the source article image".
-- 2. admin_update_post edits a published post and replaces its categories in
--    one transaction (post management).
-- =============================================================================

drop function if exists public.approve_draft(uuid, text, text, text, text[], text[], text, text);

create or replace function public.approve_draft(
  p_draft_id         uuid,
  p_headline         text     default null,
  p_summary          text     default null,
  p_expanded_summary text     default null,
  p_category_slugs   text[]   default null,
  p_tags             text[]   default null,
  p_image_url        text     default null,
  p_reviewer_notes   text     default null,
  p_importance_score smallint default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft        public.editorial_drafts%rowtype;
  v_post_id      uuid;
  v_slugs        text[];
  v_unknown      text[];
  v_source_count integer;
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve drafts' using errcode = '42501';
  end if;

  select * into v_draft
  from public.editorial_drafts
  where id = p_draft_id
  for update;

  if not found then
    raise exception 'Draft % not found', p_draft_id using errcode = 'P0002';
  end if;
  if v_draft.generation_status <> 'completed' then
    raise exception 'Draft % did not generate successfully', p_draft_id using errcode = '55000';
  end if;
  if v_draft.reviewer_status <> 'pending_review' then
    raise exception 'Draft % is already %', p_draft_id, v_draft.reviewer_status using errcode = '55000';
  end if;

  -- Categories: reviewer choice or LLM suggestion, de-duplicated, order kept.
  select coalesce(array_agg(slug order by ord), '{}')
  into v_slugs
  from (
    select slug, min(ord) as ord
    from unnest(coalesce(p_category_slugs, v_draft.suggested_categories))
         with ordinality as t(slug, ord)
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

  insert into public.posts (
    editorial_draft_id, cluster_id, headline, summary, expanded_summary,
    image_url, tags, importance_score, status, published_at, created_by
  )
  values (
    v_draft.id,
    v_draft.cluster_id,
    trim(coalesce(p_headline, v_draft.headline)),
    trim(coalesce(p_summary, v_draft.summary)),
    nullif(trim(coalesce(p_expanded_summary, v_draft.expanded_summary)), ''),
    coalesce(
      nullif(trim(p_image_url), ''),
      (select a.image_url
       from public.cluster_articles ca
       join public.articles a on a.id = ca.article_id
       where ca.cluster_id = v_draft.cluster_id and a.image_url is not null
       order by ca.is_primary desc, a.published_at nulls last
       limit 1)
    ),
    coalesce(p_tags, v_draft.suggested_tags),
    coalesce(p_importance_score, v_draft.importance_score, 5),
    'published',
    now(),
    auth.uid()
  )
  returning id into v_post_id;

  insert into public.post_categories (post_id, category_id, is_primary)
  select v_post_id, c.id, t.ord = 1
  from unnest(v_slugs) with ordinality as t(slug, ord)
  join public.categories c on c.slug = t.slug;

  -- Provenance: the articles that were actually sent to the LLM (or the whole
  -- cluster if that list is empty), snapshotted for reader-facing attribution.
  insert into public.post_sources (post_id, article_id, source_name, title, url, published_at, position)
  select v_post_id, a.id, s.name, a.title, a.url, a.published_at,
         (row_number() over (order by ca.is_primary desc, a.published_at nulls last) - 1)::smallint
  from public.cluster_articles ca
  join public.articles a on a.id = ca.article_id
  join public.sources s on s.id = a.source_id
  where ca.cluster_id = v_draft.cluster_id
    and (cardinality(v_draft.input_article_ids) = 0 or a.id = any (v_draft.input_article_ids))
  on conflict (post_id, url) do nothing;

  get diagnostics v_source_count = row_count;
  if v_source_count = 0 then
    raise exception 'Draft % has no source articles; refusing to publish without provenance', p_draft_id
      using errcode = '22023';
  end if;

  update public.editorial_drafts
  set reviewer_status = 'approved',
      reviewer_id     = auth.uid(),
      reviewer_notes  = coalesce(nullif(trim(p_reviewer_notes), ''), reviewer_notes),
      reviewed_at     = now()
  where id = v_draft.id;

  update public.story_clusters
  set status = 'published', has_new_sources = false
  where id = v_draft.cluster_id;

  return v_post_id;
end;
$$;

revoke execute on function public.approve_draft(uuid, text, text, text, text[], text[], text, text, smallint)
  from public, anon;
grant execute on function public.approve_draft(uuid, text, text, text, text[], text[], text, text, smallint)
  to authenticated;

-- reject_draft: same behaviour, with the dashboard's error codes.
create or replace function public.reject_draft(
  p_draft_id       uuid,
  p_reviewer_notes text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft public.editorial_drafts%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can reject drafts' using errcode = '42501';
  end if;

  select * into v_draft
  from public.editorial_drafts
  where id = p_draft_id
  for update;

  if not found then
    raise exception 'Draft % not found', p_draft_id using errcode = 'P0002';
  end if;
  if v_draft.reviewer_status <> 'pending_review' then
    raise exception 'Draft % is already %', p_draft_id, v_draft.reviewer_status using errcode = '55000';
  end if;

  update public.editorial_drafts
  set reviewer_status = 'rejected',
      reviewer_id     = auth.uid(),
      reviewer_notes  = nullif(trim(p_reviewer_notes), ''),
      reviewed_at     = now()
  where id = v_draft.id;

  update public.story_clusters
  set status = 'rejected'
  where id = v_draft.cluster_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_update_post: edit a post's content and categories atomically.
-- SECURITY INVOKER: RLS (admin-only writes on posts/post_categories) applies,
-- and the explicit check gives a clear error. Sources are not editable here:
-- they are provenance and come from the reviewed articles.
-- -----------------------------------------------------------------------------

create or replace function public.admin_update_post(
  p_post_id          uuid,
  p_headline         text,
  p_summary          text,
  p_category_slugs   text[],
  p_expanded_summary text     default null,
  p_image_url        text     default null,
  p_tags             text[]   default '{}',
  p_importance_score smallint default 5
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_slugs   text[];
  v_unknown text[];
begin
  if not public.is_admin() then
    raise exception 'Only admins can edit posts' using errcode = '42501';
  end if;

  select coalesce(array_agg(slug order by ord), '{}')
  into v_slugs
  from (
    select slug, min(ord) as ord
    from unnest(coalesce(p_category_slugs, '{}')) with ordinality as t(slug, ord)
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

  update public.posts
  set headline         = trim(p_headline),
      summary          = trim(p_summary),
      expanded_summary = nullif(trim(p_expanded_summary), ''),
      image_url        = nullif(trim(p_image_url), ''),
      tags             = coalesce(p_tags, '{}'),
      importance_score = coalesce(p_importance_score, 5)
  where id = p_post_id;

  if not found then
    raise exception 'Post % not found', p_post_id using errcode = 'P0002';
  end if;

  delete from public.post_categories where post_id = p_post_id;

  insert into public.post_categories (post_id, category_id, is_primary)
  select p_post_id, c.id, t.ord = 1
  from unnest(v_slugs) with ordinality as t(slug, ord)
  join public.categories c on c.slug = t.slug;
end;
$$;

revoke execute on function public.admin_update_post(uuid, text, text, text[], text, text, text[], smallint)
  from public, anon;
grant execute on function public.admin_update_post(uuid, text, text, text[], text, text, text[], smallint)
  to authenticated;
