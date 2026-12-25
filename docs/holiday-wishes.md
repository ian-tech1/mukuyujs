# Holiday wishes (2026-12-25)
Daily Vercel cron 02:30 UTC (05:30 Africa/Nairobi) -> /api/cron-holiday-wishes (CRON_SECRET).
Occasions: New Year, Valentine's, Good Friday, Easter Monday, Labour, Mother's/Father's (fixed-note dates, editable via custom), Madaraka, Teachers' Day, Mashujaa, Jamhuri, Christmas, Boxing Day + super-admin custom occasions in settings JSON.
Recipients: active teachers, admins, super_admin, parents with created/active accounts (settings toggles).
Channels: portal notification (notifications+notification_recipients) and Resend email with PNG greeting photo (1200x630, CID-inline in email body + .png attachment; Gmail/phones cannot open SVG). Cron idempotent per occasion/year/user/channel (holiday_wish_deliveries); manual Send-now force-resends email only (portal never duplicated). Eid dates vary: add as custom occasions each year in settings.
Super Admin: Settings -> Holiday & special-day wishes (toggles, save, send today now).
NOTE: merging mukuyujs main deploys production + runs migration 0067 — Ian approval required. routeTree.gen.ts regenerates on vite build for the new API route; verify in PR CI.
