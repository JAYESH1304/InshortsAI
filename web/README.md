# web: InshortsAI Next.js app

The user-facing app (feed, auth, bookmarks) and the admin reviewer dashboard.
See the [root README](../README.md) for setup.

```bash
cp .env.example .env.local   # then fill in values
npm install
npm run dev                  # http://localhost:3000
npm run lint
npm run typecheck
npm run build
npx playwright install chromium   # once
npm test                          # unit + e2e (local Supabase must be running)
```

## Auth at a glance

- `src/proxy.ts` refreshes the Supabase session on every request and redirects
  logged-out visitors to `/login?next=<page>`. These are optimistic checks only.
- `src/lib/auth/dal.ts` (`requireUser`, `requireOnboardedUser`) is the real check,
  called by every protected page and server action.
- `src/lib/auth/paths.ts` defines public pages and `safeNextPath` (blocks open redirects).
- Auth emails are off by default (`src/lib/auth/email-auth.ts`, `NEXT_PUBLIC_EMAIL_AUTH`).
  Signing up logs people in straight away, and "Forgot password?" is hidden; passwords are
  changed in Settings. When on, email links go to `/auth/confirm` (token_hash flow), so they
  work in any browser. The email tests only run with `NEXT_PUBLIC_EMAIL_AUTH=on npm test` and
  Supabase confirmations on.
- Server Actions live in `src/app/(auth)/actions.ts` and `src/app/(app)/actions.ts`.
- With Cache Components on, anything reading the session must sit under a
  `<Suspense>` boundary (`loading.tsx`). `lib/supabase/server.ts` calls
  `connection()` so Supabase work never runs during prerendering.

## Feed at a glance (Job 4)

- `/` is the feed: personalised ranking (see below), a category filter (`?category=<slug>`,
  newest first) and infinite scroll ("Load more" works as a fallback).
- The feed shows **one story per screen**, like a reel. The list scrolls inside its own
  box with CSS scroll snapping (`snap-mandatory`, `snap-always`), so a swipe moves exactly one
  story. A mouse-wheel or trackpad gesture also moves one story (a small handler in
  `feed-list.tsx`), as do the arrow keys and Page Down. The image takes whatever
  height is left. On short screens (under 740px tall) the headline is smaller, the summary
  is cut to 6 lines and tags are hidden; the post page always shows everything. "Already
  seen" and the end of the feed are slides of their own. `/bookmarks` stays a normal list.
- `/p/<id>` is the post page and the link people share. It needs login. After signing in,
  the reader returns to the same post.
- `/bookmarks` lists saved posts.
- `/admin/posts/new` (admins only, otherwise 404) creates a published sample post. It
  is a stopgap until the reviewer dashboard in Job 5.
- `GET /api/feed?category=&cursor=` returns `{ items, nextCursor }`. The cursor is opaque:
  - on a category feed it's a keyset over `(published_at, id)`;
  - on the main feed it's a ranking snapshot (see below).

  Either way, new posts never shift pages.
- `POST /api/seen {"postIds": [...]}` (1–50 ids, JSON only) records that the reader saw those
  posts. One `view` interaction is stored per user and post; repeats and unpublished posts are
  ignored.
- `PUT|DELETE /api/bookmarks/<postId>` saves or removes a bookmark. Both are idempotent;
  logged out returns 401, an unknown or unpublished post returns 404.
- All data comes from the `post_cards` view (security invoker, so RLS applies). Code is
  in `src/lib/feed/`.
- Unknown post ids show the not-found page with `noindex`. Because the page streams,
  the HTTP status is 200, not 404 (expected behaviour with Cache Components).
- Images are plain lazy `<img>` tags (publisher domains vary). A missing or broken
  image falls back to a category gradient.

## Personalised ranking (Job 10)

The code is in `src/lib/feed/ranking.ts`: pure functions, unit-tested in
`tests/unit/ranking.spec.ts`. Tuning is the `RANKING` object.

1. **Candidates:** the 500 newest published posts (about two weeks at pilot volume). Older
   posts are still in the category feeds.
2. **Score.** A post matches the reader if any of its categories is one of their interests. A
   primary-category match counts 1, a secondary one 0.6.
   - Matching posts: `0.45·recency + 0.35·importance + 0.20·match`.
   - Other posts (discovery): `0.5·recency + 0.5·importance`. Only important stories make it in.
   - Recency halves every 24 h. Importance 1–10 maps to 0–1.
3. **80/20 mix:** slots 5, 10, 15… go to the best-scoring discovery post, and the rest to the
   best matching posts. If either kind runs out, the other fills in.
4. **Seen posts:**
   - A card counts as seen after 60% of it has been on screen for 1 s (`seen-tracker.ts`).
     Opening a post page counts too.
   - On the next ranking, seen posts move after all unseen ones, newest first, below an
     "Already seen" divider.
5. **Stable pagination:** the first page fixes a snapshot time (`asOf`), and the cursor
   carries it. Every later page is cut from the same ranking: the same posts, the same seen
   set, and recency measured at `asOf`. So pages don't overlap or skip when new posts
   are published or cards are marked seen while scrolling. New posts appear on refresh.
   One limit: if a post is unpublished while someone is mid-scroll, they can miss one other
   post until they refresh.
   Snapshots older than 12 h restart from the top.

**Duplicates.** The same post never appears twice: the ranking is a permutation, the cursor
continues after the last post shown, and the list also de-duplicates on the client. Duplicate
*stories* are handled before publishing: clustering merges them (Job 7), and reviewers see
possible duplicates (Job 9).

## Reviewer dashboard (Job 5)

Admins only. Non-admins get the normal 404 on every `/admin` URL; logged-out visitors are sent to login.
Make yourself an admin with the SQL in [docs/database.md](../docs/database.md#making-someone-an-admin).
Links are on the Settings page.

- `/admin/review` lists pending stories (most important first), with Approved and Rejected tabs.
- `/admin/review/<draftId>` shows the source articles on the left (source, link, date, author,
  extracted text) and the generated draft as an editable form on the right; on phones they stack.
  Labels show which articles were sent to the model, which the draft cites, and which joined
  the cluster after generation. Warnings flag citations that aren't cluster articles and
  categories the model made up. **Approve and publish** publishes exactly what is in the form;
  **Reject** (behind a disclosure) takes an optional reason.
- `/admin/posts` lists all posts with Published/Unpublished filters, **Edit** and
  **Unpublish/Publish**. Unpublished posts disappear from the feed, shared links and Saved.
- `/admin/posts/<id>/edit` edits content and categories (sources are read-only provenance).
- `/admin/posts/new` publishes a hand-written sample post without review.

Code: `src/app/(admin)/`, `src/components/admin/`, `src/lib/admin/` (queries, form parsing,
pure review helpers). Every server action re-checks admin, and RLS enforces it again in the database.

## Errors, headers and deployment (Job 11)

- `error.tsx` in each route group shows "Something went wrong" with **Try again**, inside the normal
  page header. `global-error.tsx` covers the root layout. Readers see a reference number, never the
  error text; the same number (`digest`) is in the server log.
- `next.config.ts` sets the security headers, including the Content-Security-Policy. If you add a
  script, font or API from another site, it is blocked until you allow it there.
  `tests/e2e/security.spec.ts` fails if the policy blocks something the app uses.
- `X-Robots-Tag: noindex` keeps the pilot out of search results.
- `src/lib/deploy-env.ts` checks the public settings at build time.
- Deploying: [docs/deployment.md](../docs/deployment.md).
