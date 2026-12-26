// Job 10: personalised ranking, 80/20 mix, seen handling, stable pagination.
// New users here pick one interest: "AI Research and Breakthroughs" (research).
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { adminRest, createFeedPost, scrollFeedToEnd, signInOnboardedUser } from "./helpers";

type Item = { id: string; headline: string; tags: string[]; categories: { slug: string }[]; seen?: boolean };
type Page_ = { items: Item[]; nextCursor: string | null };

const cards = (page: Page) => page.getByRole("list", { name: "News" }).getByRole("article");

async function wholeFeed(request: APIRequestContext) {
  const all: Item[] = [];
  let cursor: string | null = null;
  do {
    const res = await request.get(`/api/feed${cursor ? `?cursor=${cursor}` : ""}`);
    expect(res.ok()).toBe(true);
    const page: Page_ = await res.json();
    all.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return all;
}

const isInterest = (item: Item) => item.categories.some((c) => c.slug === "research");

/**
 * New user for API-level checks. Signing in lands on the feed, whose real seen
 * tracker would start marking cards as seen in the background; leave it first.
 */
async function signInAwayFromFeed(page: Page) {
  const user = await signInOnboardedUser(page);
  await page.goto("/settings");
  return user;
}

test("interests fill 4 of every 5 slots; the 5th is the best story outside them", async ({ page }) => {
  const research = await Promise.all(
    [0.1, 0.2, 0.3, 0.4, 0.5].map((h) => createFeedPost({ category: "research", hoursAgo: h, label: "interest" })),
  );
  const outsideMajor = await createFeedPost({ category: "big-tech", importance: 10, hoursAgo: 0.3, label: "major" });
  try {
    await signInAwayFromFeed(page);
    const first: Page_ = await (await page.request.get("/api/feed")).json();
    const kinds = first.items.slice(0, 10).map((i) => (isInterest(i) ? "I" : "D"));
    expect(kinds.slice(0, 5)).toEqual(["I", "I", "I", "I", "D"]);
    expect(first.items[4].id).toBe(outsideMajor.id);
    // The newest interest posts lead (other workers may add more research posts, so check order only).
    const ours = first.items.filter((i) => research.some((r) => r.id === i.id)).map((i) => i.id);
    expect(ours).toEqual(research.map((r) => r.id).filter((id) => ours.includes(id)));

    // Over the whole feed, discovery never takes more than its share of the unseen slots.
    const all = await wholeFeed(page.request);
    const firstTen = all.slice(0, 10);
    expect(firstTen.filter((i) => !isInterest(i)).length).toBeLessThanOrEqual(2);
    expect(new Set(all.map((i) => i.id)).size).toBe(all.length);
  } finally {
    await Promise.all([...research, outsideMajor].map((p) => p.cleanup()));
  }
});

test("seen posts move below unseen ones and are marked in the feed", async ({ page }) => {
  await signInAwayFromFeed(page);
  // Other tests create and delete "E2E ..." posts in parallel; compare only the rest.
  const stable = (items: Item[]) =>
    items.filter((i) => !i.headline.startsWith("E2E") && !i.tags.some((t) => t.toLowerCase() === "e2e"));
  const published: Item[] = await adminRest("posts?status=eq.published&select=id,headline,tags");
  const expectedIds = stable(published).map((p) => p.id).sort();
  // When another test deletes its post between two pages, one read can miss a story
  // (see pageOf in ranking.ts). Read again; a story that is really missing still fails.
  const completeFeed = async () => {
    let items: Item[] = [];
    await expect(async () => {
      items = stable(await wholeFeed(page.request));
      expect(items.map((i) => i.id).sort()).toEqual(expectedIds);
    }).toPass({ timeout: 15_000 });
    return items;
  };
  const before = await completeFeed();
  // The feed may have recorded a card before we left it; pick posts still unseen.
  const alreadySeen = before.filter((i) => i.seen).map((i) => i.id);
  const seenIds = before.filter((i) => !i.seen).slice(0, 3).map((i) => i.id);

  const res = await page.request.post("/api/seen", { data: { postIds: seenIds } });
  expect(await res.json()).toEqual({ recorded: 3 });
  // Recording again changes nothing.
  expect(await (await page.request.post("/api/seen", { data: { postIds: seenIds } })).json()).toEqual({ recorded: 0 });

  const after = await completeFeed(); // still every post
  const firstSeen = after.findIndex((i) => i.seen);
  expect(firstSeen).toBeGreaterThan(0);
  expect(after.slice(firstSeen).every((i) => i.seen)).toBe(true); // all seen posts at the end
  expect(after.filter((i) => i.seen).map((i) => i.id).sort()).toEqual([...alreadySeen, ...seenIds].sort());

  // The page shows where the already-seen stories start.
  await page.goto("/");
  await scrollFeedToEnd(page);
  await expect(page.getByRole("listitem", { name: "Already seen" })).toBeVisible();
});

test("cards scrolled past are recorded as seen", async ({ page }) => {
  await signInOnboardedUser(page);
  const firstHeadline = (await cards(page).first().getByRole("heading").textContent())!;
  const recorded = page.waitForResponse((r) => r.url().endsWith("/api/seen") && r.request().method() === "POST");
  // The first card is on screen; after ~1 s it is queued and sent in the next batch.
  const res = await recorded;
  expect(res.ok()).toBe(true);
  const sent: { postIds: string[] } = res.request().postDataJSON();
  expect(sent.postIds.length).toBeGreaterThan(0);

  await page.reload();
  await expect(cards(page).first()).toBeVisible();
  await expect(cards(page).first().getByRole("heading")).not.toHaveText(firstHeadline);
});

test("pages of one scroll session never repeat or shift when new posts arrive", async ({ page }) => {
  await signInAwayFromFeed(page);
  const p1: Page_ = await (await page.request.get("/api/feed")).json();
  expect(p1.nextCursor).toBeTruthy();

  const breaking = await createFeedPost({ category: "research", importance: 10, label: "breaking" });
  try {
    const p2: Page_ = await (await page.request.get(`/api/feed?cursor=${p1.nextCursor}`)).json();
    const ids = [...p1.items, ...p2.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(breaking.id); // arrives on the next refresh instead

    const fresh: Page_ = await (await page.request.get("/api/feed")).json();
    expect(fresh.items[0].id).toBe(breaking.id);
  } finally {
    await breaking.cleanup();
  }
});

test("the seen API validates its input and ignores unpublished posts", async ({ page, request }) => {
  const logged_out = await request.post("/api/seen", { data: { postIds: [] } });
  expect(logged_out.status()).toBe(401);

  await signInOnboardedUser(page);
  const api = page.request;
  expect((await api.post("/api/seen", { data: { postIds: ["not-a-uuid"] } })).status()).toBe(400);
  expect((await api.post("/api/seen", { data: { postIds: [] } })).status()).toBe(400);
  const tooMany = Array.from({ length: 51 }, () => crypto.randomUUID());
  expect((await api.post("/api/seen", { data: { postIds: tooMany } })).status()).toBe(400);
  expect(
    (await api.post("/api/seen", { headers: { "Content-Type": "text/plain" }, data: '{"postIds":[]}' })).status(),
  ).toBe(415);
  // A post that doesn't exist (or isn't published) is silently skipped.
  const res = await api.post("/api/seen", { data: { postIds: [crypto.randomUUID()] } });
  expect(await res.json()).toEqual({ recorded: 0 });
});
