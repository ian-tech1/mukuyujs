// Keep-alive trimming with dirty guard + HARD total cap (2026-12-29 speed3).
// Regression: dirty cleared only on form submit, but most Save controls are
// plain buttons, so every typed/searched view stayed pinned forever and
// mounted tabs accumulated uncapped - phone got slower the longer it was
// used. Now total mounted views never exceed cap (current + most-recent
// dirty up to maxPinned + newest clean fill). Dirty views evicted beyond
// maxPinned have drafts persisted first (draft.ts), restored on return.
export function trimKeepAlive(views: string[], current: string, dirty: ReadonlySet<string>, cap = 4, maxPinned = 2): string[] {
  const ordered = [...views.filter((v) => v !== current), current];
  const keep = new Set<string>([current]);
  for (const v of ordered.filter((v) => v !== current && dirty.has(v)).slice(-maxPinned)) keep.add(v);
  for (let i = ordered.length - 1; i >= 0 && keep.size < cap; i--) {
    if (!dirty.has(ordered[i])) keep.add(ordered[i]);
  }
  return ordered.filter((v) => keep.has(v));
}
/** Views whose inputs are real unsaved school data worth pinning/drafting.
 *  Search/filter-only views must NOT pin: touring them accumulated DOM. */
export const EDITABLE_VIEWS = new Set(["marks","settings","learners","staff","timetable","services","notifications","newsletters","documents","parent-feedback"]);
export function isEditableView(view: string): boolean { return EDITABLE_VIEWS.has(view); }
