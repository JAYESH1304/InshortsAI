// Reviewer dashboard data access. Every query runs as the signed-in user, so
// RLS (admin-only on editorial tables) is the real guard; pages also call
// requireAdmin() first so non-admins get a 404 instead of empty pages.
import "server-only";

import { createClient } from "@/lib/supabase/server";

export type ReviewStatus = "pending_review" | "approved" | "rejected";

export const REVIEW_QUEUE_LIMIT = 50;
export const ADMIN_POSTS_PAGE_SIZE = 25;

export type QueueCounts = Record<ReviewStatus, number> & { failed: number };

export async function getReviewCounts(): Promise<QueueCounts> {
  const supabase = await createClient();
  const statuses: ReviewStatus[] = ["pending_review", "approved", "rejected"];
  const [failed, ...results] = await Promise.all([
    // Failed = clusters whose latest generation failed and that have no draft yet.
    supabase.from("story_clusters").select("id", { count: "exact", head: true }).eq("status", "generation_failed"),
    ...statuses.map((s) =>
      supabase
        .from("editorial_drafts")
        .select("id", { count: "exact", head: true })
        .eq("generation_status", "completed")
        .eq("reviewer_status", s),
    ),
  ]);
  const counts = { failed: 0 } as QueueCounts;
  for (const r of [failed, ...results]) {
    if (r.error) throw new Error(`Could not count drafts: ${r.error.message}`);
  }
  results.forEach((r, i) => {
    counts[statuses[i]] = r.count ?? 0;
  });
  counts.failed = failed.count ?? 0;
  return counts;
}

/** Stories whose draft generation failed: latest error and how many attempts so far. */
export async function getFailedGenerations() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("story_clusters")
    .select(
      "id, title, last_article_at, cluster_articles(count), editorial_drafts(id, generation_status, generation_error, generated_at, model_name, prompt_version)",
    )
    .eq("status", "generation_failed")
    .order("last_article_at", { ascending: false, nullsFirst: false })
    .limit(REVIEW_QUEUE_LIMIT);
  if (error) throw new Error(`Could not load failed generations: ${error.message}`);
  return data.map((c) => {
    const failures = c.editorial_drafts
      .filter((d) => d.generation_status === "failed")
      .sort((a, b) => b.generated_at.localeCompare(a.generated_at));
    return {
      clusterId: c.id,
      title: c.title,
      lastArticleAt: c.last_article_at,
      articleCount: c.cluster_articles[0]?.count ?? 0,
      attempts: failures.length,
      latest: failures[0] ?? null,
    };
  });
}

/** Of these clusters, the ones that may duplicate another story (clustering was unsure). */
export async function getPossibleDuplicateClusterIds(clusterIds: string[]): Promise<Set<string>> {
  if (clusterIds.length === 0) return new Set();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("cluster_possible_duplicates")
    .select("cluster_id")
    .in("cluster_id", clusterIds);
  if (error) throw new Error(`Could not load possible duplicates: ${error.message}`);
  return new Set(data.map((r) => r.cluster_id).filter((id): id is string => !!id));
}

export type RelatedStory = {
  clusterId: string;
  title: string;
  similarity: number | null;
  /** Where the other story is in the workflow. */
  state: "not_drafted" | "pending_review" | "published" | "unpublished" | "rejected";
  draftId: string | null;
  headline: string | null;
  postId: string | null;
};

/** Stories that may be the same as this one, with where each one is in review. */
export async function getRelatedStories(clusterId: string): Promise<RelatedStory[]> {
  const supabase = await createClient();
  const { data: pairs, error } = await supabase
    .from("cluster_possible_duplicates")
    .select("related_cluster_id, similarity")
    .eq("cluster_id", clusterId);
  if (error) throw new Error(`Could not load possible duplicates: ${error.message}`);
  const ids = pairs.map((p) => p.related_cluster_id).filter((id): id is string => !!id);
  if (ids.length === 0) return [];

  const { data: clusters, error: clusterError } = await supabase
    .from("story_clusters")
    .select(
      "id, title, status, editorial_drafts(id, headline, generation_status, reviewer_status, generated_at), posts(id, status)",
    )
    .in("id", ids);
  if (clusterError) throw new Error(`Could not load related stories: ${clusterError.message}`);

  const similarity = new Map(pairs.map((p) => [p.related_cluster_id, p.similarity]));
  return clusters
    .map((c): RelatedStory => {
      const drafts = c.editorial_drafts
        .filter((d) => d.generation_status === "completed")
        .sort((a, b) => b.generated_at.localeCompare(a.generated_at));
      // The draft that matters: the live one (pending or approved), else the latest.
      const draft = drafts.find((d) => d.reviewer_status !== "rejected") ?? drafts[0] ?? null;
      const post = c.posts[0] ?? null;
      const state: RelatedStory["state"] = post
        ? post.status === "published"
          ? "published"
          : "unpublished"
        : draft?.reviewer_status === "pending_review"
          ? "pending_review"
          : draft?.reviewer_status === "rejected"
            ? "rejected"
            : "not_drafted";
      return {
        clusterId: c.id,
        title: c.title,
        similarity: similarity.get(c.id) ?? null,
        state,
        draftId: draft?.id ?? null,
        headline: draft?.headline ?? null,
        postId: post?.id ?? null,
      };
    })
    .sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
}

export async function getReviewQueue(status: ReviewStatus) {
  const supabase = await createClient();
  let query = supabase
    .from("editorial_drafts")
    .select(
      "id, headline, summary, importance_score, generated_at, reviewed_at, reviewer_notes, model_name, prompt_version, input_article_ids, cluster:story_clusters(id, title, has_new_sources, cluster_articles(count)), post:posts(id, status)",
    )
    .eq("generation_status", "completed")
    .eq("reviewer_status", status)
    .limit(REVIEW_QUEUE_LIMIT);

  // Pending: most important first, then newest. History: most recently reviewed first.
  query =
    status === "pending_review"
      ? query.order("importance_score", { ascending: false, nullsFirst: false }).order("generated_at", { ascending: false })
      : query.order("reviewed_at", { ascending: false, nullsFirst: false });

  const { data, error } = await query;
  if (error) throw new Error(`Could not load the review queue: ${error.message}`);
  return data;
}

export async function getDraftForReview(draftId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("editorial_drafts")
    .select(
      `id, headline, summary, expanded_summary, suggested_categories, suggested_tags, importance_score,
       sources, input_article_ids, model_name, prompt_version, generation_status, generation_error,
       reviewer_status, reviewer_notes, generated_at, reviewed_at,
       reviewer:profiles(display_name),
       post:posts(id, status),
       cluster:story_clusters(id, title, status, importance_score, has_new_sources,
         cluster_articles(is_primary, similarity, added_at,
           article:articles(id, title, url, canonical_url, author, published_at, excerpt,
             extracted_text, image_url, source:sources(name))))`,
    )
    .eq("id", draftId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the draft: ${error.message}`);
  return data;
}

export type AdminPostFilter = "all" | "published" | "unpublished";

export async function getAdminPosts(filter: AdminPostFilter, page: number) {
  const supabase = await createClient();
  const from = (page - 1) * ADMIN_POSTS_PAGE_SIZE;
  let query = supabase
    .from("posts")
    .select(
      "id, headline, status, published_at, importance_score, editorial_draft_id, post_categories(is_primary, category:categories(name)), cluster:story_clusters(id, has_new_sources)",
      { count: "exact" },
    )
    .order("published_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + ADMIN_POSTS_PAGE_SIZE - 1);
  if (filter !== "all") query = query.eq("status", filter);

  const { data, error, count } = await query;
  if (error) throw new Error(`Could not load posts: ${error.message}`);
  return { posts: data, total: count ?? 0 };
}

export async function getPostForEdit(postId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("posts")
    .select(
      `id, headline, summary, expanded_summary, image_url, tags, importance_score, status, published_at,
       editorial_draft_id,
       post_categories(is_primary, category:categories(slug)),
       post_sources(article_id, source_name, title, url, position),
       cluster:story_clusters(id, has_new_sources,
         cluster_articles(added_at, article:articles(id, title, url, published_at, source:sources(name))))`,
    )
    .eq("id", postId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the post: ${error.message}`);
  return data;
}
