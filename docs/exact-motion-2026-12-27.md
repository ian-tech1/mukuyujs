# Exact welcome motion on tabs + display-seconds control (2026-12-27)

Ian: tab splash was not the exact movements as when the link opens —
centre logo usually rotates, orbital rings too; some tabs not working;
still slow; add a button to control seconds the tab background displays.

## Root cause
- #156 recreated motion: conic ring spun but logo stayed upright, orbitals
  drifted instead of orbiting. Welcome (`routes/index.tsx` OpeningIntro)
  uses `.portal-loading.portal-loading-opening.portal-opening-link` +
  `PortalLoadingBackdrop openingOrbitals`; `.portal-loading-orbit`
  (logo inside) rotates, atom/glint/card orbital rings rotate.
- Some tabs missed: main navigation relied only on the delegated
  pointerdown listener; `navigateToView` never called the splash.

## Fix
- Tab/save/print splash now reuses the exact welcome classes + backdrop
  markup (32 orbitals, atom, glints, ribbons, stars, comets, motes) with
  related tab colours/motif/headline. No new animation invented.
- `navigateToView` calls `showActivitySplash(item)` directly on
  pointerdown (incl. re-tap); delegated listener still covers minor/
  parent/settings tabs, save/print. Download keeps its overlay.
- Settings (super admin, Portal backdrop scenes): "Tab background
  display time" slider + 0.5/1/2/3/5/10s buttons, range 0.5–10s,
  default 2s. Persisted school-wide in appearance JSON
  (`tabSplashSeconds`, clamped server-side in `safeAppearance`, no
  migration) + localStorage mirror for instant first tap.
- Opening splash displays exactly the chosen seconds; content loads
  behind it, pointer-events none — duration never blocks/slows the tab.
  Save/print keep existing caps. Reduced-motion: short/static.
- Speed: pre-mounted splash (built at install), imperative text/vars
  only, no React re-render, animations paused while hidden, fewer
  orbitals/motes on phones, rotation remains visible.
- SW cache `v5-exact-motion-20261227`.

Tests: tab-background 14/14, tsc --noEmit clean. No wishes/emails sent.
