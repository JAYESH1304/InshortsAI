-- Job 9: show reviewers the story pairs that clustering could not separate with
-- confidence (decision "uncertain", Job 7).
--
-- The pipeline records the pair on the article that founded the newer cluster:
--   articles.metadata.clustering.possible_duplicate_of = <older cluster id>
--   articles.metadata.clustering.semantic              = <similarity>
-- This view exposes each pair in both directions, so either story's review page
-- can link to the other. security_invoker: the RLS of articles, cluster_articles
-- and story_clusters applies (admins only); regular users see no rows.

create view public.cluster_possible_duplicates
with (security_invoker = true) as
with pairs as (
  select ca.cluster_id,
         (a.metadata #>> '{clustering,possible_duplicate_of}')::uuid as other_cluster_id,
         (a.metadata #>> '{clustering,semantic}')::real as similarity
  from public.cluster_articles ca
  join public.articles a on a.id = ca.article_id
  where a.metadata #>> '{clustering,possible_duplicate_of}'
        ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
),
both_ways as (
  select cluster_id, other_cluster_id, similarity from pairs
  union all
  select other_cluster_id, cluster_id, similarity from pairs
)
select b.cluster_id, b.other_cluster_id as related_cluster_id, max(b.similarity) as similarity
from both_ways b
-- Only pairs whose two clusters both still exist.
join public.story_clusters c1 on c1.id = b.cluster_id
join public.story_clusters c2 on c2.id = b.other_cluster_id
where b.cluster_id <> b.other_cluster_id
group by b.cluster_id, b.other_cluster_id;

comment on view public.cluster_possible_duplicates is
  'Story clusters that may be the same story (clustering was uncertain). Symmetric; admin-only via RLS.';

revoke all on public.cluster_possible_duplicates from anon;
grant select on public.cluster_possible_duplicates to authenticated;
