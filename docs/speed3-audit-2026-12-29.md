# Speed3 audit — why Settings got slower after PR174/175/176
1. Dirty pinning never cleared: onInput/onChangeCapture on all 19 views, clear only on form submit; most Save = plain buttons. Any search/select/typing pinned that tab mounted forever; trimKeepAlive cap counted only clean views, dirty uncapped -> DOM/memory grew with use = "becoming more slow".
2. gate object recreated every portal render -> memo() on all mounted tabs defeated; drawer/notice/count changes re-rendered every keep-alive view incl Settings ~1741 controls.
3. Settings rootMargin 900px mounted 3-4 heavy sections ahead in bursts during scroll; once mounted never unmounted, mounted content had no content-visibility.
4. Drawer-open prefetched ALL visible tab chunks @60ms; idle warmed 6 chunks incl Settings — CPU/network competing with tap/scroll on Redmi.
5. Holiday fixed overlay + music dock: already pause-on-scroll / deferred iframe; minor phone paint trim only. Splash unchanged per Ian. Workspace payload unchanged (gate ws) — stable identity stops re-render cascade.
Fix: hard total cap 4 (max 2 pinned), only editable views pin, draft persistence marks/settings (sessionStorage, 800ms debounce, no passwords, restore on remount, clear on submit), stable gate, Settings 300px + mounted content-visibility, prefetch trimmed, SW v27.
Caveats: plain-button Save does not clear draft (restore may re-apply same/stale values on remount — verify live); Settings fields mounting after 350ms restore window may miss restore; CI tsc/build must verify (staging only, draft/keep-alive tsc-clean standalone).
