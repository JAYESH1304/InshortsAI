# Database

Schema: [supabase/migrations](../supabase/migrations). Tests: [supabase/tests/database](../supabase/tests/database).
Never change a hosted database schema by hand. Add a migration (`npm run db:new <name>`).

**Every new table or view needs three things in its migration:** `enable row level security` (or
`security_invoker = true` for a view), its policies, and explicit `grant`s for the roles that use
it. Hosted Supabase grants nothing by default, so a missing grant means "permission denied" for
the web app. New functions need `revoke execute ... from public, anon`. The current grants are in
`20261221000009_explicit_api_grants.sql`, and `06_security_baseline.test.sql` checks these rules
for every object in the schema.

## Tables

| Table | Pipeline | Purpose | Who can read (RLS) |
|---|---|---|---|
| `profiles` | Feed | One row per auth user (display name, `role`, onboarding flag). Created by trigger on signup. | Own row; admins all |
| `categories` | Shared | The 8 fixed categories (seeded in a migration, so they exist in every environment) | Everyone, including logged-out |
| `user_interests` | Feed | User ↔ category | Own rows |
| `sources` | Editorial | Configured ingestion sources | Admins |
| `articles` | Editorial | Raw ingested articles, extracted text, `embedding vector(384)`. `canonical_url` is unique (ingestion idempotency). | Admins |
| `story_clusters` | Editorial | One row per distinct development, with lifecycle `status` and `centroid` vector | Admins |
| `cluster_articles` | Editorial | Cluster ↔ article. An article belongs to at most one cluster. | Admins |
| `editorial_drafts` | Editorial | LLM output, model name, prompt version, input article ids, review status. At most one active draft per cluster. | Admins |
| `posts` | Feed | Published, reviewer-approved content | Signed-in users (published only); admins all |
| `post_categories` | Feed | Post ↔ category, exactly one `is_primary` | Same as the post |
| `post_sources` | Feed | Reader-facing attribution snapshot (source name, title, URL) linked to `articles` | Same as the post |
| `bookmarks` | Feed | User ↔ post | Own rows |
| `user_interactions` | Feed | Append-only events (view, source_click, share, …) | Own rows; admins all |
| `pipeline_jobs` | Editorial | One row per job run. Only one `running` per job type. | Admins |

**Lifecycles**
- Article: `ingested → clustered | skipped`
- Cluster: `clustered → generating → generated | generation_failed → pending_review → approved | rejected → published`
- Draft: `generation_status` (`completed | failed`) and `reviewer_status` (`pending_review | approved | rejected`)
- Job: `pending → running → completed | failed`

## Access model

- **Logged out (anon):** can read `categories` only. Posts need login, including shared links.
- **Signed-in user:** published posts and their sources and categories, plus their own profile, interests, bookmarks and interactions. A user can update only `display_name` and `onboarding_completed_at` on their profile, never `role`.
- **Admin** (`profiles.role = 'admin'`): full access to editorial tables. Checked with `public.is_admin()`.
- **Pipeline:** connects with `DATABASE_URL` as the `postgres` role, which bypasses RLS. This credential stays server-side.

### Interests

`set_my_interests(p_category_ids uuid[])` replaces the signed-in user's interests in one
transaction and marks onboarding complete. It is SECURITY INVOKER, so RLS still applies.

### Making someone an admin

Admins can't be created from the app. Run this in the SQL editor (local Studio at http://127.0.0.1:54323, or the hosted dashboard):

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

## Editorial functions

- `approve_draft(p_draft_id, p_headline?, p_summary?, p_expanded_summary?, p_category_slugs?, p_tags?, p_image_url?, p_reviewer_notes?, p_importance_score?) → post id`
  is one transaction. It creates the post, its categories (first slug = primary) and its sources (the articles sent to the LLM), marks the draft approved, and sets the cluster to `published`. Arguments left out fall back to the generated values. An empty image URL means "use the source article's image". The draft row keeps the original generated text; the post holds the reviewer's version.
- `reject_draft(p_draft_id, p_reviewer_notes?)` marks the draft and its cluster rejected.
- `admin_update_post(p_post_id, p_headline, p_summary, p_category_slugs, p_expanded_summary?, p_image_url?, p_tags?, p_importance_score?)` edits a post and replaces its categories in one transaction. Sources can't be edited: they are provenance.
- Publishing and unpublishing is a plain `update posts set status = …`, which RLS allows only for admins.

All are admin-only. Error codes the dashboard maps to messages: `42501` not an admin, `P0002` not found,
`55000` already reviewed (or generation failed), `22023` invalid input (unknown categories, no sources).

## Feed (Job 4)

- **`post_cards` view**: one row per post, with its primary category, all categories,
  `category_slugs` (for filtering) and sources as JSON. It is `security_invoker`, so a
  signed-in user only sees published posts, and anon has no access.
- **`admin_create_post(p_headline, p_summary, p_category_slugs, p_sources, ...)` → post id**:
  admin-only. It publishes a hand-written post (first slug = primary category; sources
  are `[{name, url, title?}]` with http(s) URLs). Used by `/admin/posts/new` until the
  review dashboard exists.
- **Sample data**: `supabase/seed.sql` loads 14 **fictional** sample posts (made-up
  companies, `.example` source URLs, tagged `Sample`) on every `npm run db:reset`. The
  seed only runs locally; it is never pushed to the hosted project. To remove the samples
  from a local database, run `delete from public.posts where 'Sample' = any(tags);`.

- **Reviewer sample data (Job 5)**: the seed also creates 8 fictional sources (all
  `is_active = false`, so ingestion never fetches them), 10 articles with extracted text,
  5 story clusters and their drafts: 4 pending review and 1 rejected. Drafts written by
  hand are marked `model_name = 'sample-data'`. They cover the dashboard's warnings (a
  made-up category, a citation outside the cluster, an article with no extracted text).

To use the reviewer dashboard (`/admin/review`) or `/admin/posts/new`, make your account an admin (see above).

## Ranking inputs (Job 10)

The personalised feed reads three things, all through RLS as the reader:
- `post_cards`: candidates (published only);
- `user_interests`: own rows only;
- `user_interactions`: `interaction_type = 'view'` rows, filtered explicitly to the reader,
  because admins can read everyone's.

`POST /api/seen` inserts at most one `view` row per user and post. The insert policy only
allows a user's own rows, on published posts. No migration was needed.

## Ingestion state (Job 6)

`sources` also stores runtime state written by the pipeline:
- `etag` and `last_modified` support conditional requests.
- `last_fetched_at` is the last successful fetch.
- `last_error`, `last_error_at` and `consecutive_failures` record failures; they are reset on success.

Sources are configured in `pipeline/sources.toml` and applied with `inshortsai sources sync`.
New articles get `status = 'ingested'`, with `metadata.extraction` recording how their text was
obtained, plus `ingest_job_id`.

## Clustering state (Job 7)

`inshortsai cluster` writes:
- **`articles`:** `embedding` and `embedding_model`. `status` becomes `clustered`, or `skipped` for
  exact duplicates. `metadata.clustering` holds `decision` (`merge`/`uncertain`/`new`), `reason`,
  `semantic`, `title_similarity`, `cluster_id` and, for uncertain ones, `possible_duplicate_of`.
  Skipped duplicates get `metadata.deduplication` with `duplicate_of` and `reason`.
- **`story_clusters`:** new rows with `status = 'clustered'`. `centroid` is the average of the
  members' embeddings; `last_article_at` is also set. `has_new_sources` becomes true when an
  article joins a cluster that is past `clustered`.
- **`cluster_articles`:** one row per clustered article, with `similarity` to the cluster at the
  time it joined. Exactly one row per cluster is `is_primary`, preferring first-party sources.

Clusters with a `null` centroid (the Job 5 sample data) are never candidates.

## Generation state (Job 8)

`inshortsai generate` moves an eligible cluster `clustered | generation_failed → generating`, then:
- **Success.** One `editorial_drafts` row is written with `generation_status = 'completed'` and
  `reviewer_status = 'pending_review'`, plus:
  - `model_name` and `prompt_version`;
  - `input_article_ids`: the articles sent to the model. `approve_draft` publishes exactly these
    as the post's sources;
  - `sources`: the articles the model cited, as `[{ref, article_id, url}]`;
  - `raw_output`: every attempt's output, problems and token usage.

  The cluster moves to `pending_review` and gets `importance_score`.
- **Failure.** A draft row is written with `generation_status = 'failed'` and
  `generation_error` (no content). The cluster moves to `generation_failed`.

The unique index `editorial_drafts_one_active_per_cluster_idx` guarantees at most one pending or
approved draft per cluster, even if two runs raced. Failed drafts are never shown in the
review queue.

## Editorial workflow (Job 9)

The whole path, from pipeline to feed:

```
ingest → articles (ingested)
cluster → story_clusters (clustered) + cluster_articles; uncertain pairs recorded on articles
generate → editorial_drafts (completed, pending_review); cluster pending_review
         ↘ failed: editorial_drafts (failed) + cluster generation_failed → "Failed" tab
reviewer approves → approve_draft(): posts + post_sources (= the articles sent to the model)
                    + post_categories; draft approved; cluster published  → feed
reviewer rejects  → reject_draft(): draft rejected; cluster rejected         → never in the feed
```

- **`cluster_possible_duplicates`** (view, `security_invoker`, admin-only through RLS). It lists the
  story pairs that clustering wasn't sure about, in both directions, with their similarity. The
  review page links each story to its possible duplicates and shows where each one stands.
- **New coverage after review.** A new article about a story that is already published or
  rejected joins that story's cluster. Its status does not change; `has_new_sources` is set.
  - A rejected story is never generated again, so it never reaches the feed.
  - A published post keeps its reviewed sources. The editor sees a **New sources** badge in Posts,
    and the new articles are listed on the post's edit page. **Mark as seen** clears the flag.
- Only admins can read drafts, clusters, articles and the view: they are covered by RLS and tested
  in `supabase/tests/database/`. Readers only see published `posts` through `post_cards`.

## Embedding dimension

`articles.embedding` and `story_clusters.centroid` are `vector(384)`, matching `BAAI/bge-small-en-v1.5`.
Switching to a model with a different output size needs a migration that changes both columns, then re-embedding existing articles.
Switching to another 384-dimensional model needs no migration, but similarities between the two models' vectors are meaningless. Pending articles are re-embedded automatically (`embedding_model` differs). Existing cluster centroids keep the old model's vectors, so start clustering afresh or let the window expire.

## Hosted Supabase

See [deployment.md](deployment.md).
