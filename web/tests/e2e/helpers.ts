import { expect, type Page } from "@playwright/test";

export const PASSWORD = "Testing123";

/**
 * Whether this run tests the email flows. Set by playwright.config.ts from
 * NEXT_PUBLIC_EMAIL_AUTH; "on" also needs enable_confirmations = true in
 * supabase/config.jsonc (then restart Supabase).
 */
export const emailAuthOn = process.env.NEXT_PUBLIC_EMAIL_AUTH === "on";

export function uniqueEmail(tag: string) {
  return `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/** Create a user directly (email already confirmed) via the local Auth admin API. */
export async function createConfirmedUser(opts: { email?: string; name?: string; unconfirmed?: boolean } = {}) {
  const email = opts.email ?? uniqueEmail("user");
  const key = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!;
  const res = await fetch(`${process.env.E2E_SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: PASSWORD,
      email_confirm: !opts.unconfirmed,
      user_metadata: { display_name: opts.name ?? "Test User" },
    }),
  });
  if (!res.ok) throw new Error(`createConfirmedUser failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { id: string };
  return { id: body.id, email, password: PASSWORD, name: opts.name ?? "Test User" };
}

/** Service-role REST call against LOCAL Supabase (bypasses RLS). Test setup/cleanup only. */
export async function adminRest(path: string, init: RequestInit = {}) {
  const key = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY!;
  const res = await fetch(`${process.env.E2E_SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`adminRest ${path} failed: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

export async function makeAdmin(userId: string) {
  await adminRest(`profiles?id=eq.${userId}`, { method: "PATCH", body: JSON.stringify({ role: "admin" }) });
}

/** A confirmed user who has finished onboarding and is logged in on `page`. */
export async function signInOnboardedUser(page: Page, opts: { name?: string; admin?: boolean } = {}) {
  const user = await createConfirmedUser({ name: opts.name });
  if (opts.admin) await makeAdmin(user.id);
  await login(page, user.email);
  await completeOnboarding(page, ["AI Research and Breakthroughs"]);
  await expect(page).toHaveURL("/");
  return user;
}

/**
 * Wait for an email to `to` whose subject contains `subject`, and return the
 * /auth/confirm link from it, rewritten to the test server's origin (Supabase
 * builds links from site_url, which is the dev port).
 */
export async function getAuthEmailLink(page: Page, to: string, subject: string): Promise<string> {
  const mailpit = process.env.E2E_MAILPIT_URL!;
  const query = encodeURIComponent(`to:"${to}" subject:"${subject}"`);
  let html: string | undefined;

  await expect
    .poll(
      async () => {
        const list = await fetch(`${mailpit}/api/v1/search?query=${query}`).then((r) => r.json());
        const id = list.messages?.[0]?.ID;
        if (!id) return false;
        const msg = await fetch(`${mailpit}/api/v1/message/${id}`).then((r) => r.json());
        html = msg.HTML as string;
        return true;
      },
      { message: `email "${subject}" to ${to}`, timeout: 20_000 },
    )
    .toBe(true);

  const href = html!.match(/href="([^"]*\/auth\/confirm[^"]*)"/)?.[1];
  if (!href) throw new Error(`No /auth/confirm link in email "${subject}" to ${to}`);
  const link = new URL(href.replaceAll("&amp;", "&"));
  const base = new URL(page.url() === "about:blank" ? "http://localhost:3100" : page.url());
  link.protocol = base.protocol;
  link.host = base.host;
  return link.toString();
}

export async function login(page: Page, email: string, password = PASSWORD, path = "/login") {
  await page.goto(path);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

/** On /onboarding: pick the given categories and continue. */
export async function completeOnboarding(page: Page, categories: string[]) {
  await expect(page).toHaveURL(/\/onboarding/);
  for (const name of categories) {
    await page.getByRole("checkbox", { name: new RegExp(name) }).check();
  }
  await page.getByRole("button", { name: "Continue" }).click();
}

export async function logout(page: Page) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login\?notice=signed-out/);
}

function uniqueTag() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const FIXTURE_SUMMARY =
  "A fictional end-to-end test story about a made-up model release. It exists only so the reviewer dashboard tests have something to read, edit, approve and reject, and it is deleted when the test finishes.";

/**
 * A pending story for the reviewer dashboard: one source, two articles (the
 * second without extracted text), a cluster, and a generated draft that cites
 * one real article plus one URL outside the cluster. Unique per call, so the
 * desktop and mobile projects never share data. Call cleanup() afterwards.
 */
export async function createReviewFixture() {
  const tag = uniqueTag();
  const [source] = await adminRest("sources", {
    method: "POST",
    body: JSON.stringify({ slug: `e2e-${tag}`, name: `E2E Source ${tag}`, source_type: "rss", is_active: false }),
  });
  const urlA = `https://e2e.example/${tag}/a`;
  const urlB = `https://e2e.example/${tag}/b`;
  const [articleA, articleB] = await adminRest("articles", {
    method: "POST",
    body: JSON.stringify([
      {
        source_id: source.id, url: urlA, canonical_url: urlA, title: `E2E article A ${tag}`, author: "E2E Author",
        published_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
        extracted_text: `Extracted text A ${tag}. The model was released with a permissive licence.`,
        excerpt: null, status: "clustered",
      },
      {
        source_id: source.id, url: urlB, canonical_url: urlB, title: `E2E article B ${tag}`, author: null,
        published_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
        extracted_text: null, excerpt: `Excerpt B ${tag}`, status: "clustered",
      },
    ]),
  });
  const [cluster] = await adminRest("story_clusters", {
    method: "POST",
    body: JSON.stringify({ title: `E2E cluster ${tag}`, status: "pending_review", importance_score: 6 }),
  });
  await adminRest("cluster_articles", {
    method: "POST",
    body: JSON.stringify([
      { cluster_id: cluster.id, article_id: articleA.id, is_primary: true, similarity: 1 },
      { cluster_id: cluster.id, article_id: articleB.id, is_primary: false, similarity: 0.9 },
    ]),
  });
  const headline = `E2E draft headline ${tag}`;
  const [draft] = await adminRest("editorial_drafts", {
    method: "POST",
    body: JSON.stringify({
      cluster_id: cluster.id,
      headline,
      summary: FIXTURE_SUMMARY,
      expanded_summary: `Expanded ${tag}`,
      suggested_categories: ["research", "not-a-category"],
      suggested_tags: ["E2E", "Testing"],
      importance_score: 6,
      sources: [
        { article_id: articleA.id, url: urlA },
        { article_id: null, url: `https://fabricated.example/${tag}` },
      ],
      input_article_ids: [articleA.id, articleB.id],
      model_name: "e2e-model",
      prompt_version: "e2e-v1",
      generation_status: "completed",
    }),
  });

  return {
    tag,
    headline,
    draftId: draft.id as string,
    clusterId: cluster.id as string,
    articleTitles: [articleA.title as string, articleB.title as string],
    articleIds: [articleA.id as string, articleB.id as string],
    sourceId: source.id as string,
    fabricatedUrl: `https://fabricated.example/${tag}`,
    async cleanup() {
      await adminRest(`posts?cluster_id=eq.${cluster.id}`, { method: "DELETE" });
      await adminRest(`story_clusters?id=eq.${cluster.id}`, { method: "DELETE" }); // cascades drafts + mapping
      await adminRest(`articles?source_id=eq.${source.id}`, { method: "DELETE" });
      await adminRest(`sources?id=eq.${source.id}`, { method: "DELETE" });
    },
  };
}

/** Record (as the clustering job does for uncertain matches) that `newer` may be the same story as `older`. */
export async function markPossibleDuplicate(
  newer: { articleIds: string[] },
  older: { clusterId: string },
  similarity = 0.84,
) {
  await adminRest(`articles?id=eq.${newer.articleIds[0]}`, {
    method: "PATCH",
    body: JSON.stringify({
      metadata: { clustering: { decision: "uncertain", semantic: similarity, possible_duplicate_of: older.clusterId } },
    }),
  });
}

/** Another article joining a fixture's story after its draft was generated (as clustering does). */
export async function addLateArticle(fx: { tag: string; clusterId: string; sourceId: string }) {
  const url = `https://e2e.example/${fx.tag}/late`;
  const [article] = await adminRest("articles", {
    method: "POST",
    body: JSON.stringify({
      source_id: fx.sourceId, url, canonical_url: url, title: `E2E late article ${fx.tag}`,
      published_at: new Date().toISOString(), extracted_text: "Late coverage.", status: "clustered",
    }),
  });
  await adminRest("cluster_articles", {
    method: "POST",
    body: JSON.stringify({ cluster_id: fx.clusterId, article_id: article.id, is_primary: false, similarity: 0.9 }),
  });
  await adminRest(`story_clusters?id=eq.${fx.clusterId}`, {
    method: "PATCH",
    body: JSON.stringify({ has_new_sources: true }),
  });
  return { title: article.title as string };
}

/** A story whose draft generation failed (as the generation job records it). */
export async function createFailedGeneration() {
  const tag = uniqueTag();
  const [source] = await adminRest("sources", {
    method: "POST",
    body: JSON.stringify({ slug: `e2e-${tag}`, name: `E2E Source ${tag}`, source_type: "rss", is_active: false }),
  });
  const url = `https://e2e.example/${tag}/failed`;
  const [article] = await adminRest("articles", {
    method: "POST",
    body: JSON.stringify({ source_id: source.id, url, canonical_url: url, title: `E2E failed ${tag}`, status: "clustered" }),
  });
  const title = `E2E failed story ${tag}`;
  const [cluster] = await adminRest("story_clusters", {
    method: "POST",
    body: JSON.stringify({ title, status: "generation_failed", last_article_at: new Date().toISOString() }),
  });
  await adminRest("cluster_articles", {
    method: "POST",
    body: JSON.stringify({ cluster_id: cluster.id, article_id: article.id, is_primary: true, similarity: 1 }),
  });
  const error = `invalid output after 2 attempt(s): summary has 12 words ${tag}`;
  const [draft] = await adminRest("editorial_drafts", {
    method: "POST",
    body: JSON.stringify({
      cluster_id: cluster.id, input_article_ids: [article.id], model_name: "e2e-model", prompt_version: "e2e-v1",
      generation_status: "failed", generation_error: error,
    }),
  });
  return {
    title,
    error,
    clusterId: cluster.id as string,
    draftId: draft.id as string,
    async cleanup() {
      await adminRest(`story_clusters?id=eq.${cluster.id}`, { method: "DELETE" });
      await adminRest(`articles?source_id=eq.${source.id}`, { method: "DELETE" });
      await adminRest(`sources?id=eq.${source.id}`, { method: "DELETE" });
    },
  };
}

/** A published, manually created post (no draft), inserted with the service role. */
export async function createManualPost() {
  const tag = uniqueTag();
  const headline = `E2E manual post ${tag}`;
  const [post] = await adminRest("posts", {
    method: "POST",
    body: JSON.stringify({ headline, summary: FIXTURE_SUMMARY, tags: ["E2E"], importance_score: 5 }),
  });
  const [category] = await adminRest("categories?slug=eq.research&select=id");
  await adminRest("post_categories", {
    method: "POST",
    body: JSON.stringify({ post_id: post.id, category_id: category.id, is_primary: true }),
  });
  await adminRest("post_sources", {
    method: "POST",
    body: JSON.stringify({ post_id: post.id, source_name: "E2E Source", title: "E2E source title", url: `https://e2e.example/${tag}` }),
  });
  return {
    id: post.id as string,
    headline,
    async cleanup() {
      await adminRest(`posts?id=eq.${post.id}`, { method: "DELETE" });
    },
  };
}

/** A published post with a chosen category, importance and age (service role). */
export async function createFeedPost(opts: { category: string; importance?: number; hoursAgo?: number; label?: string }) {
  const tag = uniqueTag();
  const headline = `E2E ${opts.label ?? "feed"} post ${tag}`;
  const [post] = await adminRest("posts", {
    method: "POST",
    body: JSON.stringify({
      headline,
      summary: FIXTURE_SUMMARY,
      tags: ["E2E"],
      importance_score: opts.importance ?? 5,
      published_at: new Date(Date.now() - (opts.hoursAgo ?? 0) * 3_600_000).toISOString(),
    }),
  });
  const [category] = await adminRest(`categories?slug=eq.${opts.category}&select=id`);
  await adminRest("post_categories", {
    method: "POST",
    body: JSON.stringify({ post_id: post.id, category_id: category.id, is_primary: true }),
  });
  await adminRest("post_sources", {
    method: "POST",
    body: JSON.stringify({ post_id: post.id, source_name: "E2E Source", title: headline, url: `https://e2e.example/${tag}` }),
  });
  return { id: post.id as string, headline, cleanup: () => adminRest(`posts?id=eq.${post.id}`, { method: "DELETE" }) };
}

/**
 * Jump to the end of the feed until it reports the end (each jump also makes the list
 * load the next page). The feed scrolls inside its own list, one story per screen.
 */
export async function scrollFeedToEnd(page: Page) {
  const list = page.getByRole("list", { name: "News" });
  const end = page.getByText("You're all caught up.");
  await expect(async () => {
    await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(end).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}
