/** Quote every exported cell and neutralize strings Excel or LibreOffice may treat as formulas. */
export function spreadsheetCsvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  const firstVisibleCharacter = text.trimStart().charAt(0);
  const startsWithControlCharacter = text.length > 0 && text.charCodeAt(0) <= 0x1f;
  const formulaLike = ["=", "+", "-", "@"].includes(firstVisibleCharacter);
  const safeText = typeof value === "string" && (formulaLike || startsWithControlCharacter) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""').replaceAll("\r", " ").replaceAll("\n", " ")}"`;
}
