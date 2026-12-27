import { expect, test } from "@playwright/test";

import {
  addLateArticle,
  adminRest,
  createFailedGeneration,
  createReviewFixture,
  markPossibleDuplicate,
  signInOnboardedUser,
} from "./helpers";

// Job 9: the review dashboard shows what the pipeline knows about each story.

test("possible duplicates are flagged and linked from both stories", async ({ page }) => {
  const older = await createReviewFixture();
  const newer = await createReviewFixture();
  try {
    await markPossibleDuplicate(newer, older, 0.84);
    await signInOnboardedUser(page, { admin: true });

    await page.goto("/admin/review");
    for (const fx of [older, newer]) {
      const card = page.getByRole("listitem").filter({ hasText: fx.headline });
      await expect(card.getByText("Possible duplicate")).toBeVisible();
    }

    await page.goto(`/admin/review/${newer.draftId}`);
    const panel = page.getByRole("region", { name: /Possibly the same story as/ });
    await expect(panel).toBeVisible();
    await expect(panel.getByText("84% similar")).toBeVisible();
    await expect(panel.getByText("Pending review")).toBeVisible();
    await panel.getByRole("link", { name: older.headline }).click();

    await expect(page).toHaveURL(`/admin/review/${older.draftId}`);
    const back = page.getByRole("region", { name: /Possibly the same story as/ });
    await expect(back.getByRole("link", { name: newer.headline })).toBeVisible();

    // Publishing one updates what the other one shows.
    await page.getByRole("form", { name: "Edit and approve" }).getByRole("button", { name: "Approve and publish" }).click();
    await expect(page).toHaveURL(/notice=approved/);
    await page.goto(`/admin/review/${newer.draftId}`);
    await expect(page.getByRole("region", { name: /Possibly the same story as/ }).getByText("Published")).toBeVisible();
  } finally {
    await newer.cleanup();
    await older.cleanup();
  }
});

test("stories without the flag show no duplicate panel", async ({ page }) => {
  const fx = await createReviewFixture();
  try {
    await signInOnboardedUser(page, { admin: true });
    await page.goto(`/admin/review/${fx.draftId}`);
    await expect(page.getByRole("form", { name: "Edit and approve" })).toBeVisible();
    await expect(page.getByRole("region", { name: /Possibly the same story as/ })).toHaveCount(0);
  } finally {
    await fx.cleanup();
  }
});

test("failed generations have their own tab with the error and how to retry", async ({ page }) => {
  const failed = await createFailedGeneration();
  try {
    await signInOnboardedUser(page, { admin: true });
    await page.goto("/admin/review");
    await page.getByRole("navigation", { name: "Review status" }).getByRole("link", { name: /Failed/ }).click();

    await expect(page).toHaveURL("/admin/review?status=failed");
    const card = page.getByRole("list", { name: "Failed stories" }).getByRole("listitem").filter({ hasText: failed.title });
    await expect(card.getByText("1 failed attempt")).toBeVisible();
    await expect(card.getByText(failed.error)).toBeVisible();

    await card.getByRole("link", { name: failed.title }).click();
    await expect(page).toHaveURL(`/admin/review/${failed.draftId}`);
    await expect(page.getByText("Generation failed").first()).toBeVisible();
    await expect(page.getByText(`inshortsai generate -c ${failed.clusterId}`)).toBeVisible();
    await expect(page.getByRole("form", { name: "Edit and approve" })).toHaveCount(0);
  } finally {
    await failed.cleanup();
  }
});

test("new articles on a published story are flagged until the editor marks them seen", async ({ page }) => {
  const fx = await createReviewFixture();
  try {
    await signInOnboardedUser(page, { admin: true });
    await page.goto(`/admin/review/${fx.draftId}`);
    await page.getByRole("form", { name: "Edit and approve" }).getByRole("button", { name: "Approve and publish" }).click();
    await expect(page).toHaveURL(/notice=approved/);
    const [post] = await adminRest(`posts?cluster_id=eq.${fx.clusterId}&select=id,headline`);

    const late = await addLateArticle(fx);

    await page.goto("/admin/posts");
    const row = page.getByRole("list", { name: "Posts" }).getByRole("listitem").filter({ hasText: post.headline });
    await expect(row.getByText("New sources")).toBeVisible();
    await row.getByRole("link", { name: `Edit: ${post.headline}` }).click();

    const panel = page.getByRole("region", { name: "New articles on this story" });
    await expect(panel.getByRole("link", { name: late.title })).toBeVisible();
    await expect(panel.getByText(fx.articleTitles[0])).toHaveCount(0); // already a source
    await panel.getByRole("button", { name: "Mark as seen" }).click();

    await expect(page.getByRole("region", { name: "Other articles on this story" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark as seen" })).toHaveCount(0);
    const [cluster] = await adminRest(`story_clusters?id=eq.${fx.clusterId}&select=has_new_sources`);
    expect(cluster.has_new_sources).toBe(false);

    // The post's own sources are unchanged: provenance is what was reviewed.
    const sources = await adminRest(`post_sources?post_id=eq.${post.id}&select=title`);
    expect(sources.map((s: { title: string }) => s.title).sort()).toEqual([...fx.articleTitles].sort());

    await page.goto("/admin/posts");
    await expect(
      page.getByRole("list", { name: "Posts" }).getByRole("listitem").filter({ hasText: post.headline }).getByText("New sources"),
    ).toHaveCount(0);
  } finally {
    await fx.cleanup();
  }
});

test("regular users can't see the failed tab or duplicate data", async ({ page }) => {
  const failed = await createFailedGeneration();
  try {
    await signInOnboardedUser(page);
    await page.goto("/admin/review?status=failed");
    await expect(page.getByRole("heading", { name: "We couldn't find that" })).toBeVisible();
    await expect(page.getByText(failed.title)).toHaveCount(0);
  } finally {
    await failed.cleanup();
  }
});
