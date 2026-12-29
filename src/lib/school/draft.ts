// Draft protection (2026-12-29 speed3): persist unsaved form values for
// marks/settings (and other editable views) to sessionStorage, throttled,
// so eviction under the hard keep-alive cap, reload, or Android discarding
// the tab does not lose typed work. Cleared on form submit. Password, file
// and hidden fields are never stored. Learner marks stay on this device
// session only — never sent anywhere by this module.
const MAX_DRAFT_BYTES = 200_000;
const timers = new Map<string, number>();

function key(userId: string, view: string) {
  return `mukuyu-draft:${userId}:${view}`;
}
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
function fields(container: HTMLElement): Field[] {
  return Array.from(container.querySelectorAll<Field>("input,select,textarea")).filter((el) => {
    const t = (el as HTMLInputElement).type;
    return t !== "password" && t !== "file" && t !== "hidden" && t !== "submit" && t !== "button";
  });
}
function fieldKey(el: Field, index: number): string {
  return el.name || el.id || `${el.tagName.toLowerCase()}:${index}`;
}
export function captureDraft(container: HTMLElement | null, userId: string, view: string): void {
  if (!container || !userId) return;
  try {
    const values: Record<string, string | boolean> = {};
    fields(container).forEach((el, i) => {
      const input = el as HTMLInputElement;
      values[fieldKey(el, i)] = input.type === "checkbox" || input.type === "radio" ? input.checked : el.value;
    });
    const raw = JSON.stringify({ at: Date.now(), values });
    if (raw.length <= MAX_DRAFT_BYTES) sessionStorage.setItem(key(userId, view), raw);
  } catch { /* storage full/private mode: pinning still protects in-session */ }
}
/** Debounced capture so typing/scrolling never pays serialisation per key. */
export function scheduleDraftCapture(container: HTMLElement | null, userId: string, view: string): void {
  const k = key(userId, view);
  const old = timers.get(k);
  if (old) window.clearTimeout(old);
  timers.set(k, window.setTimeout(() => { timers.delete(k); captureDraft(container, userId, view); }, 800));
}
export function clearDraft(userId: string, view: string): void {
  try { sessionStorage.removeItem(key(userId, view)); } catch { /* ignore */ }
}
export function hasDraft(userId: string, view: string): boolean {
  try { return sessionStorage.getItem(key(userId, view)) !== null; } catch { return false; }
}
/** Restore saved values into a freshly mounted view. Returns count restored.
 *  Uses the native value setter + input/change events so React controlled
 *  inputs pick the values up. Only fills fields whose value differs. */
export function restoreDraft(container: HTMLElement | null, userId: string, view: string): number {
  if (!container || !userId) return 0;
  let parsed: { values?: Record<string, string | boolean> } | null = null;
  try { const raw = sessionStorage.getItem(key(userId, view)); parsed = raw ? JSON.parse(raw) : null; } catch { return 0; }
  if (!parsed?.values) return 0;
  let restored = 0;
  fields(container).forEach((el, i) => {
    const saved = parsed!.values![fieldKey(el, i)];
    if (saved === undefined) return;
    const input = el as HTMLInputElement;
    if (typeof saved === "boolean") {
      if (input.checked !== saved) { input.checked = saved; el.dispatchEvent(new Event("change", { bubbles: true })); restored++; }
      return;
    }
    if (el.value === saved) return;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, saved); else el.value = saved;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    restored++;
  });
  return restored;
}
