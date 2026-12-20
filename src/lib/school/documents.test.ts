import test from "node:test";
import assert from "node:assert/strict";
import {
  DOCUMENT_MAX_BYTES,
  documentCanPreviewInline,
  documentContentDisposition,
  sanitizeDocumentFilename,
  sniffDocumentExtensions,
  validateDocumentUpload,
} from "./documents.ts";

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);
const PDF = text("%PDF-1.7\n%fake\n");
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00);
const OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00);
const GIF = text("GIF89a....");
const WEBP = bytes(...text("RIFF"), 0x10, 0, 0, 0, ...text("WEBP"));

test("accepts every brief document family when name and bytes agree", () => {
  const cases: Array<[string, Uint8Array, string]> = [
    ["report.pdf", PDF, "pdf"],
    ["letter.docx", ZIP, "word"],
    ["old.doc", OLE, "word"],
    ["marks.xlsx", ZIP, "excel"],
    ["old.xls", OLE, "excel"],
    ["slides.pptx", ZIP, "powerpoint"],
    ["old.ppt", OLE, "powerpoint"],
    ["photo.png", PNG, "image"],
    ["photo.jpeg", JPG, "image"],
    ["anim.gif", GIF, "image"],
    ["pic.webp", WEBP, "image"],
    ["notes.txt", text("hello\nworld"), "text"],
    ["marks.csv", text("name,score\nA,9"), "text"],
  ];
  for (const [name, content, kind] of cases) {
    const result = validateDocumentUpload(name, content);
    assert.ok(result.ok, name);
    if (result.ok) assert.equal(result.document.kind, kind, name);
  }
});

test("rejects renamed executables, mismatches, empty and oversized files", () => {
  // MZ executable renamed to .pdf / .docx / .png / .txt.
  const exe = bytes(0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00);
  for (const name of ["evil.pdf", "evil.docx", "evil.png", "evil.txt"]) {
    assert.equal(validateDocumentUpload(name, exe).ok, false, name);
  }
  // Real PDF bytes under an image name, and vice versa.
  assert.equal(validateDocumentUpload("photo.png", PDF).ok, false);
  assert.equal(validateDocumentUpload("report.pdf", PNG).ok, false);
  // OOXML bytes cannot claim a legacy extension and vice versa.
  assert.equal(validateDocumentUpload("letter.doc", ZIP).ok, false);
  assert.equal(validateDocumentUpload("letter.docx", OLE).ok, false);
  // Not on the allow-list at all.
  for (const name of ["setup.exe", "archive.zip", "page.html", "script.js", "noext"]) {
    assert.equal(validateDocumentUpload(name, PDF).ok, false, name);
  }
  assert.equal(validateDocumentUpload("a.pdf", new Uint8Array(0)).ok, false);
  const oversized = new Uint8Array(DOCUMENT_MAX_BYTES + 1);
  oversized.set(PDF);
  assert.equal(validateDocumentUpload("big.pdf", oversized).ok, false);
});

test("sniffing returns the container family", () => {
  assert.deepEqual(sniffDocumentExtensions(PDF), ["pdf"]);
  assert.deepEqual(sniffDocumentExtensions(ZIP), ["docx", "xlsx", "pptx"]);
  assert.deepEqual(sniffDocumentExtensions(OLE), ["doc", "xls", "ppt"]);
  assert.equal(sniffDocumentExtensions(text("plain words")), null);
});

test("filenames are sanitised for headers and downloads folders", () => {
  assert.equal(sanitizeDocumentFilename("../../etc/passwd.pdf"), "passwd.pdf");
  assert.equal(sanitizeDocumentFilename("C:\\Users\\x\\report.pdf"), "report.pdf");
  assert.equal(sanitizeDocumentFilename('a"b\r\n.pdf'), "ab.pdf");
  assert.equal(sanitizeDocumentFilename("...hidden.pdf"), "hidden.pdf");
  assert.equal(sanitizeDocumentFilename(""), "document");
  const header = documentContentDisposition('rep"ort.pdf', false);
  assert.match(header, /^attachment; filename="report\.pdf"; filename\*=UTF-8''/);
  assert.equal(documentCanPreviewInline("pdf"), true);
  assert.equal(documentCanPreviewInline("word"), false);
});
