# Final polish — 2026-12-26 live errors

1. **Settings holiday wishes literal send times** — the "Today" line in
   `holiday-wishes-card.tsx` was a template literal containing
   `{s.sendTimes.slot1} & {s.sendTimes.slot2}` without `$`, so it rendered
   literally. Now `${s.sendTimes.slot1} & ${s.sendTimes.slot2} EAT`
   (e.g. "wishes auto-send 05:30 & 17:30 EAT", East African Time).
   The countdown line's JSX `{s.sendTimes.slot1}` was already correct.
2. **Timetable/Documents tab backgrounds faint/plain** — timetable used muted
   teal/blue/purple and documents slate grey `#64748b`, washing out under the
   holiday layer vs other tabs. Now vivid related themes: timetable
   orange/blue/yellow with 🕐📅 clock+calendar motif; documents
   amber/red/blue with 📁🗂️ folder motif. `styles.css` adds a stronger
   edge gradient (62/56/52%), denser grid and larger dual motif
   (opacity .34) for these two tabs only; centre stays clear for text,
   no blur/filter, print-hidden.

Verification: `tsc --noEmit` clean; `tab-background.test.ts` 6/6 pass
(incl. new strong-theme + no-literal-braces regression tests).
Note: `tab-background.test.ts` is not in the `npm test` list — run it
directly or add it when uploading. Full files from master-web base —
diff vs current main before upload, apply only these hunks if main moved.
Nothing merged/deployed/sent.
