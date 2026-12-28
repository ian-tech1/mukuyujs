# Settings database usage card open by default — 2026-12-28

Settings now opens the database (DB) usage card by default so usage and cleanup are visible without expanding it first.

## Granted paths in this change

- `src/components/school/settings-view.tsx`
- `src/components/school/database-usage-card.tsx`
- `src/lib/school/database-usage.ts`
- `src/lib/school/database-usage-server.ts`
- `src/lib/school/database-cleanup-server.ts`
- `public/service-worker.js`
- `src/lib/pwa-offline.ts`
- `docs/settings-db-usage-open-2026-12-28.md`

## Verification

- CI on the pull request.
- After squash merge, verify production at https://mukuyujs.vercel.app/ : open Settings and confirm the database usage card is open by default.
