# Scanned report parent dashboard
Below every scanned (QR) report card: Parent dashboard tabs — Calendar & term dates (full holiday calendar), Create parent account (phone REQUIRED, email code, learner prefilled), Notifications & newsletters (parent/all/class scoped only, no personal notices), Update contact details (request to office via Parents Feedback inbox, phone required).
Phone enforced client + server (`parent-phone.ts`) for account creation and contact requests.

## Dashboard style (2026-12-25)

Restyled like the main portal Overview dashboard: navy gradient header band (school name, welcome + learner, red bold Today holiday, gold portal button to mukuyujs.schoolportal.eu.cc), 4 summary/quick-action cards (Calendar with next holiday, Create account — phone required, Notices count, Contact), pill section tabs (Overview-style), and card panels with brass eyebrow + serif heading per section. All functions unchanged: calendar/term dates, parent account with required phone, notifications/newsletters, contact update request.

## Top header on every scanned report page (2026-12-25)
The same navy dashboard header band now also appears at the very top of each scanned (QR) report page, above Previous report cards/downloads/report card: eyebrow "Scanned report card · <school name as set>", "Welcome, parent of <learner>" with red bold Today/Tomorrow holiday, term/year + grade/stream + motto, and the gold portal button to mukuyujs.schoolportal.eu.cc. Shared component `scanned-report-header.tsx` (also used by the parent dashboard below, so both match exactly); print-hidden so the printed report card is unchanged. Order below the report card is unchanged: Write email/message to teachers first, then Parent dashboard.

## Dashboard menu (3 short lines, top left)

The top scanned-report header now has the dashboard ☰ button (three short
lines) at the top left, like the main portal drawer. It opens a navy
dashboard menu: Report card, Previous report cards, Download / print,
Write email / message to teachers, Parent dashboard, Calendar & term
dates, Create parent account (phone required), Notifications &
newsletters, Update contact details, and Access the school portal
(mukuyujs.schoolportal.eu.cc). Dashboard-section items open the parent
dashboard on that tab. Quick-link pills for the first five sit under the
header. Menu and header are print-hidden; printed report unchanged.

## Highly visible tabs (2026-12-25)

The 4 parent-dashboard section tabs (Calendar & term dates, Create
parent account, Notifications & newsletters, Update contact details)
are now large extra-bold rectangles, each surrounded by a thick red
border (`border-4 border-red-600`), in a 2-column grid on phones
(4 across on desktop) so none is cut off. Active tab stays navy.

## Fast tab response (2026-12-25)

Tabs and quick-action cards now open on `pointerdown` (touch press)
instead of waiting for the full click, with `touch-manipulation`
(no tap delay), no hover-lift transition, and an instant pressed
scale. Visited panels stay mounted but hidden, so switching back —
especially to the heavy Calendar — is instant with no remount, and
typed form details are kept. Notifications are prefetched in the
background shortly after the dashboard loads, so the Notifications
tab opens with notices already there instead of fetching on tap.

## Faster tabs, round 2 (2026-12-25)

Ian reported the tabs still responded slowly on his phone. Causes found:
(1) every tab switch re-rendered the heavy Calendar panel (month grid,
year strip, junior+senior term tables) even when it was hidden, because
visited panels stay mounted; (2) `pointerdown` + `click` both fired
`openTab`, rendering twice per tap; (3) notices prefetch ran 600 ms after
load, competing with first paint; (4) the fixed animated holiday overlay
(filters, glows, twinkling SVG lights) repainted the whole viewport every
frame over the page. Fixes: Calendar is now a lazy chunk behind a
memoised panel (prefetched when idle), one activation per tap (keyboard
click still works), notices/calendar prefetch on idle or on tab
hover/focus, and on phones the holiday overlay drops filters/shadows/
per-light animations and shows fewer particles while keeping the snow,
flowing name and moving tree (transform/opacity only).

## Phone Chrome not responding (2026-12-25 round 3)

Ian: tabs not responding in Chrome on his phone (desktop test was
instant). Causes: (1) the heavy Calendar panel mounted on page load
(default tab) even though the dashboard is far below the fold, blocking
the main thread/hydration on a low-end phone; (2) `pointerdown` fired
when a scroll gesture started, mounting heavy panels mid-scroll and
freezing taps; (3) idle prefetch of the calendar chunk + notices stole
slow mobile bandwidth/main thread; (4) the fixed animated holiday
overlay repainted continuously during scroll/taps. Fixes: Calendar
panel mounts only when the dashboard nears the viewport
(IntersectionObserver) or its tab is tapped; plain `onClick` activation
(`touch-manipulation`, no tap delay) with tap feedback urgent and panel
mount in `startTransition`; prefetch skipped on save-data/non-4g and
delayed; overlay animation pauses during scroll/touch (direct class
toggle, no re-render) and on phones drops the garland, keeps max 4
particles, slower flow/tree. Dashboard section uses
`content-visibility:auto`. Red thick-rectangle tabs, dashboard style,
phone-required and portal link unchanged.
