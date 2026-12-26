// Security headers and access rules, checked on the production build.
import { expect, test, type Page } from "@playwright/test";

import { createReviewFixture, signInOnboardedUser } from "./helpers";

/** Collects everything the Content-Security-Policy blocks, on every page visited. */
async function recordCspViolations(page: Page) {
  const violations: string[] = [];
  await page.exposeFunction("reportCsp", (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { reportCsp: (v: string) => void }).reportCsp(
        `${location.pathname}: ${e.effectiveDirective} blocked ${e.blockedURI}`,
      );
    });
  });
  return violations;
}

test("pages, API routes and redirects carry the security headers", async ({ request }) => {
  for (const path of ["/login", "/api/health", "/api/feed", "/"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    const headers = res.headers();
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(headers["content-security-policy"], path).not.toContain("unsafe-eval");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(headers["x-robots-tag"], path).toBe("noindex, nofollow");
    expect(headers["x-powered-by"], path).toBeUndefined();
  }
});

test("the content policy blocks nothing the app needs", async ({ page }) => {
  const violations = await recordCspViolations(page);
  const fx = await createReviewFixture();
  try {
    await page.goto("/login");
    await expect(page.getByRole("button", { name: /log in|sign in/i })).toBeVisible();

    await signInOnboardedUser(page, { admin: true });
    const card = page.getByRole("list", { name: "News" }).getByRole("article").first();
    await card.getByRole("button", { name: "Bookmark" }).click();
    await expect(card.getByRole("button", { name: /bookmark/i })).toHaveAttribute("aria-pressed", "true");

    const post = await card.getByRole("link").first().getAttribute("href");
    for (const path of [post!, "/bookmarks", "/settings", "/admin/review", `/admin/review/${fx.draftId}`, "/admin/posts"]) {
      await page.goto(path);
      await expect(page.getByRole("heading").first()).toBeVisible();
    }
    expect(violations).toEqual([]);

    // Proof that the recorder works: a script from another site is blocked and reported.
    await page.evaluate(() => {
      const script = document.createElement("script");
      script.src = "https://evil.example/x.js";
      document.head.append(script);
    });
    await expect.poll(() => violations.join()).toContain("script-src-elem blocked https://evil.example/x.js");
  } finally {
    await fx.cleanup();
  }
});

test("logged-out visitors reach no data through the API routes", async ({ request }) => {
  const id = "00000000-0000-0000-0000-000000000000";
  const responses = await Promise.all([
    request.get("/api/feed"),
    request.post("/api/seen", { data: { postIds: [id] } }),
    request.put(`/api/bookmarks/${id}`),
    request.delete(`/api/bookmarks/${id}`),
  ]);
  expect(responses.map((r) => r.status())).toEqual([401, 401, 401, 401]);
});
