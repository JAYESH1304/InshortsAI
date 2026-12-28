// Feed, post page, bookmarks, sharing and admin sample posts.
// Relies on the 14 fictional sample posts in supabase/seed.sql (npm run db:reset).
import { expect, test, type Page } from "@playwright/test";

import { adminRest, completeOnboarding, createConfirmedUser, scrollFeedToEnd, signInOnboardedUser } from "./helpers";

const cards = (page: Page) => page.getByRole("list", { name: "News" }).getByRole("article");

async function publishedTimes(page: Page) {
  return page.getByRole("list", { name: "News" }).locator("article time").evaluateAll((els) =>
    els.map((el) => Date.parse(el.getAttribute("datetime")!)),
  );
}

test.describe("feed", () => {
  test("shows news cards and paginates to the end without duplicates", async ({ page }) => {
    await signInOnboardedUser(page);

    await expect(cards(page)).toHaveCount(10);
    const first = cards(page).first();
    await expect(first.getByRole("heading")).toBeVisible();
    await expect(first.getByRole("link", { name: /.+/ }).last()).toHaveAttribute("target", "_blank");
    await expect(first.getByRole("button", { name: "Bookmark" })).toBeVisible();
    await expect(first.getByRole("button", { name: "Share" })).toBeVisible();

    await scrollFeedToEnd(page);

    const headlines = await cards(page).getByRole("heading").allTextContents();
    expect(headlines.length).toBeGreaterThanOrEqual(14);
    expect(new Set(headlines).size).toBe(headlines.length);
  });

  test("shows exactly one story per screen and moves one story at a time", async ({ page, isMobile }) => {
    await signInOnboardedUser(page);
    const list = page.getByRole("list", { name: "News" });
    await expect(cards(page).first()).toBeVisible();

    // The index of the slide the list is snapped to, and how many slides are on screen.
    const position = () =>
      list.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const slides = [...el.children] as HTMLElement[];
        const onScreen = slides.filter((s) => {
          const r = s.getBoundingClientRect();
          return Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) > 1;
        });
        return {
          index: slides.findIndex((s) => Math.abs(s.offsetTop - el.scrollTop) < 2),
          onScreen: onScreen.length,
          pageScrolls: document.scrollingElement!.scrollHeight > window.innerHeight + 1,
        };
      });
    const expectAt = (index: number) =>
      expect.poll(position).toEqual({ index, onScreen: 1, pageScrolls: false });

    // The card fits on its screen: nothing inside it is cut off.
    const first = cards(page).first();
    await expect(first.getByRole("button", { name: "Share" })).toBeInViewport({ ratio: 1 });
    await expectAt(0);

    await list.focus();
    await page.keyboard.press("ArrowDown");
    await expectAt(1);
    await page.keyboard.press("ArrowUp");
    await expectAt(0);

    if (!isMobile) {
      await list.hover();
      await page.mouse.wheel(0, 100); // one small mouse-wheel notch still moves a whole story
      await expectAt(1);
      await page.waitForTimeout(400); // a new gesture, not the tail of the last one
      await page.mouse.wheel(0, 5000); // and a huge one moves only one
      await expectAt(2);
    }
  });

  test("category feeds are newest first", async ({ page }) => {
    await signInOnboardedUser(page);
    await page.goto("/?category=research");
    await expect(cards(page).first()).toBeVisible();
    const times = await publishedTimes(page);
    expect(times.length).toBeGreaterThan(1);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  test("API pages are disjoint and the cursor is validated", async ({ page }) => {
    await signInOnboardedUser(page);
    const p1 = await (await page.request.get("/api/feed")).json();
    expect(p1.items).toHaveLength(10);
    expect(p1.nextCursor).toBeTruthy();

    const p2 = await (await page.request.get(`/api/feed?cursor=${p1.nextCursor}`)).json();
    const ids1 = new Set(p1.items.map((i: { id: string }) => i.id));
    expect(p2.items.length).toBeGreaterThan(0);
    for (const item of p2.items) expect(ids1.has(item.id)).toBe(false);

    // A garbage cursor is ignored (first page), never a server error.
    const bad = await page.request.get("/api/feed?cursor=not-a-real-cursor");
    expect(bad.status()).toBe(200);

    const badCategory = await page.request.get("/api/feed?category=DROP%20TABLE");
    expect(badCategory.status()).toBe(400);
  });

  test("category filter shows only matching posts", async ({ page }) => {
    await signInOnboardedUser(page);

    await page.getByRole("link", { name: "AI Safety and Risks" }).click();
    await expect(page).toHaveURL("/?category=safety-risks");
    await expect(page.getByRole("link", { name: "AI Safety and Risks" })).toHaveAttribute("aria-current", "page");

    const api = await (await page.request.get("/api/feed?category=safety-risks")).json();
    expect(api.items.length).toBeGreaterThan(0);
    for (const item of api.items) {
      expect(item.categories.map((c: { slug: string }) => c.slug)).toContain("safety-risks");
    }
    await expect(cards(page)).toHaveCount(api.items.length);

    // Unknown category falls back to everything.
    await page.goto("/?category=not-a-category");
    await expect(page.getByRole("link", { name: "All", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(cards(page)).toHaveCount(10);
  });
});

test.describe("post page", () => {
  test("opening a card shows the full post with sources", async ({ page }) => {
    await signInOnboardedUser(page);
    const headline = (await cards(page).first().getByRole("heading").textContent())!;

    await cards(page).first().getByRole("heading").getByRole("link").click();
    await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(headline);

    const sources = page.getByRole("region", { name: "Sources" }).getByRole("link");
    expect(await sources.count()).toBeGreaterThan(0);
    await expect(sources.first()).toHaveAttribute("target", "_blank");
    await expect(sources.first()).toHaveAttribute("rel", "noopener noreferrer");

    await page.getByRole("link", { name: "← Back to feed" }).click();
    await expect(page).toHaveURL("/");
  });

  test("unknown or malformed post ids show not found", async ({ page }) => {
    await signInOnboardedUser(page);
    // Pages stream from a loading boundary (Cache Components), so the HTTP status
    // is already 200 when the page discovers the post is missing. Users see the
    // not-found page, and Next adds a noindex tag. We assert on what users see.
    for (const id of ["00000000-0000-0000-0000-000000000000", "not-a-uuid"]) {
      await page.goto(`/p/${id}`);
      await expect(page.getByRole("heading", { name: "We couldn't find that" })).toBeVisible();
      await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
    }
  });

  test("a shared link opens the actual post after logging in", async ({ page }) => {
    const [post] = await adminRest("posts?select=id,headline&status=eq.published&order=published_at.asc&limit=1");
    const user = await createConfirmedUser();

    await page.goto(`/p/${post.id}`);
    await expect(page).toHaveURL(`/login?next=%2Fp%2F${post.id}`);
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(user.password);
    await page.getByRole("button", { name: "Log in" }).click();
    await completeOnboarding(page, ["Big Tech Announcements"]);

    await expect(page).toHaveURL(`/p/${post.id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(post.headline);
  });
});

test.describe("bookmarks", () => {
  test("save from the feed, see it in Saved, remove it", async ({ page }) => {
    await signInOnboardedUser(page);
    await page.goto("/bookmarks");
    await expect(page.getByText("Nothing saved yet")).toBeVisible();

    await page.goto("/");
    const headline = (await cards(page).nth(1).getByRole("heading").textContent())!;
    // Find the card by headline, not position: other tests may publish posts concurrently.
    const card = cards(page).filter({ has: page.getByRole("heading", { name: headline, exact: true }) });
    // The button updates optimistically, so wait for the server before reloading.
    const saving = page.waitForResponse((r) => r.url().includes("/api/bookmarks/") && r.request().method() === "PUT");
    await card.getByRole("button", { name: "Bookmark" }).click();
    await expect(card.getByRole("button", { name: "Remove bookmark" })).toHaveAttribute("aria-pressed", "true");
    expect((await saving).ok()).toBe(true);

    // Persisted: still marked after a reload.
    await page.reload();
    await expect(card.getByRole("button", { name: "Remove bookmark" })).toBeVisible();

    await page.getByRole("link", { name: "Saved" }).click();
    const saved = page.getByRole("list", { name: "Saved stories" }).getByRole("article");
    await expect(saved).toHaveCount(1);
    await expect(saved.getByRole("heading")).toHaveText(headline);

    const removing = page.waitForResponse((r) => r.url().includes("/api/bookmarks/") && r.request().method() === "DELETE");
    await saved.getByRole("button", { name: "Remove bookmark" }).click();
    await expect(saved.getByRole("button", { name: "Bookmark" })).toBeVisible();
    expect((await removing).ok()).toBe(true);
    await page.reload();
    await expect(page.getByText("Nothing saved yet")).toBeVisible();
  });

  test("bookmark API rejects bad ids and works idempotently", async ({ page }) => {
    await signInOnboardedUser(page);
    expect((await page.request.put("/api/bookmarks/not-a-uuid")).status()).toBe(404);
    expect((await page.request.put("/api/bookmarks/00000000-0000-0000-0000-000000000000")).status()).toBe(404);

    const [post] = await adminRest("posts?select=id&status=eq.published&order=published_at.asc&limit=1");
    expect((await page.request.put(`/api/bookmarks/${post.id}`)).status()).toBe(200);
    expect((await page.request.put(`/api/bookmarks/${post.id}`)).status()).toBe(200); // twice is fine
    expect((await page.request.delete(`/api/bookmarks/${post.id}`)).status()).toBe(200);
    expect((await page.request.delete(`/api/bookmarks/${post.id}`)).status()).toBe(200);
  });

  test("logged-out API calls are rejected", async ({ request }) => {
    expect((await request.get("/api/feed", { maxRedirects: 0 })).status()).toBe(401);
    expect((await request.put("/api/bookmarks/00000000-0000-0000-0000-000000000000")).status()).toBe(401);
  });
});

test.describe("sharing", () => {
  test("copies the post link when the share sheet is unavailable", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "share", { value: undefined, configurable: true });
    });
    await signInOnboardedUser(page);

    const card = cards(page).first();
    const href = await card.getByRole("heading").getByRole("link").getAttribute("href");
    await card.getByRole("button", { name: "Share" }).click();
    await expect(card.getByText("Link copied")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(new URL(href!, page.url()).toString());
  });

  test("uses the native share sheet when available", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "share", {
        configurable: true,
        value: async (data: ShareData) => {
          (window as unknown as { __shared: ShareData }).__shared = data;
        },
      });
    });
    await signInOnboardedUser(page);

    const card = cards(page).first();
    const headline = await card.getByRole("heading").textContent();
    await card.getByRole("button", { name: "Share" }).click();
    const shared = await page.evaluate(() => (window as unknown as { __shared: ShareData }).__shared);
    expect(shared.title).toBe(headline);
    expect(shared.url).toMatch(/\/p\/[0-9a-f-]{36}$/);
  });
});

test.describe("admin sample posts", () => {
  test("regular users get a 404 for the admin page", async ({ page }) => {
    await signInOnboardedUser(page);
    await page.goto("/admin/posts/new");
    await expect(page.getByRole("heading", { name: "We couldn't find that" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "New sample post" })).toHaveCount(0);
    await page.goto("/settings");
    await expect(page.getByRole("link", { name: "Create a sample post" })).toHaveCount(0);
  });

  test("an admin can publish a sample post that appears in the feed", async ({ page }) => {
    await signInOnboardedUser(page, { admin: true });
    const headline = `E2E sample post ${Date.now()}`;

    await page.goto("/settings");
    await page.getByRole("link", { name: "Create a sample post" }).click();
    await expect(page).toHaveURL("/admin/posts/new");

    await page.getByLabel("Headline").fill(headline);
    await page.getByLabel("Summary").fill("Too short.");
    await page.getByRole("button", { name: "Publish post" }).click();
    await expect(page.getByText("Aim for 50–70 words (20–100 allowed)")).toBeVisible();
    await expect(page.getByText("Add at least one source")).toBeVisible();

    const summary = Array.from({ length: 55 }, (_, i) => `word${i}`).join(" ");
    await page.getByLabel("Headline").fill(headline);
    await page.getByLabel("Summary").fill(summary);
    await page.getByLabel("Primary category").selectOption("tools-launches");
    await page.getByLabel("Tags (comma separated)").fill("E2E, Sample");
    await page.getByLabel("Source 1 name").fill("Example News");
    await page.getByLabel("Source 1 URL").fill("https://news.example.com/e2e");
    await page.getByRole("button", { name: "Publish post" }).click();

    await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
    const postId = page.url().split("/p/")[1];
    try {
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(headline);
      await expect(page.getByText("AI Tools and Product Launches").first()).toBeVisible();

      await page.goto("/?category=tools-launches");
      await expect(cards(page).first().getByRole("heading")).toHaveText(headline);
    } finally {
      await adminRest(`posts?id=eq.${postId}`, { method: "DELETE" });
    }
  });
});
