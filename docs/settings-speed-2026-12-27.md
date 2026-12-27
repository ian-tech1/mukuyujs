# Settings/tabs scroll speed (Ian 2026-12-27)
Settings ~1741 controls: most cards eager + LazyCard rootMargin 1600px mounted
cards far ahead while scrolling; 200 mark-history rows fetched/rendered at once;
term editor + role per-person tables always expanded.
Fix: 26 LazyCards (500px margin), wrapper-only content-visibility:auto +
contain-intrinsic-size (never page root), history collapsed + fetch-on-open +
25-row pagination, role blocks + term periods collapsed in <details>,
phone splash lighter (no comets/dust/rays/motes, 8 orbitals, 2 ribbons;
full circular rotating logo/rings/aurora kept), wishes bg kept. SW v11.
Base: settings-view from force-clean upload, styles/test/pwa/SW from
wishes-bg upload — DIFF vs current main before upload, apply hunks only.
