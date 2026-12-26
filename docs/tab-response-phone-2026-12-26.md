# Phone tab response fix (Ian screenshot 2026-12-26 09:14)

Root cause: drawer navigation waited for click + router + lazy tab chunk;
one shared Suspense boundary blanked all keep-alive tabs to "Opening…"
while the chunk downloaded at ~15 KB/s, drawer still open; related tab
background was 20-26% mixes with motif at 0.08 opacity under the holiday
headline layer, so it was barely visible.

Fixes:
- Drawer tabs navigate on pointerdown (click guard for keyboard/double),
  gold pressed state, drawer closes immediately in the tap.
- Imperative instant shell paints selected tab header + filters + rows +
  strong related gradient/motif synchronously (<100ms, no network), then
  hands over to an identical React TabSkeleton per-view Suspense fallback.
  Blank "Opening…" removed; one slow chunk no longer blanks other tabs.
- Keep-alive raised 4 -> 6 visited tabs; drawer-open prefetches all visible
  tab chunks staggered 150ms; idle warm list widened/staggered.
- Related background strengthened (40-48% edge gradients, grid pattern,
  motif 0.20, centre clear for readability); holiday headline/corner
  lightened on phones so it does not wash content. No blur/filter.
- Cache-first workspace: saved copy paints first, server refresh behind
  (stale-while-revalidate).
- Music dock chunk only when enabled and at idle, never competing with
  tab chunks on slow data. Current tab label now visible in phone header.
- Marks view data is already in the workspace; its shell/filters are the
  skeleton above, real filters/table render as soon as the chunk lands.

Verify: tsc clean; tab-background tests 4/4. Not device/live-proven —
Ian's Redmi retest is the proof. Full files from master-web cumulative
base: diff vs current main before upload, apply only these hunks if main
moved (portal.tsx, styles.css especially).
