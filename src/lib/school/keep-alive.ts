// Keep-alive trimming with dirty guard (2026-12-29): views with unsaved
// form inputs are pinned and never evicted; only clean views count toward
// the cap, oldest clean evicted first. Current view always kept.
export function trimKeepAlive(views: string[], current: string, dirty: ReadonlySet<string>, cap = 4): string[] {
  const ordered = [...views.filter((v) => v !== current), current];
  const clean = ordered.filter((v) => !dirty.has(v));
  const keepClean = new Set(clean.slice(-cap));
  return ordered.filter((v) => v === current || dirty.has(v) || keepClean.has(v));
}
