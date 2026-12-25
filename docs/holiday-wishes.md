# Holiday wishes — all holidays, twice daily, system sender (2026-12-25)
Cron twice daily: 02:30 UTC (05:30 EAT, slot 1) + 14:30 UTC (17:30 EAT, slot 2) -> /api/cron-holiday-wishes. Each recipient gets portal + email wish twice on the holiday; holiday_wish_deliveries keyed by slot (migration 0068) so reruns never duplicate a slot. Manual Send-now sends current slot (force email).
Sender: notifications from_user=system-automatic-notifications, scope_label and display name "SYSTEM AUTOMATIC NOTIFICATIONS" (api.ts senderName case; reply hidden for system), email From "SYSTEM AUTOMATIC NOTIFICATIONS <no-reply@...>", body signed SYSTEM AUTOMATIC NOTIFICATIONS. Not sent by Ian.
All holidays: Kenya public (New Year, Good Friday, Easter Monday, Labour, Madaraka, Eid al-Fitr/Adha computed via Islamic calendar — moon-sighting may shift a day, override via custom, Mazingira Oct 10, Mashujaa, Jamhuri, Christmas, Boxing Day) + Christmas Eve, New Year's Eve, Valentine's, Women's Day, Day of African Child, Mother's (2nd Sun May), Father's (3rd Sun Jun), Teachers' Day + super-admin custom.
⚠️ Merging mukuyujs main deploys production + migration 0068 — Ian approval. Apply on top of PNG + test-send PRs (server/card contain those). api.ts/communications-view.tsx are full files from older master-web base — parent must diff vs current main before upload, apply only senderName/reply hunks if main moved.

## Automatic holiday background theme
The portal (login included) automatically detects the holiday/season in
Africa/Nairobi and decorates itself: garland lights, falling motif particles
(snow/fireworks/hearts/leaves/stars/confetti/crescent), corner scene and a
greeting ribbon (dismissible per day, reduced-motion respected).
Christmas season 1 Dec–26 Dec "Merry Christmas", 27–31 Dec "Merry Christmas &
Happy New Year", 1–2 Jan "Happy New Year"; other holidays show up to 3 days
before and on the day (exact-day occasion wins, e.g. Jamhuri Day).
Super admin toggle: Settings → Holiday wishes → "Automatic holiday background theme".
