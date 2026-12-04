import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { jsPDF } from "jspdf";
import { paintPdfLogo } from "./pdf-logo.ts";

test("PDF logo renderer embeds the compact legacy JPEG logo under the PNG filename", async () => {
  const image = await readFile(new URL("../../../public/logo.png", import.meta.url));
  const logoDataUrl = `data:image/png;base64,${image.toString("base64")}`;
  const doc = new jsPDF({ unit: "mm", format: "a4" });

  paintPdfLogo(doc, logoDataUrl, 10, 10, 36, 27);

  const output = doc.output("arraybuffer");
  const text = new TextDecoder("latin1").decode(output);
  assert.ok(output.byteLength > 10_000);
  assert.ok(output.byteLength < 500_000, "a report with the compact default logo should not grow to multiple megabytes");
  assert.match(text, /\/Subtype \/Image/);
  assert.match(text, /\/DCTDecode/);
  assert.match(text, /\/Width 420/);
  assert.match(text, /\/Height 314/);
});
