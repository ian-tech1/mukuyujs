# Download speed + calendar specific dates (2026-12-25)

Ian: "Improve on downloading speed across. On calendar downloaded improve on
it too and include the holidays and term dates on it for specific dates."

## Why downloads felt slow
- The full-screen "Preparing your download" overlay appeared instantly and,
  for most buttons, stayed up to 12 seconds (only Analysis dispatched the
  ready event) — the file was ready long before the overlay cleared.
- The jsPDF/QR chunks were fetched only after the tap, on a slow phone
  connection.
- Repeat downloads regenerated/refetched everything; document blob URLs were
  revoked at 0 ms, which can cancel a download and force a retry.

## Fixes
- `src/lib/school/download-file.ts` (new): shared `saveBlobDownload` /
  `saveTextDownload` (immediate save, 4 s URL lifetime, ready event) and
  `prefetchPdfLibraries()` (jsPDF + QR warmed on intent; skipped on
  save-data/2G so it never steals a slow connection).
- Overlay: shows only after 350 ms, clears 250 ms after ready, hard cap 4 s;
  prefetches PDF libraries on hover/focus/touch of any download button.
- `pdf.ts`: every `doc.save` now dispatches the ready event (report cards,
  merit lists).
- Documents: blob cached per document — repeat download/preview instant.

## Calendar download
- PDF/ICS/CSV cached per year/layout: repeat download instant; PDF button
  shows "Preparing PDF…" and prefetches on hover/focus/download-tab open.
- Under every month: every holiday and term date by specific date
  (e.g. "25 Dec: Christmas Day", "4 Jan: Term 1 opens (2027-01-04 to …)"),
  sorted by day, font auto-shrinks so nothing is truncated (was sliced).
- New final PDF page: all holidays & special days with specific dates and
  weekdays, followed by the Kenya term-dates page (junior + senior).
- Print calendar: term-date cells gold-outlined with the term label inside
  the cell; holiday names inside cells; month lists use specific dates.
- ICS/CSV already carried holidays + term dates per specific date; unchanged
  apart from caching.

No emails/wishes resent. Merging `ian-tech1/mukuyujs` main deploys
production — Ian approval needed.
