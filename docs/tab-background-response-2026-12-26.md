# Per-tab background response restored (2026-12-26)
Ian: every tab had a related background response when tapped; return it without slowing tabs. ALL tabs.
- One delegated pointerdown listener (capture, passive) covers drawer, dashboard sub-tabs, parent dashboard, settings, calendar download/print, analysis/report tabs, music/install — any button/link/tab site-wide.
- Related theme per tab (colour gradient + motif) on ONE fixed translucent layer (z65, under holiday bg z70, pointer-events none); CSS variables set imperatively, opacity/transform pulse 450ms. No React re-render, no blur/filter, print-hidden, reduced-motion respected.
- Instant gold pressed outline on tapped tab. Portal navigate also applies main-view theme.
- Unknown tabs get a stable palette colour from label — every tab responds.
