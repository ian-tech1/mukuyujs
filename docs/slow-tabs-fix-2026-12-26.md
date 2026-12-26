# Slow tabs fix (2026-12-26 live all-tab test)

1. School Services "Opening" splash several seconds — cause: full-screen
   activity splash on every mount + ~17 sequential server queries + no
   cache-first render. Fix: no splash for opening the tab (skeleton header
   instead), in-memory stale-while-revalidate cache per account+date with
   in-flight dedupe, native snapshot shown instantly while refreshing,
   server queries parallelised in Promise.all batches.
2. Analysis "Download Merit List" preparing-download splash before content
   — cause: download overlay matched any button whose label contains
   "download", including role=tab sub-tab buttons. Fix: overlay ignores
   role=tab / data-no-download-overlay (also for PDF prefetch intent);
   Analysis sub-tabs carry the attribute. Real download buttons unchanged.
3. Settings Parent logins / Device synchronization / Offline sync still
   "Loading…" after 8s — cause: LazyCard mounted only on
   IntersectionObserver with content-visibility:auto; placeholder could
   never intersect. Fix: staggered fallback timers (0.6–3.6s), rootMargin
   1200px, content-visibility removed. Cards still load one-by-one, not
   all at once, so phones are not flooded.

Tab background response and keep-alive speed work preserved.
