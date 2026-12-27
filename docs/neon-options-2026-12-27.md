# Neon database options — audit and fixes (2026-12-27)

Ian asked to check the options BRITECH AI used to make the Neon database
appear in the website, and apply them to Mukuyu. Audit of the current code
(no credentials read or printed; only env-var names and host shapes):

## What was already right

- Runtime uses `pg` Pool against `DATABASE_URL` (works with Neon's pooled
  endpoint); empty/whitespace `DATABASE_URL` is treated as unset.
- Migrations: each file applies in its own transaction with its
  `_migrations` row (`scripts/migrate.mjs`, and the PGlite applier mirrors
  it), so a failed file never half-applies.
- Service worker never caches `/api`, `/auth` or `/_server` responses, and
  the offline-sync / document-content routes already send `no-store`.
- After a save, views call the portal `refresh()`, which refetches the
  workspace from the server (cache-first paint, then server truth).

## Gaps found and fixed in this tranche

1. **Preview could migrate production.** `pnpm build` runs `db:migrate` on
   every Vercel deploy, and nothing checked `VERCEL_ENV`. A preview build
   whose env pointed at the production database would apply pending
   migrations to production. Now preview/development builds skip
   migrations unless `MUKUYU_ALLOW_MIGRATIONS=1` is set deliberately for a
   branch database.
2. **Silent fallback in production.** With no `DATABASE_URL`, production
   quietly served the embedded PGlite preview database. Now production
   fails closed with a clear error (desktop on-disk database excepted).
3. **Pooled vs direct.** Production runtime warns if `DATABASE_URL` is a
   direct (unpooled) Neon host; migrations prefer
   `DATABASE_URL_UNPOOLED` / `DIRECT_URL` and warn when forced through the
   pooler. Pool is bounded (`max: 5`, idle/connection timeouts) and idle
   client errors no longer crash the process.
4. **Concurrent deploys.** Migrations now take a session advisory lock so
   two production builds cannot apply the same file at once (needs the
   direct connection from point 3 to hold reliably).
5. **Per-request no-store.** `vercel.json` now sends
   `Cache-Control: private, no-store` for `/api/*`, `/_serverFn/*` and
   `/_server/*`, so no CDN/browser cache can serve stale school data.

Policy lives in one shared module, `scripts/db-config.mjs`, used by both
`src/lib/db.ts` and `scripts/migrate.mjs`, with tests in
`scripts/db-config.test.mjs`.

## Ian / dashboard actions (names only, no values in chat)

In Vercel → mukuyujs → Settings → Environment Variables:

- **Production:** `DATABASE_URL` = Neon **pooled** string (host contains
  `-pooler`); add `DATABASE_URL_UNPOOLED` = Neon **direct** string.
- **Preview:** `DATABASE_URL` must be a Neon branch/preview database —
  never the production string. If previews should not touch any real
  database, remove `DATABASE_URL` from Preview entirely (embedded
  fallback) — migrations are now skipped there either way.
- Confirm which Neon project actually holds the Mukuyu production data
  (still unconfirmed from the 2026-12-25 measurement; the `Testing`
  project compute resets 1 Jan 2027).

Service worker bumped to `v14-neon-options-20261227`.
