# Force-clean + speed (Ian phone screenshot 2026-12-27 08:31 EAT)

Diagnosis: PR #159 hid `.tab-bg-layer`/holiday/scene layers but left
`.portal-page-content::before/::after` in source — Settings ::after was
`repeating-conic-gradient` rays + radial circle, ::before nebula/glows,
plus tab-skeleton banner/filters/rows grid. That is exactly Ian's screenshot.
Phone may also have held the pre-#159 bundle.

Fix:
- Deleted at source: page-content pseudo scenes (all sections), background
  scenes 0-17, nature scene, tab-bg layer/pattern/flow/garland/motif/band,
  holiday background/flow, cosmic-sky root gradient, dead `ensureLayer()`.
  Content is clean solid paper; final high-specificity guard also kills any
  legacy layer markup from a cached bundle. Splash only: exact old welcome
  colours, rotating centre logo + orbital rings, seconds control unchanged.
- Settings: LazyCard artificial delays removed (Automation was 3600ms);
  IntersectionObserver-only mount near viewport. Tab skeleton is now a clean
  header card (no banner/filters/rows grid).
- Speed: Settings chunk prefetched first, idle stagger 120ms→25ms, idle
  timeout 4000→1200ms, drawer stagger 40→15ms.
- SW force update: cache `v8-force-clean-20261227`, registration
  `/service-worker.js?v=8-force-clean-20261227` + updateViaCache none,
  waiting worker gets SKIP_WAITING (install already skipWaiting, activate
  clients.claim + deletes all old mukuyu caches), controllerchange reloads
  once per version (sessionStorage key includes version, so a previous
  reload cannot block this one).

All tabs (Ian follow-up): every Suspense fallback is null, instant
skeleton shell and TabSkeleton deleted, keep-alive uncapped for visited
tabs, Settings pre-mounted hidden, LazyCard placeholder null. Splash is
the only first display; real content behind/under it.
