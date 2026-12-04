import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { jsPDF } from "jspdf";
import { paintPdfLogo } from "./pdf-logo.ts";

test("PDF logo renderer recognizes JPEG bytes even when the source URL declares PNG", async () => {
  const image = await readFile(new URL("../../../public/logo.png", import.meta.url));
  const mislabeledDataUrl = `data:image/png;base64,${image.toString("base64")}`;
  const doc = new jsPDF({ unit: "mm", format: "a4" });

  paintPdfLogo(doc, mislabeledDataUrl, 10, 10, 36, 27);

  const output = doc.output("arraybuffer");
  const text = new TextDecoder("latin1").decode(output);
  assert.ok(output.byteLength > 10_000);
  assert.match(text, /\/Subtype \/Image/);
  assert.match(text, /\/DCTDecode/);
});
