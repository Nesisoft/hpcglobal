# HPC Workers — workers.hpcglobal.org

The church workers' attendance app. Workers clock in and out of services,
heads of department see and report on their department's attendance, and the
church office manages workers, departments and services. It replaces the old
PHP app (`attendance-mgt-system/`, kept out of git).

## How it stays separate from the website

| | Website (`/`) | Workers app (`workers/`) |
|---|---|---|
| Code | `client/`, `server/`, `api/` | `workers/` only, with its own `package.json` |
| Vercel project | hpcglobal.org | its own project, **Root Directory = `workers`** |
| Database | Supabase, schema `public` | the same Supabase database, schema **`workers`** |
| Database login | `postgres` | **`workers_app`**, which owns `workers` and has no rights on `public` |
| Sign-in | `JWT_SECRET` (website) | its own `JWT_SECRET`; tokens are for audience `hpc-workers` only |

The two share no code — a few helpers were copied, not imported — so a change
to one can't break the other. The website's deploy-time sync only looks at
`public`, and this app's (`server/src/prisma/sync.js`) only at `workers`;
`server/test/sync.test.js` checks both directions.

## Running it locally

Needs Node 22 and a local Postgres (never the Supabase database).

```bash
cd workers
npm install
cp .env.example .env        # then point DATABASE_URL at your local Postgres
DB_SCHEMA_SYNC=apply node server/src/prisma/sync.js --local   # creates the tables and departments
npm run dev                 # API on :5100, app on http://localhost:5174
```

Without `RESEND_API_KEY`, reset-code emails are printed in the API's console.

Tests (each file gets its own throwaway database):

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres npm test
```

## Setting it up on Vercel (once)

1. Run `server/src/prisma/sql/2026-11-13-workers-schema-and-role.sql` in the
   Supabase SQL Editor, a step at a time — it makes the `workers` schema and
   the `workers_app` role.
2. Vercel → Add New → Project → this repository → Root Directory `workers`.
   Ignored Build Step: `git diff --quiet HEAD^ HEAD -- .`
3. Environment variables (Production):
   - `DATABASE_URL` — the Supabase Transaction pooler (port 6543) with user
     `workers_app.<project-ref>` and its password, ending
     `?pgbouncer=true&schema=workers`
   - `JWT_SECRET` — a long random string, different from the website's
   - `RESEND_API_KEY` — a key made in Resend for this app
   - `MAIL_FROM` — e.g. `HPC Workers <no-reply@hpcglobal.org>`
   - `APP_URL` — `https://workers.hpcglobal.org`
   - `DB_SCHEMA_SYNC` — `apply`
   - `CRON_SECRET` — a long random string. Vercel sends it with the daily job
     (`vercel.json` → `/api/cron/daily`, 03:00) that makes the coming
     fortnight's service dates, closes clock-ins left open, and clears exact
     clock-in positions and QR scan records older than 90 days (the distance
     from church is kept); without it the job is refused (the app still does
     the first two whenever it is used).
   - `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` — clock-out reminders on
     workers' phones. Make the pair once with `npx web-push generate-vapid-keys`
     and never change it (phones subscribed with the old key would stop
     getting reminders). Without them the app doesn't offer reminders.
     Optional `VAPID_SUBJECT`: a contact for the push services, `APP_URL` by
     default.
     A reminder goes when a service ends to everyone still clocked in. The app
     checks whenever it is used — clock-ins and outs, the QR screen, the HOD
     and admin pages — which it is as a service ends. To make the timing
     certain on a quiet evening, have a scheduler (e.g. cron-job.org, free)
     call `GET https://workers.hpcglobal.org/api/cron/reminders` every 5
     minutes with the header `Authorization: Bearer <CRON_SECRET>`.
     The same keys send the Monday summary: from 08:00 on Monday, each head
     of department with reminders on gets last week's attendance for their
     department, and administrators the church's — once a week.
   - Optional: `EMAILS_PER_DAY` (default 40) and `EMAILS_PER_ADDRESS_PER_DAY`
     (default 10) — the most password-reset emails the app sends in a day, in
     all and from any one internet address. The Resend account is shared with
     the website, whose free plan allows 100 a day across both.
4. Domains → add `workers.hpcglobal.org`.
5. Register in the app, then run step 6 of the SQL file to make that account
   the first super administrator.

Every production deploy then brings the `workers` tables up to date with
`schema.prisma`: additions are applied, anything that could lose data stops
the deploy (same rules as the website's sync).
