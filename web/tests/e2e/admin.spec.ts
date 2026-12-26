import { expect, test, type Page } from "@playwright/test";

import { adminRest, createManualPost, createReviewFixture, signInOnboardedUser } from "./helpers";

const NOT_FOUND = "We couldn't find that";

async function expectNotFound(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: NOT_FOUND })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Admin" })).toHaveCount(0);
}

test.describe("admin access", () => {
  test("regular users get a 404 on every reviewer page", async ({ page }) => {
    const fx = await createReviewFixture();
    try {
      await signInOnboardedUser(page);
      await expectNotFound(page, "/admin");
      await expectNotFound(page, "/admin/review");
      await expectNotFound(page, `/admin/review/${fx.draftId}`);
      await expectNotFound(page, "/admin/posts");
      await expectNotFound(page, "/admin/posts/new");
      await expectNotFound(page, "/admin/posts/00000000-0000-0000-0000-000000000000/edit");
      // Settings doesn't advertise the dashboard either.
      await page.goto("/settings");
      await expect(page.getByRole("link", { name: "Review queue" })).toHaveCount(0);
    } finally {
      await fx.cleanup();
    }
  });

  test("logged-out visitors are sent to login", async ({ page }) => {
    await page.goto("/admin/review");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Freview/);
  });
});

test.describe("review queue", () => {
  let fx: Awaited<ReturnType<typeof createReviewFixture>>;
  test.beforeEach(async () => {
    fx = await createReviewFixture();
  });
  test.afterEach(async () => {
    await fx?.cleanup();
  });

  test("lists pending stories and shows sources beside the generated draft", async ({ page }) => {
    await signInOnboardedUser(page, { admin: true });
    await page.goto("/settings");
    await page.getByRole("link", { name: "Review queue" }).click();
    await expect(page).toHaveURL("/admin/review");

    const queue = page.getByRole("list", { name: "Pending stories" });
    await queue.getByRole("link", { name: fx.headline }).click();
    await expect(page).toHaveURL(`/admin/review/${fx.draftId}`);
    await expect(page.getByRole("heading", { level: 1, name: `E2E cluster ${fx.tag}` })).toBeVisible();
    await expect(page.getByText("e2e-model")).toBeVisible();
    await expect(page.getByText("e2e-v1")).toBeVisible();

    // Sources: names, links, dates, extracted text, provenance badges.
    const sources = page.getByRole("list", { name: "Source articles" });
    await expect(page.getByRole("heading", { name: "Source articles (2)" })).toBeVisible();
    const articleA = sources.getByRole("article", { name: fx.articleTitles[0] });
    await expect(articleA.getByRole("link", { name: fx.articleTitles[0] })).toHaveAttribute(
      "href",
      `https://e2e.example/${fx.tag}/a`,
    );
    await expect(articleA.getByRole("link", { name: fx.articleTitles[0] })).toHaveAttribute("target", "_blank");
    await expect(articleA.getByText(`E2E Source ${fx.tag}`)).toBeVisible();
    await expect(articleA.getByText(`Extracted text A ${fx.tag}`)).toBeVisible();
    await expect(articleA.getByText("Cited by draft")).toBeVisible();
    const articleB = sources.getByRole("article", { name: fx.articleTitles[1] });
    await expect(articleB.getByText("No text was extracted")).toBeVisible();
    await expect(articleB.getByText(`Excerpt B ${fx.tag}`)).toBeVisible();
    await expect(articleB.getByText("Cited by draft")).toHaveCount(0);

    // Fact-check warnings: a citation outside the cluster, and an invented category.
    await expect(page.getByRole("alert").filter({ hasText: fx.fabricatedUrl })).toBeVisible();
    await expect(page.getByText(/suggested categories that don't exist \(not-a-category\)/)).toBeVisible();

    // The edit form starts from the generated content.
    const form = page.getByRole("form", { name: "Edit and approve" });
    await expect(form.getByLabel("Headline")).toHaveValue(fx.headline);
    await expect(form.getByLabel("Primary category")).toHaveValue("research");
    await expect(form.getByLabel("Importance (1–10)")).toHaveValue("6");
    await expect(form.getByLabel("Tags (comma separated)")).toHaveValue("E2E, Testing");
  });

  test("edit and approve publishes the reviewer's version with its sources", async ({ page }) => {
    await signInOnboardedUser(page, { admin: true });
    await page.goto(`/admin/review/${fx.draftId}`);

    const form = page.getByRole("form", { name: "Edit and approve" });
    const edited = `Edited headline ${fx.tag}`;
    await form.getByLabel("Headline").fill(edited);
    await form.getByLabel("Primary category").selectOption("safety-risks");
    await form.getByLabel("Importance (1–10)").fill("9");
    await form.getByLabel("Reviewer notes").fill("Tightened the headline");
    await form.getByRole("button", { name: "Approve and publish" }).click();

    await expect(page).toHaveURL(/\/admin\/review\?notice=approved&post=/);
    await expect(page.getByRole("list", { name: "Pending stories" }).getByText(fx.headline)).toHaveCount(0);
    await page.getByRole("link", { name: "View the post" }).click();

    await expect(page.getByRole("heading", { level: 1, name: edited })).toBeVisible();
    const sources = page.getByRole("region", { name: "Sources" });
    await expect(sources.getByText(fx.articleTitles[0])).toBeVisible();
    await expect(sources.getByText(fx.articleTitles[1])).toBeVisible();

    const [post] = await adminRest(
      `posts?cluster_id=eq.${fx.clusterId}&select=headline,importance_score,status,post_categories(is_primary,categories(slug))`,
    );
    expect(post).toMatchObject({ headline: edited, importance_score: 9, status: "published" });
    expect(post.post_categories.find((c: { is_primary: boolean }) => c.is_primary).categories.slug).toBe("safety-risks");
    const [draft] = await adminRest(`editorial_drafts?id=eq.${fx.draftId}&select=headline,reviewer_status,reviewer_notes`);
    expect(draft).toEqual({ headline: fx.headline, reviewer_status: "approved", reviewer_notes: "Tightened the headline" });

    // The story page now shows the outcome instead of the form.
    await page.goto(`/admin/review/${fx.draftId}`);
    await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "View the published post" })).toBeVisible();
    await expect(page.getByRole("form", { name: "Edit and approve" })).toHaveCount(0);
  });

  test("invalid edits are refused, kept in the form, and publish nothing", async ({ page }) => {
    await signInOnboardedUser(page, { admin: true });
    await page.goto(`/admin/review/${fx.draftId}`);

    const form = page.getByRole("form", { name: "Edit and approve" });
    await form.getByLabel("Headline").fill("Too short");
    await form.getByLabel("Summary").fill("Only five words in here.");
    await form.getByRole("button", { name: "Approve and publish" }).click();

    await expect(form.getByText("Headline is too short")).toBeVisible();
    await expect(form.getByText("Aim for 50–70 words (20–100 allowed)")).toBeVisible();
    await expect(form.getByLabel("Headline")).toHaveValue("Too short");
    await expect(page).toHaveURL(`/admin/review/${fx.draftId}`);
    expect(await adminRest(`posts?cluster_id=eq.${fx.clusterId}&select=id`)).toEqual([]);
  });

  test("reject keeps the story out of the feed and records the reason", async ({ page }) => {
    await signInOnboardedUser(page, { admin: true });
    await page.goto(`/admin/review/${fx.draftId}`);

    await page.getByText("Reject this story…").click();
    await page.getByLabel("Reason").fill("Duplicate of an earlier story");
    await page.getByRole("button", { name: "Reject story" }).click();

    await expect(page).toHaveURL("/admin/review?notice=rejected");
    await expect(page.getByRole("list", { name: "Pending stories" }).getByText(fx.headline)).toHaveCount(0);
    await page.getByRole("link", { name: /^Rejected/ }).click();
    const rejected = page.getByRole("list", { name: "Rejected stories" }).getByRole("listitem").filter({ hasText: fx.headline });
    await expect(rejected.getByText("Duplicate of an earlier story")).toBeVisible();

    expect(await adminRest(`posts?cluster_id=eq.${fx.clusterId}&select=id`)).toEqual([]);
    const [cluster] = await adminRest(`story_clusters?id=eq.${fx.clusterId}&select=status`);
    expect(cluster.status).toBe("rejected");
  });

  test("a stale tab cannot approve a story that was already reviewed", async ({ page, context }) => {
    await signInOnboardedUser(page, { admin: true });
    await page.goto(`/admin/review/${fx.draftId}`);

    const other = await context.newPage();
    await other.goto(`/admin/review/${fx.draftId}`);
    await other.getByRole("button", { name: "Approve and publish" }).click();
    await expect(other).toHaveURL(/notice=approved/);

    await page.getByRole("button", { name: "Approve and publish" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already been reviewed" })).toBeVisible();
    expect(await adminRest(`posts?cluster_id=eq.${fx.clusterId}&select=id`)).toHaveLength(1);
  });
});

test.describe("post management", () => {
  test("admin unpublishes, republishes and edits a post", async ({ page, browser }) => {
    const post = await createManualPost();
    const readerContext = await browser.newContext();
    try {
      const reader = await readerContext.newPage();
      await signInOnboardedUser(reader);

      await signInOnboardedUser(page, { admin: true });
      await page.goto("/admin/posts?status=published");
      const row = page.getByRole("list", { name: "Posts" }).getByRole("listitem").filter({ hasText: post.headline });
      await expect(row.getByText("Published", { exact: true })).toBeVisible();

      await row.getByRole("button", { name: `Unpublish: ${post.headline}` }).click();
      await expect(row).toHaveCount(0); // gone from the "Published" filter

      await reader.goto(`/p/${post.id}`);
      await expect(reader.getByRole("heading", { name: NOT_FOUND })).toBeVisible();

      await page.goto("/admin/posts?status=unpublished");
      const hidden = page.getByRole("list", { name: "Posts" }).getByRole("listitem").filter({ hasText: post.headline });
      await hidden.getByRole("button", { name: `Publish: ${post.headline}` }).click();
      await expect(hidden).toHaveCount(0);

      await reader.goto(`/p/${post.id}`);
      await expect(reader.getByRole("heading", { level: 1, name: post.headline })).toBeVisible();

      // Edit content and categories.
      await page.goto(`/admin/posts/${post.id}/edit`);
      const form = page.getByRole("form", { name: "Edit post" });
      await expect(form.getByLabel("Headline")).toHaveValue(post.headline);
      await expect(page.getByText("E2E source title")).toBeVisible();
      const edited = `${post.headline} (edited)`;
      await form.getByLabel("Headline").fill(edited);
      await form.getByLabel("Primary category").selectOption("big-tech");
      await form.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL("/admin/posts?notice=updated");
      await expect(page.getByText("Post updated.")).toBeVisible();

      await reader.goto(`/p/${post.id}`);
      await expect(reader.getByRole("heading", { level: 1, name: edited })).toBeVisible();
      await expect(reader.getByText("Big Tech", { exact: false }).first()).toBeVisible();
    } finally {
      await readerContext.close();
      await post.cleanup();
    }
  });
});
