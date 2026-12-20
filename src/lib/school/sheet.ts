import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { imageFormatFromDataUrl } from "./image-format.ts";
import { reportLevelColor } from "./report-card-presentation.ts";

export type SheetRow = { roll?: number; fullName: string; gender?: string; streamName?: string };

export function rowsFromMatrix(matrix: string[][]): SheetRow[] {
  const cleaned = matrix.map((line) => line.map((cell) => cell.trim())).filter((line) => line.some(Boolean));
  if (!cleaned.length) return [];
  const header = cleaned[0].map((cell) => cell.toLowerCase());
  const hasHeader = header.some((cell) => /name|learner|student|gender|sex|stream|roll|adm/.test(cell));
  const body = hasHeader ? cleaned.slice(1) : cleaned;
  const find = (pattern: RegExp) => (hasHeader ? header.findIndex((cell) => pattern.test(cell)) : -1);
  const nameAt = find(/name|learner|student/);
  const rollAt = find(/roll|adm|^no\b|#/);
  const genderAt = find(/gender|sex/);
  const streamAt = find(/stream|class/);

  return body
    .map((cells) => {
      if (!hasHeader) {
        if (cells.length >= 2 && /^\d+$/.test(cells[0])) {
          return { roll: Number(cells[0]), fullName: cells[1] ?? "", gender: cells[2], streamName: cells[3] };
        }
        return { fullName: cells[0] ?? "", gender: cells[1], streamName: cells[2] };
      }
      const fullName = nameAt >= 0 ? cells[nameAt] ?? "" : cells[0] ?? "";
      const rollText = rollAt >= 0 ? cells[rollAt] : "";
      const roll = rollText && /^\d+$/.test(rollText) ? Number(rollText) : undefined;
      return {
        roll,
        fullName,
        gender: genderAt >= 0 ? cells[genderAt] : undefined,
        streamName: streamAt >= 0 ? cells[streamAt] : undefined,
      };
    })
    .filter((row) => row.fullName && !/^(name|learner|student)$/i.test(row.fullName));
}

export function parseDelimited(text: string) {
  return rowsFromMatrix(parseDelimitedMatrix(text));
}

/**
 * Split delimited text into records, honouring quoted fields that may
 * contain the delimiter, doubled quotes and embedded newlines (a plain
 * split on newlines first would shred such rows into bogus learners).
 */
export function parseDelimitedMatrix(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, "");
  const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes("\t") ? "\t" : firstLine.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (quoted) {
      if (char === '"') {
        if (body[i + 1] === '"') { cell += '"'; i += 1; }
        else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell); cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}


export type MarkSheetRow = { admissionNumber: string; fullName: string; scores: Record<string, number | null | string> };

export function parseEnteredScore(raw: string, denominator = 100): number | null {
  const value = raw.trim();
  if (!value) return null;
  const fraction = value.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (fraction) {
    const obtained = Number(fraction[1]);
    const maximum = Number(fraction[2]);
    if (!Number.isFinite(obtained) || !Number.isFinite(maximum) || maximum <= 0 || obtained < 0 || obtained > maximum) return Number.NaN;
    return Math.round((obtained / maximum) * 100);
  }
  const score = Number(value);
  if (!Number.isFinite(score) || score < 0 || score > denominator) return Number.NaN;
  return Math.round((score / denominator) * 100);
}

function parseSheetScore(raw: string): number | null {
  const value = raw.trim().replace(/,/g, ".");
  if (!value) return null;
  const fraction = value.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (fraction) {
    const obtained = Number(fraction[1]);
    const maximum = Number(fraction[2]);
    return maximum > 0 && obtained >= 0 && obtained <= maximum ? Math.round((obtained / maximum) * 10000) / 100 : null;
  }
  const score = Number(value);
  return Number.isFinite(score) ? score : null;
}

function isIdentifierHeader(label: string) {
  return /^(admission|adm(?:ission)?\s*(?:no|number)?|learner|student)?\s*(?:name|number|no\.?|id)?$|^(roll\s*(?:no|number)?|name|learner\s*name|student\s*name|adm(?:ission)?\s*(?:no|number)|gender|sex|stream|class|grade|total|average|mean|position|rank|remarks?|comment|teacher|signature|out\s*of)$/i.test(label.trim());
}

function isLearnerIdentifierHeader(label: string) {
  return /admission|\badm\b|\blearner\b|\bstudent\b|\bname\b|\broll\b/i.test(label);
}

export function marksFromMatrix(matrix: string[][]): MarkSheetRow[] {
  const cleaned = matrix.map((line) => line.map((cell) => cell.trim())).filter((line) => line.some(Boolean));
  if (cleaned.length < 2) return [];
  const headerIndex = cleaned.slice(0, 12).findIndex((row) => {
    const hasLearnerIdentifier = row.some(isLearnerIdentifierHeader);
    const hasSubjectColumn = row.some((label) => label && !isLearnerIdentifierHeader(label) && !isIdentifierHeader(label));
    return hasLearnerIdentifier && hasSubjectColumn;
  });
  const headerAt = headerIndex < 0 ? 0 : headerIndex;
  const header = cleaned[headerAt];
  const lower = header.map((cell) => cell.toLowerCase());
  const admissionAt = lower.findIndex((cell) => /admission|adm(?:ission)?\s*(?:no|number)?/.test(cell));
  const nameAt = lower.findIndex((cell) => /name|learner|student/.test(cell));
  if (admissionAt < 0 && nameAt < 0) throw new Error("The spreadsheet must have an Admission Number or Learner Name column.");
  return cleaned.slice(headerAt + 1).map((cells) => {
    const scores: Record<string, number | null | string> = {};
    header.forEach((label, index) => {
      if (index === admissionAt || index === nameAt || !label || isIdentifierHeader(label)) return;
      const raw = (cells[index] ?? "").trim();
      if (!raw) return;
      scores[label] = parseSheetScore(raw) ?? raw;
    });
    return { admissionNumber: (cells[admissionAt] ?? "").trim(), fullName: nameAt >= 0 ? (cells[nameAt] ?? "").trim() : "", scores };
  }).filter((row) => row.admissionNumber || row.fullName);
}

export function marksFromDelimited(text: string) {
  return marksFromMatrix(parseDelimitedMatrix(text));
}

export async function parseMarkSpreadsheet(file: File) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return marksFromMatrix(await readXlsxMatrix(new Uint8Array(await file.arrayBuffer())));
  if (name.endsWith(".csv") || name.endsWith(".txt") || name.endsWith(".tsv")) return marksFromDelimited(await file.text());
  throw new Error("Choose an .xlsx, .csv, .tsv or .txt file.");
}

export async function parseSpreadsheet(file: File) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return rowsFromMatrix(await readXlsxMatrix(new Uint8Array(await file.arrayBuffer())));
  return parseDelimited(await file.text());
}

export async function readXlsxMatrix(bytes: Uint8Array) {
  const files = unzipSync(bytes);
  const shared = files["xl/sharedStrings.xml"] ? decodeStrings(strFromU8(files["xl/sharedStrings.xml"])) : [];
  const sheetName = firstWorksheetPath(files);
  if (!sheetName) throw new Error("The spreadsheet has no first sheet.");
  const xml = strFromU8(files[sheetName]);
  const rows: string[][] = [];
  for (const row of xml.match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
    const cells: string[] = [];
    let cursor = 0;
    for (const cell of row.match(/<c\b[\s\S]*?(?:\/>|<\/c>)/g) ?? []) {
      const ref = /r="([A-Z]+)\d+"/.exec(cell)?.[1] ?? "";
      const col = columnIndex(ref);
      while (cells.length < col) cells.push("");
      const type = /t="([^"]+)"/.exec(cell)?.[1] ?? "";
      const raw = /<v>([\s\S]*?)<\/v>/.exec(cell)?.[1] ?? "";
      // Inline strings may be split into rich-text runs: join every <t>.
      const inline = [...cell.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
        .map((part) => unescapeXml(part[1] ?? ""))
        .join("");
      const value = type === "s" ? shared[Number(raw)] ?? "" : raw ? unescapeXml(raw) : inline;
      cells[col] = value;
      cursor = col;
    }
    if (cells.length || cursor >= 0) rows.push(cells);
  }
  return rows;
}

/**
 * Path of the workbook's first worksheet. Excel names worksheet parts
 * sheet1.xml, sheet2.xml, ... in creation order, not display order, and
 * deletions leave gaps, so resolve through xl/workbook.xml + its
 * relationships; fall back to the lowest-numbered worksheet part.
 */
function firstWorksheetPath(files: Record<string, Uint8Array>): string | null {
  const workbook = files["xl/workbook.xml"] ? strFromU8(files["xl/workbook.xml"]) : "";
  const rels = files["xl/_rels/workbook.xml.rels"]
    ? strFromU8(files["xl/_rels/workbook.xml.rels"])
    : "";
  const firstSheet = /<sheet\b[^>]*r:id="([^"]+)"/.exec(workbook)?.[1];
  if (firstSheet && rels) {
    for (const rel of rels.match(/<Relationship\b[^>]*\/>/g) ?? []) {
      if (!rel.includes(`Id="${firstSheet}"`)) continue;
      const target = /Target="([^"]+)"/.exec(rel)?.[1] ?? "";
      const path = target.startsWith("/")
        ? target.slice(1)
        : `xl/${target.replace(/^\.\//, "")}`;
      if (files[path]) return path;
    }
  }
  const parts = Object.keys(files)
    .filter((key) => /^xl\/worksheets\/sheet\d+\.xml$/.test(key))
    .sort((a, b) => Number(/sheet(\d+)/.exec(a)![1]) - Number(/sheet(\d+)/.exec(b)![1]));
  return parts[0] ?? null;
}

function columnIndex(letters: string) {
  let n = 0;
  for (const char of letters) n = n * 26 + (char.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

function decodeStrings(xml: string) {
  return [...xml.matchAll(/<si\b[\s\S]*?<\/si>/g)].map((match) =>
    [...match[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => unescapeXml(part[1] ?? "")).join(""),
  );
}

function unescapeXml(value: string) {
  return value
    .replace(/&#x([\da-f]{1,6});/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(parseInt(decimal, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeXml(value: string) {
  const validXml = Array.from(value).filter((character) => {
    const code = character.charCodeAt(0);
    return code === 9 || code === 10 || code === 13 || code >= 32;
  }).join("");
  return validXml
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function excelColumn(index: number) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

/** Create a real, self-contained Excel workbook without adding a runtime dependency. */
export function writeXlsxFromMatrix(
  matrix: Array<Array<string | number | null | undefined>>,
  options: { sheetName?: string; orientation?: "portrait" | "landscape"; headerRow?: number; logo?: string; semanticColumns?: Partial<Record<number, "marks" | "points" | "levels">>; profile?: { reportLevelColors?: Record<string, string> }; levelCodes?: string[] } = {},
) {
  const rows = matrix.length ? matrix : [[]];
  const logoImage = options.logo ? decodeLogo(options.logo) : null;
  const logoHeaderRows = logoImage ? 4 : 0;
  const columnCount = Math.max(1, ...rows.map((row) => row.length));
  const lastColumn = excelColumn(columnCount - 1);
  const lastRow = rows.length + logoHeaderRows;
  const headerRow = Math.min(rows.length, Math.max(1, options.headerRow ?? 1)) + logoHeaderRows;
  const titleRow = logoImage && (options.headerRow ?? 1) > 1 ? logoHeaderRows + 1 : -1;
  const orientation = options.orientation === "portrait" ? "portrait" : "landscape";
  const sheetName = (options.sheetName ?? "Mark list").replace(/[\\/?*:[\]]/g, " ").trim().slice(0, 31) || "Mark list";
  const levelCodes = [...new Set(options.levelCodes ?? [])];
  const levelStyle = new Map(levelCodes.map((code, index) => [code.toLowerCase(), 9 + index]));
  const levelHex = (code: string) => {
    const raw = options.profile ? reportLevelColor(code, options.profile, levelCodes) : "#B45309";
    const hex = /^#?[\da-f]{6}$/i.test(raw) ? raw.replace(/^#/, "") : "B45309";
    const rgb = [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
    const light = rgb.map((channel) => Math.round(channel * 0.12 + 255 * 0.88));
    return { font: hex.toUpperCase(), fill: light.map((channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase() };
  };
  const sheetRows = [
    ...Array.from({ length: logoHeaderRows }, (_, index) => `<row r="${index + 1}"></row>`),
    ...rows.map((row, rowIndex) => {
      const sheetRow = rowIndex + logoHeaderRows + 1;
      const cells = row.map((value, columnIndex) => {
        if (value == null || value === "") return "";
        const reference = `${excelColumn(columnIndex)}${sheetRow}`;
        const semanticKind = options.semanticColumns?.[columnIndex];
        const semanticIndex = semanticKind === "marks" ? 0 : semanticKind === "points" ? 1 : semanticKind === "levels" ? 2 : -1;
        const levelCode = semanticKind === "levels" ? levelCodes.find((code) => String(value).trim().toLowerCase() === code.toLowerCase()) : undefined;
        const styleIndex = sheetRow === headerRow ? semanticIndex < 0 ? 1 : 6 + semanticIndex : sheetRow === titleRow ? 2 : levelCode ? levelStyle.get(levelCode.toLowerCase())! : semanticIndex < 0 ? 0 : 3 + semanticIndex;
        const style = styleIndex ? ` s="${styleIndex}"` : "";
        if (typeof value === "number" && Number.isFinite(value)) return `<c r="${reference}"${style}><v>${value}</v></c>`;
        const text = escapeXml(String(value));
        return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
      }).join("");
      return `<row r="${sheetRow}">${cells}</row>`;
    }),
  ].join("");
  const freezeRows = headerRow;
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"${logoImage ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' : ""}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRows}" topLeftCell="A${freezeRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${Array.from({ length: columnCount }, (_, index) => `<col min="${index + 1}" max="${index + 1}" width="${index === 0 ? 8 : index === 1 ? 20 : index === 2 ? 30 : 14}" customWidth="1"/>`).join("")}</cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A${headerRow}:${lastColumn}${lastRow}"/><pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="${orientation}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  const imageExtension = logoImage?.format === "jpeg" ? "jpg" : "png";
  const imageContentType = logoImage?.format === "jpeg" ? "image/jpeg" : "image/png";
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${logoImage ? `<Default Extension="${imageExtension}" ContentType="${imageContentType}"/>` : ""}</Types>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const baseStyles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="13"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF1D4ED8"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF7E22CE"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFB45309"/><name val="Calibri"/></font></fonts><fills count="9"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D4E4D"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFAF5FF"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF7ED"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF7E22CE"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB45309"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="7" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="8" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const levelFonts = levelCodes.map((code) => `<font><b/><sz val="11"/><color rgb="FF${levelHex(code).font}"/><name val="Calibri"/></font>`).join("");
  const levelFills = levelCodes.map((code) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${levelHex(code).fill}"/><bgColor indexed="64"/></patternFill></fill>`).join("");
  const levelXfs = levelCodes.map((_, index) => `<xf numFmtId="0" fontId="${6 + index}" fillId="${9 + index}" borderId="0" xfId="0" applyFont="1" applyFill="1"/>`).join("");
  const styles = baseStyles.replace('<fonts count="6">', `<fonts count="${6 + levelCodes.length}">`).replace('</fonts>', `${levelFonts}</fonts>`).replace('<fills count="9">', `<fills count="${9 + levelCodes.length}">`).replace('</fills>', `${levelFills}</fills>`).replace('<cellXfs count="9">', `<cellXfs count="${9 + levelCodes.length}">`).replace('</cellXfs>', `${levelXfs}</cellXfs>`);
  const hasLogo = Boolean(logoImage);
  const worksheetXml = hasLogo ? xml.replace("</worksheet>", '<drawing r:id="rId1"/></worksheet>') : xml;
  const worksheetRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`;
  const drawing = `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${logoImage?.cx ?? 0}" cy="${logoImage?.cy ?? 0}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="School logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
  const drawingRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.${imageExtension}"/></Relationships>`;
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(worksheetXml),
    "xl/styles.xml": strToU8(styles),
    ...(logoImage ? { "xl/worksheets/_rels/sheet1.xml.rels": strToU8(worksheetRels), "xl/drawings/drawing1.xml": strToU8(drawing), "xl/drawings/_rels/drawing1.xml.rels": strToU8(drawingRels), [`xl/media/image1.${imageExtension}`]: logoImage.bytes } : {}),
  };
  return zipSync(files, { level: 6 });
}

function decodeLogo(dataUrl: string) {
  const format = imageFormatFromDataUrl(dataUrl);
  if (!format) return null;
  try {
    const encoded = dataUrl.split(",", 2)[1] ?? "";
    const binary = globalThis.atob(encoded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    if (!bytes.length) return null;
    const dimensions = rasterDimensions(bytes, format);
    const scale = Math.min(1_260_000 / dimensions.width, 892_500 / dimensions.height);
    return { bytes, format, cx: Math.round(dimensions.width * scale), cy: Math.round(dimensions.height * scale) };
  } catch {
    return null;
  }
}

function rasterDimensions(bytes: Uint8Array, format: "png" | "jpeg") {
  if (format === "png" && bytes.length >= 24) {
    const read = (offset: number) => bytes[offset] * 0x1000000 + bytes[offset + 1] * 0x10000 + bytes[offset + 2] * 0x100 + bytes[offset + 3];
    const width = read(16);
    const height = read(20);
    if (width > 0 && height > 0) return { width, height };
  }
  if (format === "jpeg") {
    const startOfFrame = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    let offset = 2;
    while (offset + 8 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue; }
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) continue;
      const segmentLength = bytes[offset] * 256 + bytes[offset + 1];
      if (segmentLength < 2) break;
      if (startOfFrame.has(marker) && offset + 7 < bytes.length) {
        const height = bytes[offset + 3] * 256 + bytes[offset + 4];
        const width = bytes[offset + 5] * 256 + bytes[offset + 6];
        if (width > 0 && height > 0) return { width, height };
      }
      offset += segmentLength;
    }
  }
  return { width: 4, height: 3 };
}
