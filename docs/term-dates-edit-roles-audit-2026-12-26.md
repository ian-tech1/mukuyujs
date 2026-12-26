# Term dates editing, Ministry check, report auto-dates, roles audit (2026-12-26)

## Are term dates automatically updated from the Ministry?
No — and they cannot honestly be: the Ministry of Education publishes term
dates as circulars/press releases, with no public API or feed to subscribe
to. Built-in 2026/2027 dates come from the circulars cited in
`src/lib/school/term-dates.ts`.
What the system now does instead:
- Settings → 🏫 Kenya term dates editor (Super Admin): edit any year/level
  (junior/senior/all), term/half-term/holiday/assessment/exam periods,
  opening/closing dates; add a year the Ministry has not published yet;
  reset a year to built-in Ministry dates. Saved in `term_date_overrides`
  (migration 0071), overriding built-in dates in the Calendar tab,
  downloads/print/ICS/CSV, term opening/closing notices (still ONE email +
  one portal notice per event), and report auto-dates.
- "🔎 Check Ministry updates" fetches the official education.go.ke pages,
  reports whether term-date text is present, and links them for the Super
  Admin to confirm. It never applies dates by itself.

## Report cards auto dates
"📅 Auto select opening & closing dates from term dates" in Report cards and
in Settings → Report dates: closing = selected term's last day, opening =
next term's first day (junior dates, edited dates included), saved to the
year/term report dates so preview + PDF use them; still editable afterwards.

## Roles/controls audit (code)
- Role-access policy: super admin outside policy (always full), deputy row
  separate from admin, per-person download blocks (reports/analysis/mark
  lists) remove download only, never grant; parentDetails locked to
  admin/deputy/teacher groups. Enforced in UI (reports/analysis/marklists/
  family results downloads, view tabs) and server (parent contacts/backup
  exports, family results, QR guest view).
- Privileges: settings/staff/import/calendar flags for admins, deputy
  delegations, super-admin-only controls (role policy, holiday wishes,
  school name, backups, term-dates editor) all server-checked.
- FIXED: unknown stored role fell back to "teacher" (fail-open). Now fails
  closed: actor is rejected; staff list shows least-privilege display role.
- Admin/data actions (not code): duplicate staff rows/accounts, "Testing
  settings" teacher + test messages visible to parents, empty timetable,
  missing marks — clean in portal. Android offline app does not yet read
  per-person download blocks or edited term dates.
