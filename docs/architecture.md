# InshortsAI: Architecture

## Overview

```
┌──────────── Pipeline 1: aggregation (Python CLI, local → Docker/cron) ────────────┐
│ inshortsai ingest   → articles                                                       │
│ inshortsai cluster  → story_clusters + cluster_articles                              │
│ inshortsai generate → editorial_drafts (pending review)      every run → pipeline_jobs│
└───────────────┬────────────────────────────────────────────────────────────────────┘
                │ direct Postgres connection (privileged, server-side only)
                ▼
       ┌──────────── Supabase: Postgres + pgvector + Auth ────────────┐
       │ RLS: signed-in users read published posts; users own their   │
       │ bookmarks/interests/interactions; drafts, articles and        │
       │ clusters are admin-only                                       │
       └───────▲─────────────────────────────────────────▲────────────┘
               │ anon key + user session (RLS)            │ admin session + RLS is_admin()
┌──────────────┴──────── Pipeline 2: Next.js on Vercel ───┴─────────────────────────┐
│ feed · post · bookmarks · interests              /admin review dashboard           │
└────────────────────────────────────────────────────────────────────────────────────┘
```

The two pipelines never call each other. The database schema is their only contract.

## Decisions

| # | Decision | Reason |
|---|---|---|
| 1 | Monorepo with `web/`, `pipeline/`, `supabase/`. No monorepo tooling. | Two languages with independent builds. Nothing to share at build time. |
| 2 | Schema lives only in `supabase/migrations` (Supabase CLI) | One source of truth for both apps. Never edit the production schema by hand. |
| 3 | Pipeline uses `psycopg` over a direct Postgres connection, not `supabase-py` | Needs transactions, `ON CONFLICT` upserts for idempotency, and pgvector similarity queries. |
| 4 | Web uses `@supabase/ssr` with the publishable key and the user's session. No secret or service-role key in the web app. | RLS enforces user isolation and admin access. |
| 5 | Embeddings come from a Hugging Face model (default `BAAI/bge-small-en-v1.5`, 384 dims), behind a provider interface | Groq offers no embeddings API. The pgvector dimension is fixed, so changing to a model with a different dimension needs a migration and re-embedding. |
| 6 | Local Supabase in Docker for development, hosted Supabase for the pilot | Migrations and RLS can be tested safely and repeatably. Pushed to hosted with `supabase db push`. |
| 7 | Posts, including shared links, require login | A logged-out visitor to `/p/[id]` is redirected to login/signup and then back to the post. Link previews show generic app metadata, not post content. |
| 8 | `profiles` table keyed to `auth.users` with a `role` column (`user`/`admin`). Users cannot change their own role. | Supabase Auth owns `auth.users`. We store minimal personal data. |
| 9 | Draft approval runs as a single Postgres function (`approve_draft`) | Creating the post and its sources and categories and updating statuses is atomic. |
| 10 | LLM provider and model, embedding model, and thresholds all come from env vars. Prompts are versioned in code. | No hardcoded models. Every draft records its model and prompt version. |
| 11 | Reviewer edits are applied at approval time and stored on the post. The draft keeps the model's original output. | "Edit and approve" is one step, and the original output stays available for audit (compare draft with post). There is no separate "save draft" step. |
| 12 | Admin pages live in their own `(admin)` route group, and each page calls `requireAdmin()` itself. | Wider layout for side-by-side review. The shared layout shows nothing admin-specific, so non-admins see a plain 404. |
| 13 | Embeddings run locally with sentence-transformers (CPU by default) | Free, private, works offline after one download. bge-small needs ~5 s to load and embeds ~15 articles a second, which is enough for a manually run pipeline. |
| 14 | Clustering compares an article with each cluster's average embedding, merges only above a calibrated threshold, and records uncertain matches without merging them | A wrong merge hides a story inside another one's post. A missed merge produces a near-duplicate draft that a reviewer can reject. Either way, the reviewer sees the flag. |
| 15 | Groq is called over plain httpx (OpenAI-compatible API) behind a small `LLMClient` interface. Output is strict JSON-schema plus our own validation, with errors fed back for one retry. | No extra SDK. Another provider only needs a `complete()` implementation. Schema enforcement removes most malformed output, and validation catches what a schema can't (lengths, fabricated citations). |
| 16 | When the API quota runs out, generation stops and releases the cluster instead of marking it failed | Running out of quota is not the story's fault. The next run picks up where this one stopped. |
| 17 | Feed ranking runs in the web server (TypeScript, `lib/feed/ranking.ts`) over the newest 500 posts. Pages are cut from a snapshot (`asOf` in the cursor). | Pure functions are easy to test and tune. At pilot scale, ranking 500 posts takes a few ms. A snapshot cursor keeps pages stable while the ranking inputs change. A SQL function or a precomputed feed would only be worth it at much larger scale. |
| 18 | "Seen" means a card was on screen (≥60%, ≥1 s) or its post page opened. It is stored as one `view` row per user and post in `user_interactions`. | That is the minimum needed to move seen posts down. Only a post id and a time are stored; there is no dwell time or scroll tracking. |
| 19 | Every privilege of the web roles is granted explicitly, and local Supabase runs with `auto_expose_new_tables: false` | Hosted projects no longer grant access to new tables automatically. Matching that locally makes a missing grant fail in tests, not in production. |
| 20 | Security headers are static, set in `next.config.ts`. The content policy allows inline scripts instead of using a nonce per request. | Next.js streams page data in inline scripts, and nonces would stop the static page shells from being cached. The app renders no user or publisher HTML, so the extra protection would be small. |
| 21 | The build fails if the public settings are missing on Vercel, point at localhost, or contain a secret key | `NEXT_PUBLIC_*` values are baked into the browser bundle, so the build is the last safe moment to catch this. |
| 22 | Auth emails are switched off for the pilot (`NEXT_PUBLIC_EMAIL_AUTH`, Supabase "Confirm email" off). The email flows stay in the code and tests. | Sending email to readers needs a verified domain, which the pilot doesn't have yet. The trade-off: addresses aren't verified, and an admin resets forgotten passwords. |

## Status lifecycles (see [database.md](database.md))

- **Article:** `ingested → clustered | skipped` (`skipped` = exact duplicate of another article)
- **Story cluster:** `clustered → generating → pending_review → published | rejected`. A failed generation goes `generating → generation_failed`, which is retried (`→ generating`) up to `GENERATE_MAX_FAILURES`. The schema also allows `generated` and `approved`, but the pipeline doesn't use them: approval publishes immediately.
- **Editorial draft:** `generation_status` and `reviewer_status` are tracked separately
- **Pipeline job:** `pending → running → completed | failed` (with an error message and metadata)

A new article that matches an already published cluster is attached for provenance and flags the cluster. It does not trigger automatic regeneration.

## Deferred / out of scope for V1

X and LinkedIn ingestion (no practical compliant API access), notifications, gamification, comments, ML recommendations, payments, native apps, chatbot, advanced search.
