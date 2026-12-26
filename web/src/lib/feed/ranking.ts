// Personalised feed ranking (Job 10). Pure functions, no I/O: given candidate
// posts and what we know about the reader, return the feed order. Unit-tested in
// tests/unit/ranking.spec.ts. To change how the feed behaves, change RANKING
// (or pass another config); the data fetching in queries.ts does not care.
//
// 1. Score every post:
//      interest posts:  recency, importance, and how well it matches the reader's
//                       interests (primary category counts more than a secondary one)
//      discovery posts: recency and importance only (none of its categories match)
// 2. Unseen posts first. Interest and discovery posts are interleaved so that
//    about DISCOVERY_SHARE of slots (1 in 5) go to discovery; when one kind runs
//    out, the other fills in.
// 3. Posts the reader has already seen follow, newest first.

export type RankingCandidate = {
  id: string;
  publishedAt: string; // ISO timestamp
  importance: number; // 1-10
  primarySlug: string | null;
  categorySlugs: string[];
};

export type RankingContext = {
  /** Category slugs the reader chose. */
  interests: ReadonlySet<string>;
  /** Post ids the reader has already seen. */
  seen: ReadonlySet<string>;
  /** The moment the feed is ranked for (keeps recency stable while paginating). */
  now: Date;
};

export type RankingConfig = {
  /** A post's freshness halves every this many hours. */
  halfLifeHours: number;
  /** Share of feed slots for posts outside the reader's interests (0-1). */
  discoveryShare: number;
  /** Interest match when only a secondary category matches (primary match = 1). */
  secondaryMatch: number;
  /** Weights for interest posts: recency + importance + match = 1. */
  interestWeights: { recency: number; importance: number; match: number };
  /** Weights for discovery posts: recency + importance = 1. */
  discoveryWeights: { recency: number; importance: number };
};

export const RANKING: RankingConfig = {
  halfLifeHours: 24,
  discoveryShare: 0.2,
  secondaryMatch: 0.6,
  interestWeights: { recency: 0.45, importance: 0.35, match: 0.2 },
  // Outside your interests, only important stories should make it in.
  discoveryWeights: { recency: 0.5, importance: 0.5 },
};

export type Pool = "interest" | "discovery";

export type RankedPost = {
  id: string;
  pool: Pool;
  seen: boolean;
  score: number;
};

const HOUR = 3_600_000;

/** 1 for a post published at `now`, 0.5 after one half-life, ... Future posts count as new. */
export function recencyScore(publishedAt: string, now: Date, halfLifeHours: number): number {
  const ageHours = Math.max(0, (now.getTime() - Date.parse(publishedAt)) / HOUR);
  return Math.pow(0.5, ageHours / halfLifeHours);
}

/** Importance 1-10 mapped to 0-1. */
export function importanceScore(importance: number): number {
  return Math.min(1, Math.max(0, (importance - 1) / 9));
}

/** 1 if the primary category is an interest, `secondary` if another one is, else 0. */
export function interestMatch(post: RankingCandidate, interests: ReadonlySet<string>, secondary: number): number {
  if (post.primarySlug && interests.has(post.primarySlug)) return 1;
  return post.categorySlugs.some((s) => interests.has(s)) ? secondary : 0;
}

export function scorePost(
  post: RankingCandidate,
  ctx: RankingContext,
  config: RankingConfig = RANKING,
): { pool: Pool; score: number } {
  const recency = recencyScore(post.publishedAt, ctx.now, config.halfLifeHours);
  const importance = importanceScore(post.importance);
  const match = interestMatch(post, ctx.interests, config.secondaryMatch);
  if (match > 0) {
    const w = config.interestWeights;
    return { pool: "interest", score: w.recency * recency + w.importance * importance + w.match * match };
  }
  const w = config.discoveryWeights;
  return { pool: "discovery", score: w.recency * recency + w.importance * importance };
}

/** True if slot `index` (0-based) of the feed belongs to discovery: slots 5, 10, 15... at 20%. */
export function isDiscoverySlot(index: number, share: number): boolean {
  return Math.floor((index + 1) * share + 1e-9) > Math.floor(index * share + 1e-9);
}

/** Interleave two ranked lists by the discovery share, falling back to whichever has posts left. */
export function mixPools<T>(interest: readonly T[], discovery: readonly T[], share: number): T[] {
  const out: T[] = [];
  let i = 0;
  let d = 0;
  while (i < interest.length || d < discovery.length) {
    const wantDiscovery = isDiscoverySlot(out.length, share);
    if ((wantDiscovery && d < discovery.length) || i >= interest.length) out.push(discovery[d++]);
    else out.push(interest[i++]);
  }
  return out;
}

const byScore = (a: RankedPost & { publishedAt: string }, b: RankedPost & { publishedAt: string }) =>
  b.score - a.score || b.publishedAt.localeCompare(a.publishedAt) || b.id.localeCompare(a.id);

const byNewest = (a: { publishedAt: string; id: string }, b: { publishedAt: string; id: string }) =>
  b.publishedAt.localeCompare(a.publishedAt) || b.id.localeCompare(a.id);

/** The whole feed, in order. Each post appears exactly once. */
export function rankFeed(
  candidates: readonly RankingCandidate[],
  ctx: RankingContext,
  config: RankingConfig = RANKING,
): RankedPost[] {
  const unique = [...new Map(candidates.map((c) => [c.id, c])).values()];
  const scored = unique.map((c) => ({
    id: c.id,
    publishedAt: c.publishedAt,
    seen: ctx.seen.has(c.id),
    ...scorePost(c, ctx, config),
  }));

  const unseen = scored.filter((p) => !p.seen);
  const interest = unseen.filter((p) => p.pool === "interest").sort(byScore);
  const discovery = unseen.filter((p) => p.pool === "discovery").sort(byScore);
  const seen = scored.filter((p) => p.seen).sort(byNewest);

  return [...mixPools(interest, discovery, config.discoveryShare), ...seen].map(({ id, pool, seen, score }) => ({
    id,
    pool,
    seen,
    score,
  }));
}

/**
 * The page after `lastId` (the last post the reader got). If that post has dropped out
 * of the feed (e.g. it was unpublished), the rest moved up one place, so continue at
 * `offset - 1`.
 *
 * Known limit: if an EARLIER post is removed mid-scroll, the 80/20 slots after it shift
 * and one post can be missed until the reader refreshes.
 */
export function pageOf<T extends { id: string }>(
  ranked: readonly T[],
  position: { lastId: string; offset: number } | null,
  limit: number,
): { items: T[]; nextOffset: number | null } {
  let start = 0;
  if (position) {
    const index = ranked.findIndex((p) => p.id === position.lastId);
    start = index >= 0 ? index + 1 : Math.min(Math.max(position.offset - 1, 0), ranked.length);
  }
  const items = ranked.slice(start, start + limit);
  const end = start + items.length;
  return { items, nextOffset: end < ranked.length ? end : null };
}
