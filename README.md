# InshortsAI

AI-only news in short, source-backed posts, readable in 5–10 minutes a day.

InshortsAI is two independent systems that share one Supabase database:

| Part | Folder | What it does |
|---|---|---|
| Aggregation and editorial pipeline | [`pipeline/`](pipeline/) | Python CLI: ingest sources, cluster duplicate stories, generate drafts with an LLM |
| Feed and distribution app | [`web/`](web/) | Next.js app: auth, personalised feed, bookmarks, sharing and the admin review dashboard |
| Database | [`supabase/`](supabase/) | SQL migrations, database tests, local Supabase config |

See [docs/architecture.md](docs/architecture.md) for the design and decisions, and
[docs/database.md](docs/database.md) for the schema, access rules and database workflow.
To put it online, follow [docs/deployment.md](docs/deployment.md).

## Status

| Job | Scope | Status |
|---|---|---|
| 0 | Repository inspection and architecture | ✅ Done |
| 1 | Project foundation | ✅ Done |
| 2 | Supabase schema, migrations, RLS, data access layer | ✅ Done |
| 3 | Authentication and onboarding | ✅ Done |
| 4 | Basic news feed (sample posts) | ✅ Done |
| 5 | Reviewer dashboard | ✅ Done |
| 6 | Python ingestion engine | ✅ Done |
| 7 | Deduplication and clustering | ✅ Done |
| 8 | Groq draft generation | ✅ Done |
| 9 | Editorial workflow integration | ✅ Done |
| 10 | Personalised feed ranking | ✅ Done |
| 11 | Testing and pilot readiness | ✅ Done (deploying needs your accounts, see [docs/deployment.md](docs/deployment.md)) |

## Prerequisites

- Node.js 20+ (developed on 24) and npm
- Python 3.12+ and [uv](https://docs.astral.sh/uv/)
- Docker Desktop, running (for local Supabase)

The Supabase CLI is pinned as a dev dependency of the repo root, so no global install is needed.

## Quick start

```bash
# 1. Database (repo root)
npm install
npm run db:start            # first run downloads Docker images (several minutes)
npm run db:status           # URLs and local keys

# 2. Web app
cd web
cp .env.example .env.local  # set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = PUBLISHABLE_KEY from db:status
npm install
npm run dev                 # http://localhost:3000, health check at /api/health

# 3. Pipeline
cd pipeline
cp .env.example .env        # DATABASE_URL already points at local Supabase
uv sync
uv run inshortsai db-check
uv run inshortsai sources sync && uv run inshortsai ingest   # fetch real articles
uv run inshortsai cluster     # group them into stories (first run downloads a ~130 MB model)
uv run inshortsai generate    # drafts for review at /admin/review (needs GROQ_API_KEY)
```

### Local dev logins

The local seed creates two ready-to-use accounts. They are already confirmed and onboarded,
and they come back after every `npm run db:reset`:

| Email | Password | Role |
|---|---|---|
| `admin@example.com` | `AdminPass123` | Admin: sees the reviewer dashboard |
| `reader@example.com` | `ReaderPass123` | Regular reader |

The reviewer dashboard is at http://localhost:3000/admin/review. You can also open it from
Settings → Admin → **Review queue**, which only admins see. These accounts exist only in local
Supabase: `seed.sql` never runs on the hosted project.

`npm run db:reset` deletes every local account and session, including ones you signed up
yourself. Afterwards, log in again with the accounts above.

Supabase Studio (database UI) runs at http://127.0.0.1:54323 while the stack is up.
Auth emails (signup confirmation, password reset) are **switched off for now**: signing up logs
people in straight away. They are turned on with `NEXT_PUBLIC_EMAIL_AUTH=on` plus Supabase's
"Confirm email" setting; see [docs/deployment.md](docs/deployment.md#turning-auth-emails-on). When
on, local emails land in Mailpit at http://127.0.0.1:54324.

## Database commands (repo root)

| Command | What it does |
|---|---|
| `npm run db:start` / `db:stop` | Start / stop local Supabase |
| `npm run db:reset` | Rebuild the local DB from migrations + `seed.sql` (deletes local data) |
| `npm run db:test` | Run the pgTAP database tests (RLS, constraints, review flow) |
| `npm run db:new <name>` | Create a new migration file |
| `npm run db:types` | Regenerate `web/src/types/database.ts` from the schema |
| `npm run db:push` | Apply migrations to the linked hosted project |

## Checks

```bash
npm run db:test
cd web && npm run lint && npm run typecheck && npm run build
cd web && npm test          # Playwright: unit + e2e on desktop and mobile (needs local Supabase)
cd pipeline && TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres uv run pytest \
  && uv run ruff check . && uv run ruff format --check .
```

Pipeline integration tests are skipped unless `TEST_DATABASE_URL` is set. Never point it at production.
The first `npm test` needs `npx playwright install chromium` (in `web/`). E2E tests refuse to run against non-local Supabase,
and delete the accounts they create.

## Configuration and secrets

- All configuration comes from environment variables. Templates: [web/.env.example](web/.env.example), [pipeline/.env.example](pipeline/.env.example).
- Real `.env` / `.env.local` files are git-ignored. Never commit keys.
- The web app uses only the Supabase publishable key. Row Level Security protects the data.
- `DATABASE_URL`, `GROQ_API_KEY` and `HF_TOKEN` are pipeline-only secrets.
