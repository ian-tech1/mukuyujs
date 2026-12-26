# Main dashboard tabs/scroll speed on phones (2026-12-26)

Ian (Redmi 14C, Chrome): main tabs respond slowly, selected tab takes long
to load, scrolling janks. Cloud-desktop instant tests do not prove his phone.

## Root causes (source audit)
1. Backdrop scene interval (8s) set state on PortalPage → whole portal
   (header, drawer, current heavy view) re-rendered every 8 seconds.
2. Every tab switch showed a full-screen tab-opening overlay for 300ms:
   heavy blurred paint, covered the new tab, blocked taps.
3. Continuous full-page paint on phones: animated cosmic
   background-position, huge drifting ::before/::after gradient layers,
   every card cycling background-color (5.4s), 18 backdrop scene layers,
   backdrop-blur sticky bars/music pill, large card shadows.
4. Visited tabs unmounted: returning re-ran chunk load/refetch/recompute.
5. Communication counts refetched on every workspace object change.

## Fixes
- Backdrop scenes isolated in memoised component; static on phones.
- Tab switch: instant pending highlight + slim pointer-events-none
  progress bar; no full-screen overlay.
- Keep-alive last 4 visited tabs (hidden), evict oldest; chunk prefetch
  on drawer touch/focus and idle (skipped on save-data/2G).
- Phone CSS (<=640px): same colours/branding, animations above off,
  inactive scenes display:none, no backdrop-blur, lighter shadows.
  Desktop unchanged. No content-visibility (caused blank sections).
- Holiday overlay pauses on pointerdown too, resumes after 600ms;
  snow/flowing name/moving tree remain visible.

## Verify
- tsc --noEmit clean; portal-navigation + holiday tests 13/13.
- Ian retest: reopen portal fresh in Chrome, tap Overview/Learners/
  Marks/Analysis/Reports/Settings twice each (second visit = keep-alive),
  scroll Overview and Analysis; report if still slow + which tab.
