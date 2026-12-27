# Exact old tab colours restored (2026-12-27)

Ian rejected the 26-Dec invented per-tab palette ("not the type of
background colours I want; look at the tab response from 3 days ago").
No mukuyujs commits on 24 Dec; reference is the pre-25-Dec tree
(f8c737a, 25 Dec 06:07 EAT).

- Tab/save/print splash: exact welcome `.portal-loading` night-sky +
  `--portal-user-glow-a..d` (school appearance navy/info/brass/good,
  fallbacks #20c9e8/#5268ef/#f3b747/#d74db8). Invented `--splash-a/b/c`
  tint removed — it was overriding the welcome background.
- Persistent tab scene/skeleton/band/header: old per-section
  `--portal-beam-a/b/c` + `--portal-glow-a..d` (13 sections in
  styles.css, defaults #19c4e7/#cf4fd2/#416ce5), copied from the
  computed `.portal-animated-background` vars on each tap so the
  body-level layer matches the section. 18 backdrop scenes unchanged.
- Themes now carry only key/motif/headline/pattern (related identity,
  no colours). Exact rotating centre logo/orbital rings, seconds
  control (0.5–10s, default 2s) and phone-light speed unchanged.
- Service worker cache `v6-old-colours-20261227`.
