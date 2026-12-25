# Fix errors — Settings hang, overlay, pagination (2026-12-25)

- **Overlay blocking tabs:** flash messages no longer show the full-screen
  activity overlay (it blocked taps 650ms after every save). Activity overlay
  is now pointer-events-none, auto-clears after 12s if an action stalls, and
  is cleared immediately when switching tabs. Tab-opening overlay shortened
  650ms → 300ms and no longer forces a synchronous flushSync render.
- **Settings hang:** heavy super-admin cards (parent logins, device sync,
  offline sync, holiday wishes, welcome page, appearance, automation) mount
  only when scrolled near (IntersectionObserver, 800px margin) instead of
  ~20 cards + API loads at once. Holiday card countdown re-renders every
  30s (was every 1s) and pauses when the tab is hidden.
- **Pagination:** parent-login audit list 10/page with Prev/Next; holiday
  delivery log 20/page with Prev/Next (was rendering every row).
- Term dates: confirmed shown in scanned-report parent dashboard
  (Calendar & term dates tab, HolidayCalendar with Kenya term dates) and
  portal Calendar tab.
