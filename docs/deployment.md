# Deploying the pilot

Goal: about 50 people using the app on Vercel, with a hosted Supabase project. The pipeline
still runs by hand from your machine.

```
your machine: pipeline ──DATABASE_URL──▶ hosted Supabase ◀──publishable key + login── Vercel: web app
```

You need accounts at Supabase, Vercel and GitHub, and your Groq key.

Work through the steps in order. Steps 1–3 take the longest the first time.

## 1. Hosted database

1. Create a project at [supabase.com](https://supabase.com). Pick a region near your readers
   and save the database password in a password manager.
2. From the repo root:

   ```bash
   npx supabase login
   npx supabase link --project-ref <ref>     # <ref> is in the dashboard URL
   npm run db:push -- --dry-run              # should list all 9 migrations
   npm run db:push
   npx supabase migration list --remote      # local and remote columns should match
   ```

Sample posts and the dev logins (`admin@example.com`, `reader@example.com`) are **not** copied:
they live in `seed.sql`, which only runs locally. Never add `--include-seed` here. Those
passwords are in the repo.

## 2. Email: off for now

The pilot runs **without auth emails**: people sign up and are logged in straight away, with no
confirmation link and no "Forgot password?". To turn emails on later, once you have a domain, see
[Turning auth emails on](#turning-auth-emails-on) at the end.

## 3. Web app on Vercel

1. Put the repo on GitHub (a private repo is fine). `.env` files are git-ignored; check with
   `git status` that none are listed before the first commit.
2. Vercel → Add New Project → import the repo.
   - **Root Directory:** `web`. Leave the build settings at their defaults.
   - **Environment variables**, for Production:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase → Project Settings → API Keys → **publishable** key |
   | `NEXT_PUBLIC_SITE_URL` | The app's address, e.g. `https://inshortsai.vercel.app` |
   | `NEXT_PUBLIC_EMAIL_AUTH` | `off` (also the default when unset) |

3. Deploy. The build stops with a clear message if a value is missing, points at localhost, or
   is a secret key. These values are built into the app, so **redeploy after changing one**.
4. In Vercel → Settings → Functions, pick the region closest to your Supabase project. Every
   page makes several database calls, so distance is what readers notice most.

Never add `DATABASE_URL`, `GROQ_API_KEY` or a Supabase secret key to Vercel. The web app doesn't
use them.

Preview deployments need the same variables. If you enable them for Preview, previews use the
real pilot database.

## 4. Auth settings

`supabase/config.jsonc` only configures local Supabase, so set these in the hosted dashboard,
under Authentication:

| Where | Setting |
|---|---|
| Sign In / Providers → Email | **Confirm email: off**. Minimum password length 8; require letters and digits |
| URL Configuration | Site URL = the app's address, no trailing slash |
| Rate Limits | Raise sign-ups/sign-ins for invitation day |

Rate limits count per IP address, and logins go through Vercel's servers, so readers can share
one limit.

**Accounts made while "Confirm email" was on** can't log in: they see "This account isn't
activated yet". Activate them all in the SQL Editor:

```sql
update auth.users set email_confirmed_at = now() where email_confirmed_at is null;
```

## 5. Make yourself an admin

Sign up in the deployed app. Then run this in the hosted SQL Editor:

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

## 6. Point the pipeline at the hosted database

In `pipeline/.env`, set `DATABASE_URL` to the **Session pooler** string from Supabase → Connect.
It contains the database password, so keep it only in that file. Keep the local line commented
out next to it, so you can switch back.

```bash
cd pipeline
uv run inshortsai db-check      # "host" must be the hosted project, not 127.0.0.1
uv run inshortsai sources sync
```

From now on every pipeline command changes the pilot's real data. `db:reset` and all the tests
still use local Supabase only.

## 7. Check it before inviting anyone

- [ ] `https://<your-app>/api/health` returns `{"status":"ok", ... "categories":8}`
- [ ] Sign up with a new account: you go straight to choosing interests, then the feed
- [ ] Change the password in Settings, log out, log in with the new one
- [ ] Run the daily routine below once and publish a story; a second, non-admin account sees it
- [ ] That account gets "not found" at `/admin/review`
- [ ] Share a post, open the link in a private window: login first, then the post
- [ ] Try it on a real phone
- [ ] Supabase → Advisors → Security shows no errors

## Daily routine

```bash
cd pipeline
uv run inshortsai ingest
uv run inshortsai cluster
uv run inshortsai generate --limit 15
uv run inshortsai jobs          # did everything complete?
```

Then review at `/admin/review`. Nothing is published without approval.

- **Groq free tier:** about 100 requests a day. A story takes 1 request, or 2 if the first answer
  fails validation. If the quota runs out, `generate` stops cleanly and the next run continues.
- **Failed drafts** are on the Failed tab. To retry one: `uv run inshortsai generate -c <cluster-id>`.
- **Every step can be re-run safely.**

## Keeping it running

- **Pausing:** Supabase pauses free projects after about a week of low activity. Running the
  pipeline daily should prevent that. A paused project is restored from the dashboard.
- **Backups:** the free plan has none. Once a week, run this and store the file outside the repo
  (it contains reader data):

  ```bash
  npx supabase db dump --remote --data-only --schema public,auth -f ~/inshortsai-backup.sql
  ```

- **Size:** the free database limit is 500 MB. Check it in the dashboard now and then.
- **Errors:** readers see a "Something went wrong" page with a reference number. Search for that
  number in Vercel → Logs. The free plan keeps logs for only 1 hour.
- **Schema changes:** write a migration, run `npm run db:test`, then `npm run db:push`. Push the
  database first, then deploy the web app that needs it.
- **Bad deploy:** Vercel → Deployments → previous one → Instant Rollback. This doesn't undo
  database migrations.

## Forgotten passwords

Readers can't reset a password themselves while emails are off. Set a new one for them in the SQL
Editor and send it privately. They can change it in Settings afterwards.

```sql
update auth.users set encrypted_password = extensions.crypt('NewPass123', extensions.gen_salt('bf'))
where email = 'reader@their-mail.com';
```

## Decide before inviting people

- **Who can sign up?** Anyone with the link can, with any email address: nothing checks that
  the address is theirs. To close it once your 50 are in, turn off "Allow
  new users to sign up" under Authentication. The app has no invitation list.
- **What do you store about readers?** Email, display name, interests, bookmarks, and which posts
  they have seen. Tell them. Deleting a user in Supabase → Authentication → Users removes all of it.
- **Images** are loaded from the publishers' own sites, with the source linked. Check you're
  comfortable with that before going beyond a private pilot.
- **Vercel's free plan** is meant for personal projects. Check its terms if the pilot is commercial.

## Turning auth emails on

Do this once you have your own domain. Nothing was deleted; the email flows (confirmation links,
"Forgot password?", resending emails) are only switched off.

1. Email provider: create an account with Resend or Brevo, and verify your domain there. Without
   a verified domain, these providers only deliver to your own address.
2. Supabase → Authentication → Emails → SMTP Settings: enter the provider's details. Supabase's
   own mailer only delivers to your Supabase team, 2 emails an hour.
3. Same page → Templates: copy [confirmation.html](../supabase/templates/confirmation.html) into
   "Confirm signup" and [recovery.html](../supabase/templates/recovery.html) into "Reset password",
   with their subjects. On the free plan this only works after step 2.
4. URL Configuration → Redirect URLs: add `https://<your-app>/**`.
5. Sign In / Providers → Email: **Confirm email on**.
6. Vercel: `NEXT_PUBLIC_EMAIL_AUTH=on`, then redeploy.
7. Test: sign up with a new address, confirm by email, then reset the password by email.

Do steps 5 and 6 together. If only one is switched, new sign-ups get stuck.

Locally: set `enable_confirmations` to `true` in `supabase/config.jsonc`, then run
`npm run db:stop && npm run db:start`. Set `NEXT_PUBLIC_EMAIL_AUTH=on` in `web/.env.local`. Run
`NEXT_PUBLIC_EMAIL_AUTH=on npm test` to include the email tests.
