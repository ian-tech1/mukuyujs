# Tab auto-response background (2026-12-26)

Ian: tapping tabs had no auto-response background like the one when the
link first opens. Clarified: each tab's background must be RELATED TO
THAT TAB (not the splash/holiday copied everywhere), at the same
quality/strength/instant response as first-open.

## Root cause
First-open is a full-screen dark scene (`OpeningIntro` +
`PortalLoadingBackdrop`, aurora/ribbons/stars/orbitals) plus the holiday
layer (garland, large HAPPY BOXING DAY headline rows flowing down,
corner motif, ribbon). The old tab layer was only faint translucent
edge gradients (transparent centre, motif 0.2 opacity bottom-right, no
headline/garland/scene), mostly hidden under opaque white cards, under
the holiday layer, fading in from 0.55 opacity. Re-tapping the current
tab early-returned with no background at all, and a direct load showed
no tab background until something was tapped.

## Fix
- `src/lib/school/tab-background.ts`: every tab theme now carries its
  own motif + headline + pattern (marks blue grid/✏️, timetable
  clock/🕐📅, documents folder/📁🗂️, calendar dates/📅, analysis
  chart/📊, reports certificate/🏆, learners 🎓, staff 👩‍🏫, mail ✉️,
  settings gear/⚙️, services 🛎️, textbooks 📚, notifications 🔔,
  newsletters 📰, parents feedback 💬, students progress 📈, mark
  lists 📋, overview school/🏫, plus download/print/save/preview/
  selections/layout/colours/links/account/contact/attendance/results).
  One fixed layer built once; pointerdown (capture) swaps
  text/CSS-vars/dataset imperatively — instant in the tap, no React
  re-render, persists as the tab's background, re-tap pulses again.
  Ordinary controls pulse the current tab scene instead of switching
  to an unrelated theme. Direct load/refresh/back-forward on
  `/portal?view=…` applies that tab's scene. Keyboard click fallback.
  Pauses on scroll/hidden; reduced-motion static.
- `src/styles.css`: strong related gradient (centre clear for text),
  garland strip, related pattern per tab, large horizontal headline
  rows flowing downwards (phone opacity 0.28/0.20 vs old holiday phone
  rows 0.09/0.07), big corner motif (0.34–0.36). Transform/opacity
  only, no blur/filter/particles, print-hidden. Holiday layer stays
  subtle above (z70); tab scene z65; instant shell z67.
- `src/routes/portal.tsx`: re-tapping the current tab applies its
  background; instant shell + Suspense skeleton carry the tab headline
  banner; shell hands over on React commit (6s safety net, not 1.5s);
  header Notifications/Newsletters navigate on pointerdown; gate is a
  plain object (no useMemo after early returns, React #310).
- `src/components/school/scanned-parent-dashboard.tsx`: parent tabs
  carry exact `data-tab-bg` (calendar/account/notifications/contact).

Preserved: QR caption, term-dates editor, password-reset email, role
blocks, holiday wishes/send-times, keep-alive/cache-first/speed work.
No wishes/emails sent, no data changed, not merged/deployed here.

## Verify
- `npx tsc --noEmit` clean.
- `node --test src/lib/school/tab-background.test.ts
  src/lib/school/holiday-theme.test.ts
  src/lib/school/portal-navigation.test.ts` — 14 pass, incl. distinct
  motif/headline/pattern per main tab and label resolution for drawer,
  sub-tabs, parent tabs, download/print/save controls.

Parent: files are full files from the master-web cumulative base
(main through PR #151) — diff against current main before upload.
