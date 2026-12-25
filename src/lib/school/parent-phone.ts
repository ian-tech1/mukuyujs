export function normalizeParentPhone(v:string){return String(v??"").trim().replace(/\s+/g," ").slice(0,40)}
export function isValidParentPhone(v:string){const p=normalizeParentPhone(v);return /^[+()\d .-]{6,40}$/.test(p)&&p.replace(/\D/g,"").length>=6}
export const PARENT_PHONE_REQUIRED="Phone number is required for a parent account. Enter a valid phone number with at least six digits.";
