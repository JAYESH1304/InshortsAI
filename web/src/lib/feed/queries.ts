// Feed data access. All queries run as the signed-in user, so RLS decides
// what is visible (published posts only, own bookmarks only).
//
// Two orders (Job 10):
//   - main feed: personalised ranking (ranking.ts), cut into pages from one
//     snapshot per scroll session (ranked cursor)
//   - category feed: newest first, keyset pagination (cursor)
import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/types/database";

import { decodeCursor, decodeRankedCursor, encodeCursor, encodeRankedCursor, isUuid } from "./cursor";
import { pageOf, rankFeed, type RankingCandidate } from "./ranking";
import type { CategoryRef, FeedItem, FeedPage, SourceRef } from "./types";

export const FEED_PAGE_SIZE = 10;
/** The ranked feed considers this many of the newest posts (~2 weeks at pilot volume). */
export const FEED_CANDIDATE_LIMIT = 500;
/** "Seen" history considered for ranking. */
const SEEN_HISTORY_LIMIT = 5000;
/** A scroll session's snapshot older than this starts over from the top. */
const SNAPSHOT_MAX_AGE_MS = 12 * 3_600_000;

const CARD_COLUMNS =
  "id, headline, summary, expanded_summary, image_url, tags, published_at, primary_category, categories, sources";

type CardRow = Pick<
  Tables<"post_cards">,
  | "id"
  | "headline"
  | "summary"
  | "expanded_summary"
  | "image_url"
  | "tags"
  | "published_at"
  | "primary_category"
  | "categories"
  | "sources"
>;

function toFeedItem(row: CardRow, bookmarked: Set<string>, seen?: boolean): FeedItem {
  return {
    id: row.id,
    headline: row.headline,
    summary: row.summary,
    expandedSummary: row.expanded_summary,
    imageUrl: row.image_url,
    tags: row.tags ?? [],
    publishedAt: row.published_at,
    primaryCategory: (row.primary_category as CategoryRef | null) ?? null,
    categories: (row.categories as CategoryRef[] | null) ?? [],
    sources: (row.sources as SourceRef[] | null) ?? [],
    isBookmarked: bookmarked.has(row.id),
    ...(seen !== undefined ? { seen } : {}),
  };
}

async function bookmarkedIds(postIds: string[]): Promise<Set<string>> {
  if (postIds.length === 0) return new Set();
  const supabase = await createClient();
  const { data, error } = await supabase.from("bookmarks").select("post_id").in("post_id", postIds);
  if (error) throw new Error(`Could not load bookmarks: ${error.message}`);
  return new Set(data.map((b) => b.post_id));
}

export async function getFeedPage(opts: {
  userId: string;
  categorySlug?: string | null;
  cursor?: string | null;
  limit?: number;
}): Promise<FeedPage> {
  const limit = Math.min(Math.max(opts.limit ?? FEED_PAGE_SIZE, 1), 30);
  return opts.categorySlug
    ? getCategoryPage(opts.categorySlug, opts.cursor ?? null, limit)
    : getRankedPage(opts.userId, opts.cursor ?? null, limit);
}

/** Personalised main feed. See ranking.ts for the order. */
async function getRankedPage(userId: string, rawCursor: string | null, limit: number): Promise<FeedPage> {
  const now = new Date();
  let cursor = decodeRankedCursor(rawCursor);
  const age = cursor ? now.getTime() - Date.parse(cursor.asOf) : 0;
  if (cursor && (age < -5 * 60_000 || age > SNAPSHOT_MAX_AGE_MS)) cursor = null; // stale or forged
  const asOf = cursor?.asOf ?? now.toISOString();

  const supabase = await createClient();
  const [candidates, interests, views] = await Promise.all([
    supabase
      .from("post_cards")
      .select("id, published_at, importance_score, primary_category, category_slugs")
      .eq("status", "published")
      .lte("published_at", asOf)
      .order("published_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(FEED_CANDIDATE_LIMIT),
    supabase.from("user_interests").select("category:categories(slug)").eq("user_id", userId),
    // Explicit user filter: admins can read everyone's interactions.
    supabase
      .from("user_interactions")
      .select("post_id")
      .eq("user_id", userId)
      .eq("interaction_type", "view")
      .lte("created_at", asOf)
      .order("created_at", { ascending: false })
      .limit(SEEN_HISTORY_LIMIT),
  ]);
  for (const r of [candidates, interests, views]) {
    if (r.error) throw new Error(`Could not load feed: ${r.error.message}`);
  }

  const ranked = rankFeed(
    candidates.data!.map(
      (c): RankingCandidate => ({
        id: c.id,
        publishedAt: c.published_at,
        importance: c.importance_score,
        primarySlug: (c.primary_category as CategoryRef | null)?.slug ?? null,
        categorySlugs: c.category_slugs ?? [],
      }),
    ),
    {
      interests: new Set(interests.data!.map((i) => i.category?.slug).filter((s): s is string => !!s)),
      seen: new Set(views.data!.map((v) => v.post_id)),
      now: new Date(asOf),
    },
  );

  const page = pageOf(ranked, cursor, limit);
  if (page.items.length === 0) return { items: [], nextCursor: null };

  const ids = page.items.map((p) => p.id);
  const { data: rows, error } = await supabase.from("post_cards").select(CARD_COLUMNS).in("id", ids).eq("status", "published");
  if (error) throw new Error(`Could not load feed: ${error.message}`);
  const marks = await bookmarkedIds(ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  // A post unpublished between the two queries is simply left out.
  const items = page.items.flatMap((p) => {
    const row = byId.get(p.id);
    return row ? [toFeedItem(row, marks, p.seen)] : [];
  });

  const last = page.items.at(-1)!;
  return {
    items,
    nextCursor:
      page.nextOffset === null ? null : encodeRankedCursor({ asOf, offset: page.nextOffset, lastId: last.id }),
  };
}

/** One category, newest first. */
async function getCategoryPage(categorySlug: string, rawCursor: string | null, limit: number): Promise<FeedPage> {
  const cursor = decodeCursor(rawCursor);
  const supabase = await createClient();

  let query = supabase
    .from("post_cards")
    .select(CARD_COLUMNS)
    .eq("status", "published")
    .contains("category_slugs", [categorySlug])
    .order("published_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (cursor) {
    // Values are quoted because timestamps contain PostgREST's reserved characters.
    query = query.or(
      `published_at.lt."${cursor.publishedAt}",and(published_at.eq."${cursor.publishedAt}",id.lt.${cursor.id})`,
    );
  }

  const { data, error } = await query;
  if (error) throw new Error(`Could not load feed: ${error.message}`);

  const rows = data.slice(0, limit);
  const marks = await bookmarkedIds(rows.map((r) => r.id));
  const last = rows.at(-1);

  return {
    items: rows.map((r) => toFeedItem(r, marks)),
    nextCursor:
      data.length > limit && last ? encodeCursor({ publishedAt: last.published_at, id: last.id }) : null,
  };
}

/** A single published post, or null if it doesn't exist / isn't visible. */
export async function getPost(id: string): Promise<FeedItem | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("post_cards")
    .select(CARD_COLUMNS)
    .eq("id", id)
    .eq("status", "published")
    .maybeSingle();
  if (error) throw new Error(`Could not load post: ${error.message}`);
  if (!data) return null;
  return toFeedItem(data, await bookmarkedIds([data.id]));
}

/** The signed-in user's bookmarks, most recently saved first. */
export async function getBookmarkedPosts(limit = 100): Promise<FeedItem[]> {
  const supabase = await createClient();
  const { data: marks, error } = await supabase
    .from("bookmarks")
    .select("post_id")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Could not load bookmarks: ${error.message}`);
  if (marks.length === 0) return [];

  const ids = marks.map((m) => m.post_id);
  const { data: rows, error: postsError } = await supabase
    .from("post_cards")
    .select(CARD_COLUMNS)
    .in("id", ids)
    .eq("status", "published");
  if (postsError) throw new Error(`Could not load bookmarked posts: ${postsError.message}`);

  const all = new Set(ids);
  const byId = new Map(rows.map((r) => [r.id, toFeedItem(r, all)]));
  return ids.map((id) => byId.get(id)).filter((p): p is FeedItem => Boolean(p));
}
