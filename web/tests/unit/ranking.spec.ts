import { expect, test } from "@playwright/test";

import { decodeCursor, decodeRankedCursor, encodeCursor, encodeRankedCursor } from "../../src/lib/feed/cursor";
import {
  importanceScore,
  interestMatch,
  isDiscoverySlot,
  mixPools,
  pageOf,
  RANKING,
  rankFeed,
  recencyScore,
  scorePost,
  type RankingCandidate,
} from "../../src/lib/feed/ranking";

const NOW = new Date("2026-12-21T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

let n = 0;
function post(over: Partial<RankingCandidate> & { cat?: string } = {}): RankingCandidate {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const cat = over.cat ?? "research";
  return { id, publishedAt: hoursAgo(1), importance: 5, primarySlug: cat, categorySlugs: [cat], ...over };
}

const ctx = (interests: string[], seen: string[] = []) => ({
  interests: new Set(interests),
  seen: new Set(seen),
  now: NOW,
});

test("recency halves every half-life and never exceeds 1", () => {
  expect(recencyScore(hoursAgo(0), NOW, 24)).toBe(1);
  expect(recencyScore(hoursAgo(24), NOW, 24)).toBeCloseTo(0.5);
  expect(recencyScore(hoursAgo(48), NOW, 24)).toBeCloseTo(0.25);
  expect(recencyScore(new Date(NOW.getTime() + 3_600_000).toISOString(), NOW, 24)).toBe(1); // clock skew
});

test("importance maps 1-10 onto 0-1", () => {
  expect(importanceScore(1)).toBe(0);
  expect(importanceScore(10)).toBe(1);
  expect(importanceScore(5.5)).toBeCloseTo(0.5);
  expect(importanceScore(99)).toBe(1);
});

test("primary-category interests count more than secondary ones", () => {
  const interests = new Set(["research"]);
  expect(interestMatch(post({ cat: "research" }), interests, 0.6)).toBe(1);
  expect(interestMatch(post({ primarySlug: "big-tech", categorySlugs: ["big-tech", "research"] }), interests, 0.6)).toBe(0.6);
  expect(interestMatch(post({ cat: "big-tech" }), interests, 0.6)).toBe(0);
});

test("score: fresher and more important posts rank higher within a pool", () => {
  const c = ctx(["research"]);
  const fresh = scorePost(post({ publishedAt: hoursAgo(1) }), c).score;
  const stale = scorePost(post({ publishedAt: hoursAgo(72) }), c).score;
  const major = scorePost(post({ importance: 10 }), c).score;
  const minor = scorePost(post({ importance: 2 }), c).score;
  expect(fresh).toBeGreaterThan(stale);
  expect(major).toBeGreaterThan(minor);
  expect(scorePost(post({ cat: "big-tech" }), c).pool).toBe("discovery");
});

test("every 5th slot is discovery at 20%", () => {
  const slots = Array.from({ length: 15 }, (_, i) => isDiscoverySlot(i, 0.2));
  expect(slots.map((d, i) => (d ? i + 1 : null)).filter(Boolean)).toEqual([5, 10, 15]);
  expect(Array.from({ length: 10 }, (_, i) => isDiscoverySlot(i, 0)).some(Boolean)).toBe(false);
  expect(Array.from({ length: 4 }, (_, i) => isDiscoverySlot(i, 0.5))).toEqual([false, true, false, true]);
});

test("mixing interleaves 4:1 and fills from the other pool when one runs out", () => {
  const I = (k: number) => `i${k}`;
  const D = (k: number) => `d${k}`;
  expect(mixPools([1, 2, 3, 4, 5, 6, 7, 8].map(I), [1, 2].map(D), 0.2)).toEqual([
    "i1", "i2", "i3", "i4", "d1", "i5", "i6", "i7", "i8", "d2",
  ]);
  expect(mixPools([1, 2].map(I), [1, 2, 3].map(D), 0.2)).toEqual(["i1", "i2", "d1", "d2", "d3"]);
  expect(mixPools([], [1, 2].map(D), 0.2)).toEqual(["d1", "d2"]);
  expect(mixPools([1, 2, 3, 4, 5, 6].map(I), [], 0.2)).toHaveLength(6);
});

test("feed: 80/20 by interest, best-scoring first, discovery picks the most important outside interests", () => {
  const interest = Array.from({ length: 8 }, (_, i) => post({ cat: "research", publishedAt: hoursAgo(i) }));
  const bigOutside = post({ cat: "big-tech", importance: 10, publishedAt: hoursAgo(3) });
  const smallOutside = post({ cat: "big-tech", importance: 2, publishedAt: hoursAgo(1) });

  const feed = rankFeed([smallOutside, ...interest, bigOutside], ctx(["research"]));

  expect(feed).toHaveLength(10);
  expect(feed.map((p) => p.pool)).toEqual([
    "interest", "interest", "interest", "interest", "discovery",
    "interest", "interest", "interest", "interest", "discovery",
  ]);
  expect(feed[4].id).toBe(bigOutside.id);
  expect(feed[9].id).toBe(smallOutside.id);
  expect(feed.slice(0, 4).map((p) => p.id)).toEqual(interest.slice(0, 4).map((p) => p.id)); // newest first
});

test("an important story can outrank a fresher but minor one", () => {
  const minorFresh = post({ importance: 3, publishedAt: hoursAgo(1) });
  const majorOlder = post({ importance: 10, publishedAt: hoursAgo(12) });
  const feed = rankFeed([minorFresh, majorOlder], ctx(["research"]));
  expect(feed.map((p) => p.id)).toEqual([majorOlder.id, minorFresh.id]);
});

test("seen posts go after unseen ones, newest first, flagged", () => {
  const a = post({ publishedAt: hoursAgo(1), importance: 9 });
  const b = post({ publishedAt: hoursAgo(5) });
  const c = post({ publishedAt: hoursAgo(30) });
  const d = post({ publishedAt: hoursAgo(2) });
  const feed = rankFeed([a, b, c, d], ctx(["research"], [a.id, d.id]));
  expect(feed.map((p) => p.id)).toEqual([b.id, c.id, a.id, d.id]);
  expect(feed.map((p) => p.seen)).toEqual([false, false, true, true]);
});

test("a reader with no interests gets everything, ranked; duplicates are dropped", () => {
  const a = post({ cat: "big-tech" });
  const feed = rankFeed([a, a, post({ cat: "research" })], ctx([]));
  expect(feed).toHaveLength(2);
  expect(new Set(feed.map((p) => p.pool))).toEqual(new Set(["discovery"]));
});

test("ranking is deterministic for ties", () => {
  const same = { publishedAt: hoursAgo(2), importance: 5 };
  const posts = [post(same), post(same), post(same)];
  const first = rankFeed(posts, ctx(["research"])).map((p) => p.id);
  expect(rankFeed([...posts].reverse(), ctx(["research"])).map((p) => p.id)).toEqual(first);
});

test("the discovery share is configurable", () => {
  const posts = [...Array.from({ length: 4 }, () => post({ cat: "research" })), ...Array.from({ length: 4 }, () => post({ cat: "big-tech" }))];
  const half = rankFeed(posts, ctx(["research"]), { ...RANKING, discoveryShare: 0.5 });
  expect(half.map((p) => p.pool)).toEqual(Array.from({ length: 8 }, (_, i) => (i % 2 ? "discovery" : "interest")));
  const none = rankFeed(posts, ctx(["research"]), { ...RANKING, discoveryShare: 0 });
  expect(none.map((p) => p.pool).slice(0, 4)).toEqual(["interest", "interest", "interest", "interest"]);
});

test("pages continue after the last post shown, without overlap or gaps", () => {
  const ranked = Array.from({ length: 25 }, (_, i) => ({ id: `p${i}` }));
  const p1 = pageOf(ranked, null, 10);
  const p2 = pageOf(ranked, { lastId: p1.items.at(-1)!.id, offset: p1.nextOffset! }, 10);
  const p3 = pageOf(ranked, { lastId: p2.items.at(-1)!.id, offset: p2.nextOffset! }, 10);
  expect([...p1.items, ...p2.items, ...p3.items].map((p) => p.id)).toEqual(ranked.map((p) => p.id));
  expect(p3.nextOffset).toBeNull();

  // The last post shown disappeared (unpublished): the next one moved into its place.
  const withoutP9 = ranked.filter((p) => p.id !== "p9");
  expect(pageOf(withoutP9, { lastId: "p9", offset: 10 }, 3).items.map((p) => p.id)).toEqual(["p10", "p11", "p12"]);
  // A post before it disappeared: still continue right after the last one shown.
  const withoutP3 = ranked.filter((p) => p.id !== "p3");
  expect(pageOf(withoutP3, { lastId: "p9", offset: 10 }, 2).items.map((p) => p.id)).toEqual(["p10", "p11"]);
  expect(pageOf([], null, 10)).toEqual({ items: [], nextOffset: null });
});

test("ranked cursors round-trip and reject anything malformed", () => {
  const c = { asOf: "2026-12-21T12:00:00.123Z", offset: 10, lastId: "0d74bd27-6092-45e8-b5da-7ab93c9abe70" };
  const raw = encodeRankedCursor(c);
  expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(decodeRankedCursor(raw)).toEqual(c);
  // The two cursor kinds never decode as each other.
  expect(decodeCursor(raw)).toBeNull();
  expect(decodeRankedCursor(encodeCursor({ publishedAt: c.asOf, id: c.lastId }))).toBeNull();
  for (const bad of [
    { ...c, offset: -1 },
    { ...c, offset: 1.5 },
    { ...c, offset: 99_999 },
    { ...c, asOf: "yesterday" },
    { ...c, lastId: "x" },
  ]) {
    expect(decodeRankedCursor(encodeRankedCursor(bad))).toBeNull();
  }
  expect(decodeRankedCursor("garbage")).toBeNull();
});
