# Holiday wishes — all holidays, twice daily, system sender (2026-12-25)
Cron twice daily: 02:30 UTC (05:30 EAT, slot 1) + 14:30 UTC (17:30 EAT, slot 2) -> /api/cron-holiday-wishes. Each recipient gets portal + email wish twice on the holiday; holiday_wish_deliveries keyed by slot (migration 0068) so reruns never duplicate a slot. Manual Send-now sends current slot (force email).
Sender: notifications from_user=system-automatic-notifications, scope_label and display name "SYSTEM AUTOMATIC NOTIFICATIONS" (api.ts senderName case; reply hidden for system), email From = school name as set in Settings (e.g. "MUKUYU JUNIOR SECONDARY SCHOOL <no-reply@...>", via emailFromHeader in email-footer.ts — same for every system email: holiday, central sendEmail, QR feedback, backups; SYSTEM AUTOMATIC NOTIFICATIONS stays portal sender + body sign-off only), body signed SYSTEM AUTOMATIC NOTIFICATIONS. Not sent by Ian.
All holidays: Kenya public (New Year, Good Friday, Easter Monday, Labour, Madaraka, Eid al-Fitr/Adha computed via Islamic calendar — moon-sighting may shift a day, override via custom, Mazingira Oct 10, Mashujaa, Jamhuri, Christmas, Boxing Day) + Christmas Eve, New Year's Eve, Valentine's, Women's Day, Day of African Child, Mother's (2nd Sun May), Father's (3rd Sun Jun), Teachers' Day + super-admin custom.
⚠️ Merging mukuyujs main deploys production + migration 0068 — Ian approval. Apply on top of PNG + test-send PRs (server/card contain those). api.ts/communications-view.tsx are full files from older master-web base — parent must diff vs current main before upload, apply only senderName/reply hunks if main moved.

## Automatic holiday background theme
The portal (login included) automatically detects the holiday/season in
Africa/Nairobi and decorates itself: garland lights, falling motif particles
(snow/fireworks/hearts/leaves/stars/confetti/crescent), corner scene and a
greeting ribbon (dismissible per day, reduced-motion respected), plus the
holiday name flowing downwards in gradient columns (e.g. 27–31 Dec:
"Merry Christmas" / "Happy New Year <next year>"; 2 columns on phones,
paused when the tab is hidden, pointer-events none), plus in the Christmas
season an improved moving Christmas tree (inline SVG, no image download):
layered snow-capped gradient branches, baubles, candy cane, swinging bells,
twinkling lights, glowing pulsing star, gift boxes with bows, a red pot
labelled "Hard Work Pays", a periodic "🎄 Merry Christmas!" bubble and a
companion mini-tree (desktop only). It walks along the bottom with a pause
and a hop, swaying — smaller on phones, paused when the tab is hidden, and
still under reduced-motion / the portal motion setting.
Christmas season 1 Dec–26 Dec "Merry Christmas", 27–31 Dec "Merry Christmas &
Happy New Year", 1–2 Jan "Happy New Year"; other holidays show up to 3 days
before and on the day (exact-day occasion wins, e.g. Jamhuri Day).
Super admin toggle: Settings → Holiday wishes → "Automatic holiday background theme".

## Countdown, preview & delivery log (more improvements)
Settings → Holiday wishes card now also shows: a live 1-second countdown to
the next holiday (or today's holiday) and to the next automatic send check
(05:30 / 17:30 Africa/Nairobi, with slot); active recipient counts by role
(teachers/admins/super admin/parents with created accounts); a no-send
greeting preview for any occasion/role (email subject, From =
set school name, portal scope, greeting-card colours,
exact body); and a super-admin delivery log (latest 100 deliveries with
person, channel, slot, status/failure detail, plus 120-day summary counts
and a Refresh button). Failed emails are highlighted; "Send today's
wishes now" force-resends today's email without duplicating portal wishes.
Test sends are deliberately not written to the delivery log.

## Calendar tab, email domain footer & set school name (2026-12-25)
- **📅 Calendar tab** in the main dashboard tabs (drawer) for everyone —
  super admin, admin, teacher, parent and student (`visibleViews` includes
  "calendar"; portal renders `HolidayCalendar` at `?view=calendar`). The
  dashboard Overview calendar section remains as well.
- **Every email** the system sends ends with the school name exactly as set
  in Settings (`school_profile.name`, e.g. MUKUYU JUNIOR SECONDARY SCHOOL)
  and **https://mukuyujs.schoolportal.eu.cc** at the bottom
  (`src/lib/school/email-footer.ts`). Applied centrally in `sendEmail`
  (passwords, parent codes/resets, notifications/newsletters, report and
  timetable emails), the QR parent-feedback direct sends, backup emails
  (manual + cron), and holiday wishes (text + HTML footer, portal body too).
  The footer is de-duplicated if a body already ends with the domain.
- **Holiday greeting card photo, body, test send and preview** now use the
  set school name and motto from `school_profile` instead of a hardcoded
  "Mukuyu Junior School" (preview reads them from the workspace profile).
- No wishes were resent for this change — Ian verifies with the
  "🧪 Test send to one person" option.

## Email From header = set school name (2026-12-25)
Ian: email headers must match the school name, not SYSTEM AUTOMATIC
NOTIFICATIONS. `emailFromHeader(schoolName, EMAIL_FROM)` in
`src/lib/school/email-footer.ts` keeps only the address from EMAIL_FROM and
sets the display name to `school_profile.name` exactly as set (fallback
MUKUYU JUNIOR SECONDARY SCHOOL). Applied to holiday wishes/test-send,
central `sendEmail` (passwords, codes, notifications/newsletters, reports,
timetables), QR parent-feedback direct sends, and backup emails. Portal
notifications still show SYSTEM AUTOMATIC NOTIFICATIONS; holiday body still
signed SYSTEM AUTOMATIC NOTIFICATIONS above the school-name/domain footer.
No wishes/emails were resent for this change — Ian verifies via test-send.

## Colourful calendar: month/year shifting + downloads (2026-12-25)
Ian's screenshot showed the calendar with empty space below it. The calendar
now fills that space and is much more visible/colourful for everyone
(super admin, admin, teacher, parent, student — dashboard Overview section
and the 📅 Calendar tab):
- **School name** (as set in Settings, e.g. MUKUYU JUNIOR SECONDARY SCHOOL)
  at the top and bottom of the calendar, with mukuyujs.schoolportal.eu.cc.
- **Month + year shifting buttons** at the top AND bottom: « previous year,
  ‹ previous month, next month ›, next year », a red ● Today button, plus
  month and year dropdown pickers.
- **Clickable year strip**: all 12 months in their own colours with holiday
  counts (🎉), current month ringed in gold.
- **Colourful grid**: gradient header that changes per month, navy/red
  weekday headers, weekend shading, every holiday day filled with its own
  occasion gradient + emoji + name, today solid red, selected day gold-ringed.
- **Tap any day** for its detail panel; "Holidays in <month>" list and
  clickable "Coming holidays" jump straight to that month/day; legend included.
- **Download options** for the year being viewed: 📱 Phone/Google (.ics,
  imports into phone/Google/Outlook calendars), 📊 Excel (.csv), and
  🖨 Print / Save PDF (colourful printable page with school name, motto and
  domain; falls back to a downloadable .html if popups are blocked).
- Pure helpers in `holiday-wishes.ts` (`shiftCalendarMonth/Year`,
  `occasionsInMonth`, `holidayCountsByMonth`, `buildHolidayCalendarIcs/Csv/
  PrintHtml`) are unit-tested. No wishes/emails were resent for this change.

## Kenya school term dates on the calendar (2026-12-25)
Ian asked for school term dates for every year they are available, searched
from Ministry of Education / education sources. New `src/lib/school/term-dates.ts`
holds published years (add a year there when the Ministry circular appears;
calendar/downloads/print pick it up automatically, unpublished years show a
"not published yet" note):
- **2027 (junior vs senior split)** — Ministry circular REF:
  MOE.HQS/3/13/3/ VOL III, 19 Oct 2026 (PS John L. Ololtuaa), republished in
  full by Teachers Arena/Education Board, reported by Education News, The
  Kenya Times, Pulse Kenya, CBC Guide, Teachers Updates (all agree). No 2027
  circular PDF found on education.go.ke itself. Junior: Term 1 4 Jan–9 Apr
  (14 wks), half-term 19–28 Feb, April holiday 10 Apr–2 May, Term 2 3 May–
  30 Jul, half-term 9–20 Jun, August holiday 31 Jul–29 Aug, Term 3 30 Aug–
  5 Nov, KPSEA/KILEA/KJSEA/KPLEA 1–5 Nov, December holiday 8 Nov–3 Jan 2028.
  Senior: Term 1 4 Jan–2 Apr (13 wks), April holiday 3 Apr–2 May, Terms 2/3
  same as junior, KCSE 8–26 Nov, December holiday 6 Nov–3 Jan 2028.
- **2026 (one calendar, all levels)** — Ministry circular 9 Oct 2025 (PS
  Julius Bitok); Term 1 opening Mon 5 Jan 2026 per Ministry press release
  2 Jan 2026 (education.go.ke; circular table prints 6 Jan). Term 1 5 Jan–
  2 Apr, Term 2 27 Apr–31 Jul, Term 3 24 Aug–23 Oct, KPSEA/KJSEA/KCSE
  Oct–Nov, December holiday 26 Oct–1 Jan 2027.
Shown for everyone on the 📅 Calendar tab: 🏫 opening/closing markers in the
grid, month list, selected-day detail, "School term now" (junior + senior),
full junior/senior term tables with source note, and included in PDF, print
page, .ics and CSV downloads. No wishes/emails resent.

## Calendar download year + compressed pages (2026-12-25)
Download/Print tabs have their own **Year selector** (independent of the month
being viewed) and **Months per page: 4 per page (3 pages, A4 landscape, 2×2)
or 2 per page (6 pages, A4 portrait)** — no more 12-page PDF. PDF is vector
(jsPDF, compressed, metadata, navy/green/red + gold header, month colour
bands, rounded date cells, gold ring on term opening/closing days, holiday +
term-date list under each month, page numbers, school name + domain footer)
plus a final Kenya term-dates page (junior + senior) when published for the
chosen year. Print page uses the same 2/4-per-page grouping with page breaks.
.ics/CSV also follow the selected download year and include term dates.

## Automatic reliability / catch-up (2026-12-26)
Ian's Boxing Day screenshot (06:20 EAT) showed no 05:30 send: the system had
exactly one attempt per slot (Vercel cron `30 2` / `30 14` UTC), Hobby cron
fires anywhere within the scheduled hour and failed runs are not retried, and
`runHolidayWishes` only ever sent the *current* slot — a late/missed/failed
morning run was lost forever, and a failed email row blocked retry.
Fix: `dueHolidaySlots()` (slot 1 due 05:30, slot 2 due 17:30 Africa/Nairobi;
cron source widens to 05:00/17:00 for Hobby within-hour firing) and every run
sends **all due slots**, deduped by the `holiday_wish_deliveries` PK, so
already-sent wishes are never resent. Backup catch-up crons added
(`30 5` / `30 17` UTC = 08:30 / 20:30 EAT, no-ops when already sent), plus an
opportunistic portal-shell trigger (`maybeSendDueHolidayWishes`, idle,
once/session, DB claim in migration 0070 `holiday_wish_runs`, 30-min reclaim)
so the first visit after a due slot sends even if cron/CRON_SECRET failed.
Failed/stale-pending emails now retry on the next run. Manual "Send today's
wishes now" still force-resends only the current slot's email; a caught-up
earlier slot is deduped, not force-resent. Test-send, SYSTEM AUTOMATIC
NOTIFICATIONS portal sender, email From = set school name and the
school-name + mukuyujs.schoolportal.eu.cc footer are unchanged.
⚠️ Merging mukuyujs main deploys production + migration 0070 — Ian approval.
Parent: verify CRON_SECRET is set in Vercel production env (cron route 503s
without it; the opportunistic trigger covers that case but cron is primary).
No wishes/emails were resent for this change.

## Approved photo format for ALL wishes + EAT send times + term dates (2026-12-26)
Ian approved the Boxing Day final4 photo and asked: every wishes photo in
that format, East African Time (Kenya) everywhere, super admin can adjust
sending times, automatic preview that changes automatically, and only ONE
email for school term dates. Do not resend wishes; test-send to the admin
email only so Ian can see it.
- **Photo format (all occasions):** full-bleed school + learners photo,
  coloured extra-bold wishes ON the photo, school name/motto and
  mukuyujs.schoolportal.eu.cc link on the photo, occasion motif (gifts
  Boxing Day, tree Christmas, fireworks New Year, flag colours Jamhuri/
  Madaraka, crescent Eid/Ramadan, flowers Mother's/Women's Day, etc.).
  Banners are 1200×675 JPEGs in `public/holiday-banners/<occasion>.jpg`
  (custom occasions use `generic.jpg`; term notices use `term.jpg`).
  Christmas/Boxing Day approved bytes stay bundled server-only; other
  banners are fetched once from the public asset and cached in-module,
  with generic banner then generated PNG as fallbacks — bundle stays sane.
  Regenerate with `scripts/make-holiday-banners.py`.
- **East African Time:** scheduling, countdown, preview, delivery log and
  the Settings card all use Africa/Nairobi (EAT); the card shows the
  current EAT time.
- **Adjustable send times:** Settings → Holiday wishes → first/second send
  time (EAT), validated (first earlier than second), saved in
  `holiday_wishes_settings.settings.sendTimes`. Due-slot catch-up, backup
  crons and the opportunistic portal trigger all respect the adjusted
  times; cron schedules in vercel.json stay fixed, so a time far outside
  the cron windows relies on the first portal visit after it is due.
- **Automatic preview:** follows today's occasion, else the next, updates
  by itself when the EAT date/settings/send times change, and shows the
  actual greeting photo, From header, footer and send times. Picking an
  occasion in the test box overrides until reload. Delivery log refreshes
  automatically every minute.
- **Term dates — one email only:** on a term opening/closing day the system
  sends exactly ONE email + ONE portal notice per recipient (junior/senior
  merged when same date; dedupe key `term-<term>-<opens|closes>-<date>`,
  slot 1), at the first send time. Never twice daily, never force-resent
  by "Send today's wishes now". Toggle in Settings (`termDateNotices`).
