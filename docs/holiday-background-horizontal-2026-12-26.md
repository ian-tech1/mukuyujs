# Holiday background: large horizontal headline flowing downwards (2026-12-26)

Ian: "The related background for the website should match the related
holiday, I expected to see something like HAPPY BOXING DAY, the word should
be moving downwards but written horizontally using more large Font."

Root cause: on 26 Dec the Christmas-season theme overrode Boxing Day, and
the flowing name was small vertical text columns at the edges.

Changes:
- Exact-day holiday always wins: 26 Dec = 🎁 HAPPY BOXING DAY (gifts motif,
  red/gold), 24 Dec Christmas Eve, 25 Dec Merry Christmas, 31 Dec New
  Year's Eve, 1 Jan Happy New Year <year>. Season themes only fill
  1–23 Dec, 27–30 Dec (Christmas + New Year) and 2 Jan.
- Flowing name is now large HORIZONTAL headline rows (uppercase, weight
  900, clamp 2.4–4.8rem desktop / 1.9–2.7rem phone, gradient in the
  holiday colours) gently falling DOWNWARDS across the background,
  5 staggered rows desktop alternating headline / occasion name,
  pointer-events none, opacity 0.13–0.17 so content stays readable.
- Motif/colours per holiday: gifts Boxing, snow/tree Christmas,
  fireworks New Year, Kenyan flag Jamhuri/Madaraka/Mashujaa, crescent
  Eid/Ramadan/Mawlid/Islamic New Year, flowers Mother's/Women's Day,
  hearts Valentine's, book/apple Teachers' Day, leaves Mazingira.
  Moving tree only in Christmas season; Boxing Day gets a gift corner.
- Phone-light: 3 rows, transform/opacity only, no blur/shadow/filter,
  pauses on scroll/touch/pointerdown and hidden tab, still (static rows
  visible) under reduced-motion / portal motion setting, super-admin
  background toggle unchanged.

Verification: holiday-theme tests 2/2 + holiday-wishes tests pass,
tsc --noEmit clean. Not merged/deployed; merging mukuyujs main deploys
production. styles.css is a full file — diff vs current main (PR #144
speed / PR #145 wishes) before upload; holiday-background.tsx likewise.
