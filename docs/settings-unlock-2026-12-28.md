# Settings scroll splash + Unlock/Hide all (2026-12-28)
Ian: Settings detected "Opening" while just scrolling; everything hidden;
add button to unlock every tab or hide every tab.
Root cause: delegated splash fired on pointerdown, so a scroll starting on
a Settings card header/button read as a tap.
Fix: pointerdown only records; splash on click only if finger stayed within
12px and page did not scroll (pointermove/pointercancel guard). Main drawer
tabs keep instant pointerdown splash; dedupe stops click restarting it.
Super admin: 🔓 Unlock all tabs / 🙈 Hide all tabs at top of Settings —
opens/closes every section incl. nested details, mounting staggered,
closing keeps unsaved edits. SW v15.
