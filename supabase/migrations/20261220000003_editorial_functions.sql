-- =============================================================================
-- InshortsAI: editorial review functions
--
-- Approval touches five tables (posts, post_categories, post_sources,
-- editorial_drafts, story_clusters), so it runs as one function = one
-- transaction. It either fully publishes or changes nothing.
--
-- Both functions are SECURITY DEFINER (they read internal tables such as
-- articles) and therefore check is_admin() themselves before doing anything.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- approve_draft: publish a pending draft, optionally with reviewer edits.
-- Any argument left null falls back to the draft's generated value.
-- p_category_slugs: first slug becomes the primary category.
-- Returns the new post id.
-- -----------------------------------------------------------------------------

create or replace function public.approve_draft(
  p_draft_id         uuid,
  p_headline         text   default null,
  p_summary          text   default null,
  p_expanded_summary text   default null,
  p_category_slugs   text[] default null,
  p_tags             text[] default null,
  p_image_url        text   default null,
  p_reviewer_notes   text   default null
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
    raise exception 'Draft % did not generate successfully', p_draft_id;
  end if;
  if v_draft.reviewer_status <> 'pending_review' then
    raise exception 'Draft % is already %', p_draft_id, v_draft.reviewer_status;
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
    raise exception 'At least one category is required';
  end if;

  select array_agg(u.slug) into v_unknown
  from unnest(v_slugs) as u(slug)
  where not exists (select 1 from public.categories c where c.slug = u.slug);

  if v_unknown is not null then
    raise exception 'Unknown categories: %', array_to_string(v_unknown, ', ');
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
      p_image_url,
      (select a.image_url
       from public.cluster_articles ca
       join public.articles a on a.id = ca.article_id
       where ca.cluster_id = v_draft.cluster_id and a.image_url is not null
       order by ca.is_primary desc, a.published_at nulls last
       limit 1)
    ),
    coalesce(p_tags, v_draft.suggested_tags),
    coalesce(v_draft.importance_score, 5),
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
    raise exception 'Draft % has no source articles; refusing to publish without provenance', p_draft_id;
  end if;

  update public.editorial_drafts
  set reviewer_status = 'approved',
      reviewer_id     = auth.uid(),
      reviewer_notes  = coalesce(p_reviewer_notes, reviewer_notes),
      reviewed_at     = now()
  where id = v_draft.id;

  update public.story_clusters
  set status = 'published', has_new_sources = false
  where id = v_draft.cluster_id;

  return v_post_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- reject_draft: the draft and its cluster never reach the feed.
-- -----------------------------------------------------------------------------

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
    raise exception 'Draft % is already %', p_draft_id, v_draft.reviewer_status;
  end if;

  update public.editorial_drafts
  set reviewer_status = 'rejected',
      reviewer_id     = auth.uid(),
      reviewer_notes  = p_reviewer_notes,
      reviewed_at     = now()
  where id = v_draft.id;

  update public.story_clusters
  set status = 'rejected'
  where id = v_draft.cluster_id;
end;
$$;

revoke execute on function public.approve_draft(uuid, text, text, text, text[], text[], text, text) from public, anon;
revoke execute on function public.reject_draft(uuid, text) from public, anon;
grant execute on function public.approve_draft(uuid, text, text, text, text[], text[], text, text) to authenticated;
grant execute on function public.reject_draft(uuid, text) to authenticated;
