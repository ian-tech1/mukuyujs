# Holiday wishes — all holidays, twice daily, system sender (2026-12-25)
Cron twice daily: 02:30 UTC (05:30 EAT, slot 1) + 14:30 UTC (17:30 EAT, slot 2) -> /api/cron-holiday-wishes. Each recipient gets portal + email wish twice on the holiday; holiday_wish_deliveries keyed by slot (migration 0068) so reruns never duplicate a slot. Manual Send-now sends current slot (force email).
Sender: notifications from_user=system-automatic-notifications, scope_label and display name "SYSTEM AUTOMATIC NOTIFICATIONS" (api.ts senderName case; reply hidden for system), email From = school name as set in Settings (e.g. "MUKUYU JUNIOR SECONDARY SCHOOL <no-reply@...>", via emailFromHeader in email-footer.ts — same for every system email: holiday, central sendEmail, QR feedback, backups; SYSTEM AUTOMATIC NOTIFICATIONS stays portal sender + body sign-off only), body signed SYSTEM AUTOMATIC NOTIFICATIONS. Not sent by Ian.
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
