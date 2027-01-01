import type { Band, Decorated, Exam, Grade, Profile, ReportExtras, Stream, Subject } from "@/lib/school/model";
import { paintPdfLogo } from "@/lib/school/pdf-logo";
import { fmt, formatReportMark } from "@/lib/school/model";
import { remarkBody, reportFootnote } from "@/lib/school/extras";
import { chunkMarklistRows } from "@/lib/school/marklist.ts";
import { meritPdfLetterheadLayout, paginateMeritAnalyticsItems, paginateMeritTextLines, paginateSubjectLevelRows, shouldStartMeritPdfSectionOnNewPage, subjectLevelSubjectColumnWidth, subjectLevelSubjectSections, SUBJECT_LEVEL_ROW_HEIGHT_MM, type MeritPdfLetterheadLineCounts } from "@/lib/school/merit-pdf-layout.ts";
import {  REPORT_CARD_LABEL_VALUE_GAP_MM,  REPORT_CARD_SPEC,  reportCardColumns,  reportCardSummaryValueLayout,} from "@/lib/school/report-card-pdf-layout.ts";
import { reportCardColors, reportLevelColor, reportLevelColorMap, reportMarkSegments, type ReportCardColors } from "@/lib/school/report-card-presentation";
import { reportCardPdfMessages } from "@/lib/school/report-card-pdf-messages";
import { reportLinks, selectReportCardLinks } from "@/lib/school/report-link";
import { notifyDownloadReady } from "./download-file.ts";

type DrawInput = {
  profile: Profile;
  grade: Grade;
  stream: Stream | undefined;
  subjects: Subject[];
  bands?: Band[];
  exams: Exam[];
  row: Decorated;
  qr: string;
  logo: string;
  closingDate?: string;
  openingDate?: string;
  title?: string;
  periodLabel?: string;
  showDates?: boolean;
  includeAllExams?: boolean;
  extras?: ReportExtras;
  showPathwayEstimate?: boolean;
};

function hexRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const value = (hex || "").replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return fallback;
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function blendToWhite(color: [number, number, number], whiteRatio: number): [number, number, number] {
  return color.map((channel) => Math.round(channel + (255 - channel) * whiteRatio)) as [number, number, number];
}

type MeritColumnKind = "marks" | "points" | "levels";
const meritColors: Record<MeritColumnKind, { text: [number, number, number]; fill: [number, number, number] }> = {
  marks: { text: [29, 78, 216], fill: [239, 246, 255] },
  points: { text: [126, 34, 206], fill: [250, 245, 255] },
  levels: { text: [180, 83, 9], fill: [255, 247, 237] },
};

function drawMeritSemanticText(
  doc: import("jspdf").jsPDF,
  value: string,
  x: number,
  y: number,
  width: number,
  fallbackKind: MeritColumnKind,
  fontSize: number,
  splitTokens = false,
  levelColors: Record<string, string> = {},
) {
  const tokens = splitTokens ? value.split(/\s*·\s*/) : [value];
  const parts = tokens.map((text, index) => ({
    text,
    kind: /p(?:ts?)?$/i.test(text) ? "points" as const : /[a-z]/i.test(text) && index > 0 ? "levels" as const : fallbackKind,
    levelCode: /\b([A-Z]{1,5}\d{1,3})\b/i.exec(text)?.[1]?.toUpperCase(),
  }));
  // Compact merit cells must remain a single line in portrait mode. Removing
  // the optional spaces around the separator preserves the visual delimiter
  // while giving each subject cell enough room for mark · level · points.
  const joiner = splitTokens ? "·" : " · ";
  let size = fontSize;
  const totalWidth = () => parts.reduce((sum, part, index) => sum + (index ? doc.getTextWidth(joiner) : 0) + doc.getTextWidth(part.text), 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(size);
  while (size > 3.8 && totalWidth() > width) {
    size -= 0.2;
    doc.setFontSize(size);
  }
  const compactCharSpace = splitTokens && totalWidth() > width
    ? (width - totalWidth()) / Math.max(1, value.replace(/\s*·\s*/g, "").length - 1)
    : 0;
  let cursor = x + Math.max(0.5, (width - totalWidth()) / 2);
  parts.forEach((part, index) => {
    if (index) {
      doc.setTextColor(120, 120, 120);
      doc.text("·", cursor, y, compactCharSpace ? { charSpace: compactCharSpace } : undefined);
      cursor += doc.getTextWidth(joiner) + (compactCharSpace * Math.max(0, joiner.length - 1));
    }
    const textColor = part.kind === "levels" && part.levelCode && levelColors[part.levelCode]
      ? hexRgb(levelColors[part.levelCode], meritColors.levels.text)
      : meritColors[part.kind].text;
    doc.setTextColor(...textColor);
    doc.text(part.text, cursor, y, compactCharSpace ? { charSpace: compactCharSpace } : undefined);
    cursor += doc.getTextWidth(part.text) + (compactCharSpace * Math.max(0, part.text.length - 1));
  });
  doc.setFont("helvetica", "normal");
  doc.setTextColor(20, 20, 20);
}

function drawMeritFittedText(doc: import("jspdf").jsPDF, value: string, x: number, y: number, width: number, fontSize: number, align: "left" | "center" = "left") {
  let size = fontSize;
  doc.setFontSize(size);
  while (size > 3.8 && doc.getTextWidth(value) > width) {
    size -= 0.2;
    doc.setFontSize(size);
  }
  doc.text(value, align === "center" ? x + width / 2 : x + 0.5, y, { align, maxWidth: Math.max(1, width - 1) });
}

function drawMeritSingleLineText(doc: import("jspdf").jsPDF, value: string, x: number, y: number, width: number, fontSize: number, color: [number, number, number], align: "left" | "center" = "center") {
  const singleLineValue = value.replace(/[\r\n]+/g, " ");
  let size = fontSize;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(size);
  while (size > 3.2 && doc.getTextWidth(singleLineValue) > width) {
    size -= 0.2;
    doc.setFontSize(size);
  }
  const textWidth = doc.getTextWidth(singleLineValue);
  const charSpace = textWidth > width && singleLineValue.length > 1 ? (width - textWidth) / (singleLineValue.length - 1) : 0;
  doc.setTextColor(...color);
  let cursor = align === "center" ? x + Math.max(0.3, (width - (textWidth + charSpace * Math.max(0, singleLineValue.length - 1))) / 2) : x + 0.5;
  for (const character of singleLineValue) {
    doc.text(character, cursor, y);
    cursor += doc.getTextWidth(character) + charSpace;
  }
}

function drawReportMarkSegments(doc: import("jspdf").jsPDF, value: string, x: number, y: number, width: number, fontSize: number, colors: ReportCardColors, levelColors: Record<string, string>) {
  const parts = reportMarkSegments(value);
  let size = fontSize;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(size);
  const totalWidth = () => parts.reduce((sum, part) => sum + doc.getTextWidth(part.text), 0);
  while (size > 3.8 && totalWidth() > width) {
    size -= 0.2;
    doc.setFontSize(size);
  }
  let cursor = x + 1.2;
  parts.forEach((part) => {
    const color = part.kind === "marks" ? hexRgb(colors.marks, meritColors.marks.text)
      : part.kind === "points" ? hexRgb(colors.points, meritColors.points.text)
        : part.kind === "levels" ? hexRgb(part.levelCode ? levelColors[part.levelCode] : colors.levels, meritColors.levels.text) : [85, 85, 85] as [number, number, number];
    doc.setTextColor(...color);
    doc.text(part.text, cursor, y, { maxWidth: Math.max(1, x + width - cursor - 0.5) });
    cursor += doc.getTextWidth(part.text);
  });
  doc.setTextColor(20, 20, 20);
}

/** Render report-card pages to a jsPDF document (no save); the offline
 * Android renderer mirrors this drawing op-for-op. */
export async function renderReportPdf(pages: DrawInput[], orientation: "landscape" | "portrait" = "landscape") {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" });
  for (const [index, page] of pages.entries()) {
    // Let the browser paint progress and respond to input during large class exports.
    if (index > 0 && index % 4 === 0) await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
    if (index) doc.addPage();
    if (orientation === "portrait") {
      const scaleX = doc.internal.pageSize.getWidth() / 297;
      const internal = doc.internal as typeof doc.internal & { write: (value: string) => void };
      internal.write("q");
      internal.write(`${scaleX} 0 0 1 0 0 cm`);
      drawReport(doc, page);
      internal.write("Q");
    } else {
      drawReport(doc, page);
    }
  }
  return doc;
}

export async function downloadReportPdf(fileName: string, pages: DrawInput[], orientation: "landscape" | "portrait" = "landscape") {
  const doc = await renderReportPdf(pages, orientation);
  doc.save(fileName); notifyDownloadReady();
}

type MeritPdfLetterheadBlock = {
  key: keyof MeritPdfLetterheadLineCounts;
  lines: string[];
  font: "times" | "helvetica";
  style: "normal" | "bold";
  fontSize: number;
  color: [number, number, number];
};

type PreparedMeritPdfLetterhead = {
  blocks: MeritPdfLetterheadBlock[];
  layout: ReturnType<typeof meritPdfLetterheadLayout>;
};

function prepareMeritPdfLetterhead(
  doc: import("jspdf").jsPDF,
  profile: Profile,
  title: string,
  periodLabel: string,
  pageW: number,
): PreparedMeritPdfLetterhead {
  const centerWidth = Math.max(40, pageW - 80);
  const specs: Array<{
    key: keyof MeritPdfLetterheadLineCounts;
    text: string;
    font: "times" | "helvetica";
    style: "normal" | "bold";
    fontSize: number;
    color: [number, number, number];
  }> = [
    { key: "school", text: profile.name, font: "times", style: "bold", fontSize: 12, color: [14, 42, 74] },
    { key: "address", text: `P.O. BOX ${profile.poBox} · ${profile.location}`, font: "helvetica", style: "normal", fontSize: 6.8, color: [14, 42, 74] },
    { key: "vision", text: `VISION: ${profile.vision}`, font: "helvetica", style: "normal", fontSize: 6, color: [14, 42, 74] },
    { key: "mission", text: `MISSION: ${profile.mission}`, font: "helvetica", style: "normal", fontSize: 6, color: [14, 42, 74] },
    { key: "motto", text: `MOTTO: ${profile.motto}`, font: "times", style: "bold", fontSize: 7.6, color: [14, 42, 74] },
    { key: "title", text: title, font: "helvetica", style: "bold", fontSize: 8.5, color: [14, 42, 74] },
    { key: "period", text: periodLabel, font: "helvetica", style: "normal", fontSize: 6.6, color: [14, 42, 74] },
  ];
  const lineCounts = {} as MeritPdfLetterheadLineCounts;
  const blocks: MeritPdfLetterheadBlock[] = specs.map((spec) => {
    doc.setFont(spec.font, spec.style);
    doc.setFontSize(spec.fontSize);
    const lines = doc.splitTextToSize(spec.text, centerWidth) as string[];
    lineCounts[spec.key] = lines.length;
    return { ...spec, lines };
  });
  return { blocks, layout: meritPdfLetterheadLayout(lineCounts) };
}

function drawMeritPdfLetterhead(
  doc: import("jspdf").jsPDF,
  letterhead: PreparedMeritPdfLetterhead,
  logo: string,
  pageW: number,
): number {
  doc.setFillColor(255, 252, 247);
  doc.rect(0, 0, pageW, letterhead.layout.headerBottom + 3, "F");
  doc.setDrawColor(154, 116, 48);
  doc.rect(4, 2, pageW - 8, letterhead.layout.headerBottom);
  paintPdfLogo(doc, logo, 6, 4, 30, 22.5);
  paintPdfLogo(doc, logo, pageW - 36, 4, 30, 22.5);
  for (const block of letterhead.blocks) {
    doc.setTextColor(...block.color);
    doc.setFont(block.font, block.style);
    doc.setFontSize(block.fontSize);
    doc.text(block.lines, pageW / 2, letterhead.layout[block.key], { align: "center" });
  }
  doc.setTextColor(20, 20, 20);
  return letterhead.layout.tableTop;
}

function drawReport(doc: import("jspdf").jsPDF, input: DrawInput) {
  const { profile, grade, stream, subjects, row, qr, logo } = input;
  const bands = input.bands ?? [];
  const reportColors = reportCardColors(profile);
  const levelColors = reportLevelColorMap(profile, bands.map((band) => band.code));
  const reportRgb = {
    marks: hexRgb(reportColors.marks, meritColors.marks.text),
    totalMarks: hexRgb(reportColors.totalMarks, [14, 116, 144]),
    points: hexRgb(reportColors.points, meritColors.points.text),
    levels: hexRgb(reportColors.levels, meritColors.levels.text),
    positions: hexRgb(reportColors.positions, [14, 42, 74]),
    catPositions: hexRgb(profile.reportCatPositionColor, hexRgb(reportColors.positions, [14, 42, 74])),
  };
  const exams = input.includeAllExams ? input.exams : input.exams.slice(0, Math.max(1, Math.min(profile.reportExamCount || 2, input.exams.length)));
  const spec = REPORT_CARD_SPEC;
  const navy: [number, number, number] = [...spec.colors.navy];
  const info: [number, number, number] = [...spec.colors.info];
  const brass: [number, number, number] = [...spec.colors.brass];
  const termColor = hexRgb(profile.activeTermId === "t1" ? profile.term1Color : profile.activeTermId === "t2" ? profile.term2Color : profile.term3Color, info);
  doc.setFillColor(...spec.colors.paper);
  doc.rect(0, 0, spec.pageWidthMm, spec.pageHeightMm, "F");
  doc.setDrawColor(...spec.colors.ink);
  doc.setLineWidth(spec.border.lineWidth);
  doc.rect(spec.border.x, spec.border.y, spec.border.width, spec.border.height);
  doc.setFillColor(...spec.colors.paper);
  doc.rect(spec.header.x, spec.header.y, spec.header.width, spec.header.height, "F");
  doc.setDrawColor(...brass);
  doc.rect(spec.header.x, spec.header.y, spec.header.width, spec.header.height);
  paintPdfLogo(doc, logo, spec.logoLeft.x, spec.logoLeft.y, spec.logoLeft.width, spec.logoLeft.height);
  paintPdfLogo(doc, logo, spec.logoRight.x, spec.logoRight.y, spec.logoRight.width, spec.logoRight.height);
  doc.setTextColor(...navy);
  doc.setFont("times", "bold");
  doc.setFontSize(16);
  doc.text(profile.name, 148.5, 12, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`P.O. BOX ${profile.poBox}`, 148.5, 17, { align: "center" });
  doc.setFontSize(6.3);
  const vision = doc.splitTextToSize(`VISION: ${profile.vision}`, 170);
  doc.text(vision, 148.5, 21, { align: "center" });
  const mission = doc.splitTextToSize(`MISSION: ${profile.mission}`, 170);
  doc.text(mission, 148.5, 27.2, { align: "center" });
  doc.setFont("times", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...brass);
  doc.text(`MOTTO: ${profile.motto}`, 148.5, 37.5, { align: "center" });

  doc.setDrawColor(...info);
  doc.setFillColor(255, 252, 247);
  doc.rect(spec.titleBox.x, spec.titleBox.y, spec.titleBox.width, spec.titleBox.height);
  doc.setTextColor(...navy);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text(input.title || grade.reportTitle || profile.reportTitle, 148.5, 47.6, { align: "center" });
  if (input.periodLabel) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    doc.text(input.periodLabel, 148.5, 52.2, { align: "center" });
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(20, 20, 20);
  doc.text("NAME:", 8, 56);
  doc.setFont("helvetica", "bold");
  doc.text(`${row.learner.fullName}  |  ADMISSION NO: ${row.learner.admissionNumber || "Not assigned"}`, 22, 56, { maxWidth: 185 });
  doc.setFont("helvetica", "normal");
  doc.text(`GENDER:  ${row.learner.gender}`, 108, 62);
  doc.text(`GRADE:  ${grade.level}`, 168, 62, { maxWidth: 40 });
  doc.text(`STREAM:  ${stream?.name ?? ""}`, 210, 62, { maxWidth: 78 });

  if (profile.showQr && qr) {
    doc.addImage(qr, "PNG", spec.qr.x, spec.qr.y, spec.qr.size, spec.qr.size);
    // Caption below the QR code, shrunk to fit the QR column width.
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...navy);
    let captionSize = 5.4;
    doc.setFontSize(captionSize);
    while (captionSize > 3.8 && doc.getTextWidth(spec.qrCaption) > spec.qr.size + 2) {
      captionSize -= 0.2;
      doc.setFontSize(captionSize);
    }
    doc.text(spec.qrCaption, spec.qr.x + spec.qr.size / 2, spec.qr.y + spec.qr.size + 3, { align: "center" });
    doc.setTextColor(20, 20, 20);
  }
  if (profile.showReportLinksOnCard !== false) {
    const links = selectReportCardLinks(
      reportLinks(profile.reportPrimaryDomain || profile.publicBaseUrl, profile.reportBackupDomain || "", row.learner.publicCode),
      profile.showReportPrimaryLink !== false,
      profile.showReportBackupLink !== false,
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(4.8);
    doc.setTextColor(...info);
    links.forEach((url, index) => doc.text(url, 34, 85.2 + index * 2.2, { maxWidth: 150 }));
    doc.setTextColor(20, 20, 20);
  }
  doc.setFontSize(7.5);
  if (input.showDates !== false) {
    const closingDate = input.closingDate ?? profile.closingDate;
    const openingDate = input.openingDate ?? profile.resumptionDate;
    doc.text(`CLOSING DATE:   ${closingDate || "—"}`, 34, 70, { maxWidth: 52 });
    doc.text(`OPENING DATE:   ${openingDate || "—"}`, 34, 76, { maxWidth: 52 });
  }
  doc.setFont("helvetica", "italic");
  doc.setFontSize(7);
  drawFittedPdfText(doc, profile.catNote, 34, 82, 52, 7, 4.5, "italic");

  if (profile.showChart) drawChart(doc, subjects, exams, row, spec.chart.x, spec.chart.y, spec.chart.width, spec.chart.height);
  drawDownloadedPathway(doc, input, navy, brass);

  const tableY = spec.table.y;
  const tableWidth = spec.table.width;
  const showRank = Boolean(profile.showSubjectRank);
  const showInitials = Boolean(profile.showSubjectTeacherInitials);
  const { widths, headers } = reportCardColumns(exams.map((exam) => exam.name), showRank, showInitials);
  const starts: number[] = [spec.table.x];
  widths.forEach((width) => starts.push(starts[starts.length - 1] + width));
  type ReportMetric = keyof typeof reportRgb;
  const reportMetricAt = (index: number): ReportMetric | null => {
    if (index >= 1 && index <= exams.length) return "marks";
    if (headers[index] === "AVG") return "totalMarks";
    if (headers[index] === "POINTS") return "points";
    if (headers[index] === "LEVEL") return "levels";
    if (headers[index] === "POS") return "positions";
    return null;
  };
  doc.setFillColor(...termColor);
  doc.rect(8, tableY, tableWidth, 6, "F");
  headers.forEach((_, index) => {
    const kind = reportMetricAt(index);
    if (!kind) return;
    doc.setFillColor(...reportRgb[kind]);
    doc.rect(starts[index], tableY, widths[index], 6, "F");
  });
  doc.setTextColor(255, 252, 247);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(exams.length > 8 ? 4.8 : exams.length > 4 ? 5.6 : 6.5);
  headers.forEach((label, i) => {
    const maxWidth = widths[i] - 2.2;
    let text = String(label).slice(0, 24);
    while (text.length > 3 && doc.getTextWidth(text) > maxWidth) text = text.slice(0, -1);
    doc.text(text, starts[i] + 1.2, tableY + 4.1);
  });

  doc.setFont("helvetica", "normal");
  doc.setTextColor(20, 20, 20);
  subjects.forEach((subject, index) => {
    const y = tableY + 6 + index * 6.3;
    if (index % 2 === 0) {
      doc.setFillColor(244, 247, 252);
      doc.rect(8, y, tableWidth, 6.3, "F");
    }
    const cell = row.cells.find((item) => item.subjectId === subject.id);
    const initials = profile.showSubjectTeacherInitials ? input.extras?.initials[subject.id] ?? "" : "";
    const rank = row.subjectRanks?.[subject.id];
    const values = [
      subject.name,
      ...exams.map((exam) => cell?.byExam[exam.id] == null ? "" : formatReportMark(cell.byExam[exam.id], bands, profile.showMarkLevels !== false, Boolean(profile.showMarkPoints))),
      cell?.avg == null ? "" : fmt(cell.avg),
      cell?.points == null ? "" : String(cell.points),
      cell?.level ?? "",
      ...(showRank ? [rank?.position == null ? "" : `${rank.position}/${rank.outOf}`] : []),
      remarkBody(profile, cell?.remark, input.extras?.customRemarks[subject.id]),
      ...(showInitials ? [initials] : []),
    ];
    doc.setFontSize(6.5);
    values.forEach((value, i) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      const kind = reportMetricAt(i);
      if (kind) {
        doc.setFillColor(...blendToWhite(reportRgb[kind], 0.91));
        doc.rect(starts[i], y, widths[i], 6.3, "F");
      }
      const color = headers[i] === "LEVEL" && value
        ? hexRgb(reportLevelColor(String(value), profile, bands.map((band) => band.code)), reportRgb.levels)
        : kind ? reportRgb[kind] : ([20, 20, 20] as [number, number, number]);
      doc.setTextColor(...color);
      if (kind === "marks" && i >= 1 && i <= exams.length) {
        drawReportMarkSegments(doc, String(value), starts[i], y + 4.2, widths[i] - 1.2, 6.5, reportColors, levelColors);
        return;
      }
      if (headers[i] === "REMARKS" && initials && !showInitials) {
        doc.setFont("helvetica", "bold");
        const sig = initials.slice(0, 18);
        const sigWidth = doc.getTextWidth(sig);
        doc.text(sig, starts[i] + widths[i] - 1.2, y + 4.2, { align: "right" });
        doc.setFont("helvetica", "normal");
        const room = Math.max(8, widths[i] - 2.4 - sigWidth - 1.4);
        drawFittedPdfText(doc, String(value), starts[i] + 1.2, y + 4.2, room, 6.5, 2.6);
        return;
      }
      doc.setFont("helvetica", "normal");
      const maxWidth = widths[i] - 2.2;
      if (headers[i] === "REMARKS") {
        drawFittedPdfText(doc, String(value), starts[i] + 1.2, y + 4.2, maxWidth, 6.5, 2.6);
      } else {
        const text = doc.splitTextToSize(String(value), maxWidth)[0] ?? "";
        doc.text(text, starts[i] + 1.2, y + 4.2);
      }
    });
  });
  const footnote = reportFootnote(profile, row, subjects, input.extras);
  const extraHeight = footnote ? 5 : 0;
  if (footnote) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(6.5);
    doc.setTextColor(20, 20, 20);
    doc.text(doc.splitTextToSize(footnote, tableWidth)[0] ?? "", 8, tableY + 6 + subjects.length * 6.3 + 3.2);
  }
  const foot = tableY + 6 + subjects.length * 6.3 + 2 + extraHeight;
  doc.setDrawColor(180, 180, 180);
  doc.line(8, foot, 289, foot);
  drawDownloadedStampArea(doc, navy, foot);
  doc.setTextColor(20, 20, 20);
  doc.setFontSize(6.4);
  let line = foot + 4;
  if (profile.showPositions) {
    exams.forEach((exam) => {
      const slot = row.streamByExam[exam.id];
      const gender = row.genderByExam[exam.id];
      if (slot) drawEmphasizedPdfText(doc, `${slot.position ?? "—"} out of ${slot.outOf} ${slot.label}`, 8, line, 7.2, reportRgb.catPositions, reportRgb.catPositions, { underline: profile.underlineCatPositions !== false, lineStyle: profile.catPositionLineStyle || "solid", lineColor: reportRgb.catPositions });
      line += 3.4;
      if (gender) drawEmphasizedPdfText(doc, `${gender.position ?? "—"} out of ${gender.outOf} ${gender.label} ${exam.name}`, 8, line, 7.2, reportRgb.catPositions, reportRgb.catPositions, { underline: profile.underlineCatPositions !== false, lineStyle: profile.catPositionLineStyle || "solid", lineColor: reportRgb.catPositions });
      line += 3.4;
    });
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  exams.forEach((exam, index) => {
    const position = row.byExam[exam.id];
    drawEmphasizedPdfText(doc, `${exam.name} TOTAL: ${row.totals[exam.id] ?? "—"}   POSITION: ${position?.position ?? "—"} / ${position?.outOf ?? row.overall.outOf}`, 78, foot + 5 + index * 4, 7.2, reportRgb.totalMarks, reportRgb.catPositions, { underline: profile.underlineCatPositions !== false, lineStyle: profile.catPositionLineStyle || "solid", lineColor: reportRgb.catPositions, positionOnly: true });
  });
  const pathwayY = foot + 5 + exams.length * 4;
  const summaryY = pathwayY;
  drawEmphasizedPdfText(doc, `AVERAGE TOTAL: ${fmt(row.avgTotal)}   MEAN: ${fmt(row.avgMean)}`, 78, summaryY, 7.5, reportRgb.totalMarks);
  const pointsSummaryLabel = `OVERALL POSITION: ${row.overall.position ?? "—"} / ${row.overall.outOf}   TOTAL POINTS: `;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  drawEmphasizedPdfText(doc, pointsSummaryLabel, 78, summaryY + 5, 7.5, reportRgb.positions);
  doc.setTextColor(...reportRgb.points);
  const pointsSummaryValue = String(row.totalPoints ?? "—");
  const pointsSummaryValueX =    78 +    doc.getTextWidth(pointsSummaryLabel.trimEnd()) +    REPORT_CARD_LABEL_VALUE_GAP_MM;
  doc.text(pointsSummaryValue, pointsSummaryValueX, summaryY + 5);
  underlineNumericPdfParts(doc, pointsSummaryValue, pointsSummaryValueX, summaryY + 5);

  // Metric colors are intentionally limited to numeric values; remarks and
  // staff labels below the summary must retain the original black text.
  doc.setTextColor(20, 20, 20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.text("HEADTEACHER /", 78, summaryY + 11);
  doc.text("DEPUTY HEADTEACHER", 78, summaryY + 15);
  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.5);
  // Keep this text inside its own column so it cannot run beneath the stamp box.
  drawFittedPdfText(doc, row.headRemark ?? "", 120, summaryY + 13, 40, 7.5, 2.6, "italic");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.text("CLASS TEACHER'S NAME", 78, summaryY + 21);
  doc.setFont("helvetica", "normal");
  drawFittedPdfText(doc, stream?.classTeacherLabel || "—", 120, summaryY + 21, 40, 7, 2.6);
  doc.setFont("helvetica", "bold");
  doc.text("REMARKS", 78, summaryY + 26);
  doc.setFont("helvetica", "italic");
  drawFittedPdfText(doc, row.classRemark ?? "", 120, summaryY + 26, 40, 7, 2.6, "italic");
  if (profile.showTeacherInitials) {
    doc.setFont("helvetica", "bold");
    doc.text("TEACHER INITIALS", 78, summaryY + 31);
    doc.setFont("helvetica", "normal");
    doc.text(stream?.classTeacherInitials || "Not recorded", 120, summaryY + 31);
  }
  const termMessages = reportCardPdfMessages(profile);
  if (termMessages.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.4);
    doc.setTextColor(20, 20, 20);
    let messageY = Math.min(193, Math.max(line + 2.5, foot + 36));
    for (const message of termMessages) {
      const messageLines = doc.splitTextToSize(message, 210) as string[];
      doc.text(messageLines, 8, messageY);
      messageY += messageLines.length * 2.3 + 1.2;
    }
  }
  doc.setFont("helvetica", "normal");
  doc.text("PARENT'S SIGN  ______________________________", 8, 200);

  doc.setDrawColor(...navy);
  doc.rect(226, foot + 4, 62, 27);
  const summary = [
    ["POSITION", row.overall.position == null ? "—" : String(row.overall.position)],
    ["TOTAL POINTS", row.totalPoints == null ? "—" : String(row.totalPoints)],
    ["LEVEL", row.level ?? "—"],
    ["REMARKS", row.headRemark ?? "—"],
  ];
  summary.forEach((pair, index) => {
    const y = foot + 8 + index * 6;
    const metricColor = pair[0] === "POSITION" ? reportRgb.positions
      : pair[0] === "TOTAL POINTS" ? reportRgb.points
        : pair[0] === "LEVEL" ? hexRgb(reportLevelColor(pair[1], profile, bands.map((band) => band.code)), reportRgb.levels) : ([20, 20, 20] as [number, number, number]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(pair[0] === "POSITION" || pair[0] === "TOTAL POINTS" ? 7.5 : 7);
    doc.setTextColor(20, 20, 20);
    doc.text(pair[0], 229, y); const valueLayout = reportCardSummaryValueLayout(doc.getTextWidth(pair[0]));
    if (pair[0] === "REMARKS") {
      doc.setFont("helvetica", "normal");
      doc.setTextColor(20, 20, 20);
      drawFittedPdfText(doc, pair[1], valueLayout.x, y, valueLayout.width, 7, 2.6);
    } else if (pair[0] === "LEVEL") {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(...metricColor);
      doc.text(pair[1], valueLayout.x, y, { maxWidth: valueLayout.width });
    } else {
      drawMetricNumberText(doc, pair[1], valueLayout.x, y, valueLayout.width, pair[0] === "POSITION" || pair[0] === "TOTAL POINTS" ? 7.5 : 7, metricColor);
    }
  });
}

type PositionUnderlineOptions = { underline: boolean; lineStyle?: "solid" | "double" | "dashed" | "dotted"; lineColor?: [number, number, number]; positionOnly?: boolean };

function drawEmphasizedPdfText(doc: import("jspdf").jsPDF, text: string, x: number, y: number, fontSize = 7.2, color: [number, number, number] = [20, 20, 20], positionColor: [number, number, number] = color, underlineOptions?: PositionUnderlineOptions) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(fontSize);
  const numericPart = /\d+(?:\.\d+)?/g;
  let cursor = x;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = numericPart.exec(text))) {
    const label = text.slice(lastIndex, match.index);
    if (label) {
      doc.setTextColor(20, 20, 20);
      doc.text(label, cursor, y);
      cursor += doc.getTextWidth(label);
    }
    const prefix = text.slice(0, match.index).toUpperCase();
    const metricColor = /POSITION:\s*[\d./ ]*$/.test(prefix) ? positionColor : color;
    doc.setTextColor(...metricColor);
    doc.text(match[0], cursor, y);
    cursor += doc.getTextWidth(match[0]);
    lastIndex = match.index + match[0].length;
  }
  const tail = text.slice(lastIndex);
  if (tail) {
    doc.setTextColor(20, 20, 20);
    doc.text(tail, cursor, y);
  }
  underlineNumericPdfParts(doc, text, x, y, underlineOptions);
}

function drawMetricNumberText(doc: import("jspdf").jsPDF, text: string, x: number, y: number, maxWidth: number, fontSize: number, color: [number, number, number]) {
  doc.setFont("helvetica", "bold");
  let size = fontSize;
  doc.setFontSize(size);
  while (size > 2.8 && doc.getTextWidth(text) > maxWidth) {
    size -= 0.2;
    doc.setFontSize(size);
  }
  const numericPart = /\d+(?:\.\d+)?/g;
  let cursor = x;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = numericPart.exec(text))) {
    const label = text.slice(lastIndex, match.index);
    if (label) {
      doc.setTextColor(20, 20, 20);
      doc.text(label, cursor, y);
      cursor += doc.getTextWidth(label);
    }
    doc.setTextColor(...color);
    doc.text(match[0], cursor, y);
    cursor += doc.getTextWidth(match[0]);
    lastIndex = match.index + match[0].length;
  }
  const tail = text.slice(lastIndex);
  if (tail) {
    doc.setTextColor(20, 20, 20);
    doc.text(tail, cursor, y);
  }
}

function drawFittedPdfText(
  doc: import("jspdf").jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxFontSize: number,
  minFontSize: number,
  style: "normal" | "italic" = "normal",
) {
  let fontSize = maxFontSize;
  doc.setFont("helvetica", style);
  doc.setFontSize(fontSize);
  while (fontSize > minFontSize && doc.getTextWidth(text) > maxWidth) {
    fontSize -= 0.25;
    doc.setFontSize(fontSize);
  }
  // Keep the complete remark inside its cell even when shrinking to the
  // minimum font size is not enough. jsPDF's character spacing is applied
  // without dropping or clipping the end of the string.
  const textWidth = doc.getTextWidth(text);
  const charSpace = text.length > 1 && textWidth > maxWidth
    ? (maxWidth - textWidth) / (text.length - 1)
    : 0;
  doc.text(text, x, y, charSpace ? { charSpace } : undefined);
}

function drawBoldFittedPdfText(
  doc: import("jspdf").jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxFontSize: number,
  minFontSize: number,
) {
  let fontSize = maxFontSize;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(fontSize);
  while (fontSize > minFontSize && doc.getTextWidth(text) > maxWidth) {
    fontSize -= 0.2;
    doc.setFontSize(fontSize);
  }
  const textWidth = doc.getTextWidth(text);
  const charSpace = text.length > 1 && textWidth > maxWidth
    ? (maxWidth - textWidth) / (text.length - 1)
    : 0;
  doc.text(text, x, y, charSpace ? { charSpace } : undefined);
}

function underlineNumericPdfParts(doc: import("jspdf").jsPDF, text: string, x: number, y: number, options?: PositionUnderlineOptions) {
  const numericPart = /\d+(?:\.\d+)?/g;
  let cursor = x;
  let match: RegExpExecArray | null;
  let lastIndex = 0;
  if (options?.underline === false) return;
  const lineColor = options?.lineColor ?? [165, 175, 185];
  doc.setDrawColor(...lineColor);
  doc.setLineWidth(0.35);
  while ((match = numericPart.exec(text))) {
    const prefix = text.slice(0, match.index).toUpperCase();
    const isPositionNumber = /POSITION:\s*[^\d]*$/.test(prefix) || /POSITION:\s*[\d./ ]*$/.test(prefix);
    if (options?.positionOnly && !isPositionNumber) {
      cursor += doc.getTextWidth(text.slice(lastIndex, match.index));
      cursor += doc.getTextWidth(match[0]);
      lastIndex = match.index + match[0].length;
      continue;
    }
    cursor += doc.getTextWidth(text.slice(lastIndex, match.index));
    const width = doc.getTextWidth(match[0]);
    const style = options?.lineStyle ?? "solid";
    const drawLine = (lineY: number) => {
      if (style === "solid" || style === "double") doc.line(cursor, lineY, cursor + width, lineY);
      else {
        const step = style === "dotted" ? 0.8 : 2;
        const segment = style === "dotted" ? 0.15 : 1.1;
        for (let position = cursor; position < cursor + width; position += step) doc.line(position, lineY, Math.min(cursor + width, position + segment), lineY);
      }
    };
    drawLine(y + 1.1);
    if (style === "double") drawLine(y + 1.6);
    cursor += width;
    lastIndex = match.index + match[0].length;
  }
}

function pathwayResultsScope(coverage: string | undefined) {
  const range = coverage?.match(/Grades?\s+(\d+)(?:\s*[–-]\s*(\d+))?/i);
  if (!range) return "RESULTS USED: SCOPE UNAVAILABLE";
  const first = Number(range[1]);
  const last = Number(range[2] ?? range[1]);
  if (first === last) return `RESULTS USED: GRADE ${first} ONLY`;
  if (last === first + 1) return `RESULTS USED: GRADES ${first} & ${last}`;
  return `RESULTS USED: GRADES ${first}–${last}`;
}

function pathwayName(key: "stem" | "socialSciences" | "artsSports") {
  return key === "artsSports" ? "Arts & Sports" : key === "socialSciences" ? "Social Sciences" : "STEM";
}

function pathwayRankingText(ranking: Array<"stem" | "socialSciences" | "artsSports">) {
  const labels = ["Strongest", "Second", "Third"];
  return labels.map((label, index) => `${label}: ${ranking[index] ? pathwayName(ranking[index]) : "—"}`).join(" · ");
}

function pathwayCalculationDate(value: string | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${date.getUTCFullYear()}`;
}

function drawDownloadedPathway(
  doc: import("jspdf").jsPDF,
  input: DrawInput,
  navy: [number, number, number],
  brass: [number, number, number],
) {
  const pathway = input.extras?.pathwayScores;
  const estimate = input.showPathwayEstimate === false ? undefined : input.extras?.pathwayEstimate;
  if (!pathway && !estimate) return;

  // This is the upper blank area beside the learner details. Keep the lower
  // middle of the card empty for the office JS school stamp.
  const x = 88;
  const y = 62.4;
  const width = 96;
  const height = estimate ? 25 : 18.5;
  const items = estimate
    ? [["ARTS & SPORTS", estimate.values.artsSports?.score ?? null], ["SOCIAL SCIENCES", estimate.values.socialSciences?.score ?? null], ["STEM", estimate.values.stem?.score ?? null]] as const
    : [["ARTS & SPORTS", pathway?.artsSports ?? null], ["SOCIAL SCIENCES", pathway?.socialSciences ?? null], ["STEM", pathway?.stem ?? null]] as const;

  doc.setDrawColor(170, 185, 202);
  doc.setFillColor(248, 251, 255);
  doc.roundedRect(x, y, width, height, 1.5, 1.5, "FD");
  doc.setFillColor(...navy);
  doc.roundedRect(x + 0.8, y + 0.8, width - 1.6, 4.6, 1, 1, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.2);
  doc.setTextColor(255, 255, 255);
  doc.text(estimate ? "KJSEA PATHWAY ESTIMATES" : "KJSEA PATHWAY RESULTS", x + width / 2, y + 3.9, { align: "center" });
  if (estimate) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(4.6);
    doc.setTextColor(...brass);
    doc.text("SCHOOL-BASED · NOT OFFICIAL KNEC", x + 2, y + 7.3);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(4.4);
    doc.setTextColor(...navy);
    drawFittedPdfText(doc, pathwayResultsScope(estimate.coverage), x + 2, y + 9.4, width - 4, 4.4, 3.8);
  }

  const columnWidth = width / 3;
  items.forEach(([label, value], index) => {
    const columnX = x + index * columnWidth;
    if (index > 0) {
      doc.setDrawColor(220, 228, 237);
      doc.line(columnX, y + (estimate ? 10 : 5.5), columnX, y + height - 1.2);
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.1);
    doc.setTextColor(...navy);
    doc.text(label, columnX + columnWidth / 2, y + (estimate ? 12.8 : 9.1), { align: "center" });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(estimate ? 7.1 : 8.2);
    doc.setTextColor(...navy);
    doc.text(value == null ? "— / 75" : `${value.toFixed(2)} / 75`, columnX + columnWidth / 2, y + (estimate ? 17.5 : 15.5), { align: "center" });
  });
  if (estimate) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(4.3);
    doc.setTextColor(...navy);
    drawFittedPdfText(doc, pathwayRankingText(estimate.ranking), x + 2, y + 21.4, width - 4, 4.3, 3.6);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(4.1);
    doc.setTextColor(70, 80, 92);
    drawFittedPdfText(doc, `Coverage: ${estimate.coverage} · Calculated: ${pathwayCalculationDate(estimate.calculatedAt)}`, x + 2, y + 23.1, width - 4, 4.1, 3.4);
  }
}

function drawDownloadedStampArea(
  doc: import("jspdf").jsPDF,
  navy: [number, number, number],
  foot: number,
) {
  // Reserve the lower-middle area for the office JS school stamp without
  // adding a stamp or altering the on-screen report-card layout.
  const x = 164;
  const y = foot + 3;
  const width = 60;
  const height = 31;
  doc.setDrawColor(215, 220, 225);
  doc.setLineWidth(0.18);
  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, width, height, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(2.8);
  doc.setTextColor(225, 228, 232);
  doc.text("OFFICIAL SCHOOL STAMP", x + width / 2, y + 4.5, { align: "center" });
  doc.setDrawColor(235, 238, 241);
  doc.setLineWidth(0.12);
  doc.line(x + 3, y + 6.5, x + width - 3, y + 6.5);
  doc.setLineWidth(0.2);
}

function drawChart(
  doc: import("jspdf").jsPDF,
  subjects: Subject[],
  exams: Exam[],
  row: Decorated,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  doc.setDrawColor(210, 210, 210);
  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, w, h, "FD");
  const gap = w / subjects.length;
  const colors: Array<[number, number, number]> = [
    [29, 78, 137],
    [196, 122, 44],
    [120, 130, 140],
  ];
  subjects.forEach((subject, index) => {
    const cell = row.cells.find((item) => item.subjectId === subject.id);
    const scores = [
      exams[0] ? cell?.byExam[exams[0].id] : null,
      exams[1] ? cell?.byExam[exams[1].id] : null,
      cell?.avg ?? null,
    ];
    doc.setFont("helvetica", "bold");
    doc.setFontSize(4);
    doc.setTextColor(25, 35, 48);
    scores.forEach((score, series) => {
      const height = Math.max(0, Math.min(100, score ?? 0)) / 100 * (h - 10);
      doc.setFillColor(...colors[series]);
      const bx = x + index * gap + 1.2 + series * 2.3;
      const barTop = y + h - 5 - height;
      doc.rect(bx, barTop, 2.1, height, "F");
      if (score != null) {
        const label = Number.isInteger(score) ? String(score) : String(Number(score.toFixed(1)));
        doc.text(label, bx + 1.05, barTop - 0.8, { align: "center", maxWidth: gap / 3 });
      }
    });
    doc.setFillColor(255, 255, 255);
    doc.rect(x + index * gap, y + h - 5.2, gap, 5.2, "F");
    doc.setFontSize(subjects.length > 7 ? 3.8 : 4.5);
    doc.setTextColor(40, 40, 40);
    doc.text(subject.shortName || subject.name, x + index * gap + gap / 2, y + h - 1.5, { align: "center", maxWidth: Math.max(4, gap - 0.5) });
  });
}

export async function downloadMarklist(options: {
  fileName: string;
  profile: Profile;
  grade: Grade;
  streamName: string;
  examName: string;
  subjects: Subject[];
  learners: Array<{ roll: number; fullName: string; gender: string; admissionNumber?: string | null; scores: Record<string, number | null> }>;
  blankRows: number;
  subjectOnly: Subject | null;
  logo: string;
  periodLabel: string;
  orientation?: "portrait" | "landscape";
}) {
  const { jsPDF } = await import("jspdf");
  const orientation = options.orientation ?? (options.subjectOnly ? "portrait" : "landscape");
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const headY = 38;
  const rows = [
    ...options.learners.map((learner) => learner),
    ...Array.from({ length: options.blankRows }, (_, index) => ({
      roll: options.learners.length + index + 1,
      fullName: "",
      gender: "",
      admissionNumber: "",
      scores: {} as Record<string, number | null>,
    })),
  ];
  const rowHeight = options.subjectOnly ? 7 : 6.2;
  const firstRowY = headY + 6;
  const pageCapacity = Math.max(1, Math.floor((pageH - 18 - firstRowY) / rowHeight) + 1);
  const pages = chunkMarklistRows(rows, pageCapacity);

  function drawHeading(pageNumber: number) {
    doc.setFillColor(255, 252, 247);
    doc.rect(0, 0, pageW, 33, "F");
    doc.setDrawColor(154, 116, 48);
    doc.rect(4, 2, pageW - 8, 29);
    paintPdfLogo(doc, options.logo, 6, 4, 30, 22.5);
    paintPdfLogo(doc, options.logo, pageW - 36, 4, 30, 22.5);
    doc.setTextColor(14, 42, 74);
    doc.setFont("times", "bold");
    doc.setFontSize(14);
    doc.text(options.profile.name, pageW / 2, 9, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text(`VISION: ${options.profile.vision}`, pageW / 2, 13, { align: "center", maxWidth: pageW - 80 });
    doc.text(`MISSION: ${options.profile.mission}`, pageW / 2, 17, { align: "center", maxWidth: pageW - 80 });
    doc.setFont("times", "bold");
    doc.setFontSize(8.5);
    doc.text(`MOTTO: ${options.profile.motto}`, pageW / 2, 21, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`${options.periodLabel}  ·  ${options.grade.name}  ·  ${options.streamName}  ·  ${options.examName}  ·  ${options.subjectOnly ? options.subjectOnly.name : "ALL SUBJECTS"}`, pageW / 2, 28, { align: "center" });
    doc.setTextColor(20, 20, 20);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text("Subject teacher ______________________     Class teacher ______________________     Date ______________", 12, pageH - 10, { maxWidth: pageW * 0.72 });
    doc.setFontSize(7);
    doc.text(`Page ${pageNumber} of ${pages.length}`, pageW - 10, pageH - 10, { align: "right" });
  }

  pages.forEach((pageRows, pageIndex) => {
    if (pageIndex > 0) doc.addPage("a4", orientation);
    drawHeading(pageIndex + 1);
    const tableBottom = Math.min(pageH - 18, firstRowY + pageRows.length * rowHeight);
    doc.setFillColor(29, 78, 77);
    doc.rect(5, headY - 5, pageW - 10, 7, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    if (options.subjectOnly) {
      const headers = ["#", "ADMISSION NO.", "LEARNER", "SCORE / 100", "LEVEL", "COMMENT"];
      const xs = [8, 20, 53, 5 + (pageW - 10) * 0.625, 5 + (pageW - 10) * 0.74, 5 + (pageW - 10) * 0.845];
      const bounds = [6, 18, 50, xs[3] - 3, xs[4] - 3, xs[5] - 3, pageW - 6];
      headers.forEach((header, index) => doc.text(header, xs[index], headY, { maxWidth: index < 3 ? undefined : xs[index + 1] ? xs[index + 1] - xs[index] - 3 : pageW - xs[index] - 8 }));
      doc.setTextColor(20, 20, 20);
      doc.setFont("helvetica", "normal");
      pageRows.forEach((learner, index) => {
        const y = firstRowY + index * rowHeight;
        doc.text(String(learner.roll), xs[0], y);
        doc.text((learner.admissionNumber || "—").slice(0, 18), xs[1], y);
        doc.text(learner.fullName.slice(0, 34), xs[2], y);
        const score = learner.scores[options.subjectOnly!.id];
        doc.text(score == null ? "" : String(score), xs[3], y);
        doc.setDrawColor(180, 190, 200);
        doc.line(5, y + 2, pageW - 5, y + 2);
      });
      doc.setDrawColor(150, 160, 170);
      bounds.forEach((x) => doc.line(x, headY - 5, x, tableBottom));
    } else {
      const subjects = options.subjects;
      const x0 = 8;
      const subjectStart = 92;
      const subjectGap = Math.max(2, Math.min(19, (pageW - subjectStart - 5) / Math.max(subjects.length, 1)));
      const tableRight = pageW - 5;
      doc.setFontSize(Math.max(4, Math.min(7, subjectGap * 0.65)));
      doc.text("#", x0, headY);
      doc.text("ADMISSION NO.", x0 + 8, headY);
      doc.text("LEARNER", x0 + 38, headY);
      subjects.forEach((subject, index) => doc.text(subject.shortName.slice(0, 12), subjectStart + index * subjectGap, headY, { maxWidth: Math.max(2, subjectGap - 0.5) }));
      doc.setTextColor(20, 20, 20);
      doc.setFont("helvetica", "normal");
      pageRows.forEach((learner, index) => {
        const y = firstRowY + index * rowHeight;
        doc.text(String(learner.roll), x0, y);
        doc.text((learner.admissionNumber || "—").slice(0, 15), x0 + 8, y);
        doc.text(learner.fullName.slice(0, 25), x0 + 38, y);
        subjects.forEach((subject, subjectIndex) => {
          const score = learner.scores[subject.id];
          doc.text(score == null ? "" : String(score), subjectStart + subjectIndex * subjectGap, y);
        });
        doc.setDrawColor(225, 220, 208);
        doc.line(5, y + 1.4, tableRight, y + 1.4);
      });
      doc.setDrawColor(150, 160, 170);
      [5, 14, 45, 89, ...subjects.map((_, index) => subjectStart - 3 + index * subjectGap), tableRight].forEach((x) => doc.line(x, headY - 5, x, tableBottom));
    }
  });
  doc.save(options.fileName); notifyDownloadReady();
}

export async function qrFor(text: string) {
  const QR = (await import("qrcode")).default;
  return QR.toDataURL(text, { margin: 0, width: 220, color: { dark: "#0e2a4a", light: "#ffffff" } });
}

export type MeritPdfAnalytics = {
  summary: Array<{ label: string; value: string }>;
  subjectMeans: Array<{ name: string; mean: number }>;
  subjectMeanMax?: number;
  subjectPositions?: Array<{ position: string; name: string; mean: number | null; meanMarks?: number | null; meanPoints?: number | null; subjectLevel?: string | null }>;
  levelDistribution?: Array<{ level: string; students: number; boys: number; girls: number; other: number }>;
  streamMeans: Array<{ name: string; mean: number }>;
  streamMeanMax?: number;
  scoreBands: Array<{ label: string; count: number }>;
  insights: Array<{ label: string; value: string; detail: string }>;
  trend: string;
  review: string;
};

function drawSubjectPositionColumn(
  doc: import("jspdf").jsPDF,
  subjects: NonNullable<MeritPdfAnalytics["subjectPositions"]>,
  levels: NonNullable<MeritPdfAnalytics["levelDistribution"]>,
  x: number,
  topY: number,
  pageH: number,
  levelColors: Record<string, string> = {},
  title = "SUBJECT POSITIONS",
): number {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(14, 42, 74);
  doc.text(title, x, topY);
  doc.setFontSize(5.8);
  doc.setTextColor(100, 100, 100);
  doc.text("POS", x + 2, topY + 5);
  doc.text("SUBJECT", x + 14, topY + 5);
  doc.text("LEVEL", x + 43, topY + 5, { align: "center" });
  doc.text("MEAN MARKS", x + 65, topY + 5, { align: "right" });
  doc.text("MEAN PTS", x + 81, topY + 5, { align: "right" });
  doc.setTextColor(20, 20, 20);
  doc.setFont("helvetica", "normal");

  const contentY = topY + 9;
  const availableHeight = Math.max(0, pageH - 10 - contentY);
  const levelRowCount = levels.length ? levels.length + 1 : 1;
  const levelRowHeight = Math.min(4.8, Math.max(3.5, (availableHeight * 0.36) / levelRowCount));
  const levelBlockHeight = 13 + levelRowHeight * levelRowCount;
  const subjectAvailableHeight = Math.max(0, availableHeight - levelBlockHeight - 3);
  const subjectRowHeight = subjects.length ? Math.min(4.8, subjectAvailableHeight / subjects.length) : 0;
  let y = contentY;
  if (!subjects.length) {
    doc.setFontSize(7);
    doc.text("No subjects available.", x + 2, y);
    y += 4;
  } else {
    subjects.forEach((subject, index) => {
      if (index % 2 === 1) {
        doc.setFillColor(246, 244, 238);
        doc.rect(x, y - 3.2, 83, subjectRowHeight, "F");
      }
      doc.setFontSize(Math.max(4.5, Math.min(7, subjectRowHeight * 1.35)));
      doc.text(subject.position, x + 2, y);
      doc.text(subject.name, x + 14, y, { maxWidth: 27 });
      const marksMean = subject.meanMarks ?? (subject.meanPoints == null ? subject.mean : null);
      const pointsMean = subject.meanPoints;
      const levelColor = subject.subjectLevel && levelColors[subject.subjectLevel]
        ? hexRgb(levelColors[subject.subjectLevel], meritColors.levels.text)
        : meritColors.levels.text;
      doc.setTextColor(...levelColor);
      doc.text(subject.subjectLevel || "—", x + 43, y, { align: "center" });
      doc.setTextColor(20, 20, 20);
      doc.text(marksMean == null ? "—" : marksMean.toFixed(2), x + 65, y, { align: "right" });
      doc.text(pointsMean == null ? "—" : pointsMean.toFixed(2), x + 81, y, { align: "right" });
      y += subjectRowHeight;
    });
  }
  doc.setDrawColor(215, 210, 198);
  doc.line(x, topY + 6.5, x + 83, topY + 6.5);
  y += 3;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(14, 42, 74);
  doc.text(title === "SUBJECT POSITIONS" ? "LEARNERS BY LEVEL" : "LEVEL COUNTS (continued)", x, y);
  y += 4;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(5.4);
  doc.setTextColor(100, 100, 100);
  doc.text("LEVEL", x + 2, y);
  doc.text("STUDENTS", x + 49, y, { align: "right" });
  doc.text("BOYS", x + 60, y, { align: "right" });
  doc.text("GIRLS", x + 71, y, { align: "right" });
  doc.text("OTHER", x + 81, y, { align: "right" });
  doc.setDrawColor(215, 210, 198);
  doc.line(x, y + 1.5, x + 83, y + 1.5);
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setTextColor(20, 20, 20);

  if (!levels.length) {
    doc.setFontSize(6.2);
    doc.text("No learners in the selected roster.", x + 2, y);
    return y + levelRowHeight;
  }

  const totals = levels.reduce((total, item) => ({
    students: total.students + item.students,
    boys: total.boys + item.boys,
    girls: total.girls + item.girls,
    other: total.other + item.other,
  }), { students: 0, boys: 0, girls: 0, other: 0 });
  const rows = [...levels, { level: "TOTAL", ...totals }];
  rows.forEach((item, index) => {
    if (index === rows.length - 1) {
      doc.setFillColor(235, 231, 220);
      doc.rect(x, y - 3.2, 83, levelRowHeight, "F");
      doc.setFont("helvetica", "bold");
    } else if (index % 2 === 1) {
      doc.setFillColor(246, 244, 238);
      doc.rect(x, y - 3.2, 83, levelRowHeight, "F");
    }
    doc.setFontSize(Math.max(4.5, Math.min(6.3, levelRowHeight * 1.25)));
    const levelLabel = item.level === "No recorded level" ? "NO LEVEL" : item.level;
    doc.setTextColor(...(levelColors[levelLabel.toUpperCase()] ? hexRgb(levelColors[levelLabel.toUpperCase()], [20, 20, 20]) : [20, 20, 20] as [number, number, number]));
    doc.text(levelLabel, x + 2, y, { maxWidth: 38 });
    doc.setTextColor(20, 20, 20);
    doc.text(String(item.students), x + 49, y, { align: "right" });
    doc.text(String(item.boys), x + 60, y, { align: "right" });
    doc.text(String(item.girls), x + 71, y, { align: "right" });
    doc.text(String(item.other), x + 81, y, { align: "right" });
    doc.setFont("helvetica", "normal");
    y += levelRowHeight;
  });
  return y;
}

/** Merit list as a PDF: school letterhead on every page, the ranked table, and (optionally) graphs and advanced analytics. */
export async function downloadMeritListPdf(options: {
  fileName: string;
  profile: Profile;
  logo: string;
  title: string;
  periodLabel: string;
  subjects: Array<{ shortName: string }>;
  rows: Array<{ position: string; roll: number; admission: string; name: string; stream: string; scores: string[]; mean: string; totalPoints?: string; totalMarks?: string; level: string }>;
  streamSummary: Array<{ name: string; meanLabel: string; learnerCount: number; topLearner: string }>;
  analytics: MeritPdfAnalytics | null;
  meanHeader?: string | null;
  totalPointsHeader?: string | null;
  totalMarksHeader?: string | null;
  levelHeader?: string | null;
  orientation?: "landscape" | "portrait";
  compactPointsLayout?: boolean;
  levelCodes?: string[];
}) {
  const { jsPDF } = await import("jspdf");
  const orientation = options.orientation ?? "landscape";
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();

  const preparedLetterhead = prepareMeritPdfLetterhead(doc, options.profile, options.title, options.periodLabel, pageW);
  const letterhead = () => drawMeritPdfLetterhead(doc, preparedLetterhead, options.logo, pageW);
  const levelColors = reportLevelColorMap(options.profile, options.levelCodes ?? []);

  // ---- ranked table ----
  let y = letterhead();
  const subjects = options.subjects;
  const left = 5;
  const compactPortrait = options.compactPointsLayout && orientation === "portrait";
  const base = options.compactPointsLayout
      ? compactPortrait
      ? { pos: 6, roll: 6, adm: 14, name: 28, stream: 9, mean: 11, level: 14 }
      : { pos: 7, roll: 7, adm: 16, name: 34, stream: 11, mean: 13, level: 13 }
    : orientation === "portrait"
      ? { pos: 7, roll: 7, adm: 17, name: 31, stream: 10, mean: 12, level: 11 }
      : { pos: 10, roll: 9, adm: 20, name: 42, stream: 14, mean: 13, level: 11 };
  const showMean = options.meanHeader !== null;
  const showTotalPoints = options.totalPointsHeader != null;
  const showTotalMarks = options.totalMarksHeader != null;
  const showLevel = options.levelHeader !== null;
  const identityWidths = [base.pos, base.roll, base.adm, base.name, base.stream];
  const totalPointsWidth = options.compactPointsLayout ? 14 : 13;
  const totalMarksWidth = compactPortrait ? 13 : options.compactPointsLayout ? 14 : 15;
  const endingWidths = [
    ...(showMean ? [base.mean] : []),
    ...(showTotalPoints ? [totalPointsWidth] : []),
    ...(showTotalMarks ? [totalMarksWidth] : []),
    ...(showLevel ? [base.level] : []),
  ];
  const subjectW = Math.max(1, (pageW - 10 - identityWidths.reduce((a, b) => a + b, 0) - endingWidths.reduce((a, b) => a + b, 0)) / Math.max(subjects.length, 1));
  const widths = [...identityWidths, ...subjects.map(() => subjectW), ...endingWidths];
  const xs: number[] = [];
  let cursor = left;
  for (const width of widths) {
    xs.push(cursor);
    cursor += width;
  }
  const tableRight = cursor;
  const heads = ["POS", "NO.", "ADM NO.", "LEARNER", "STREAM", ...subjects.map((subject) => subject.shortName.slice(0, 7)), ...(showMean ? [options.meanHeader ?? "MEAN"] : []), ...(showTotalPoints ? [options.totalPointsHeader!] : []), ...(showTotalMarks ? [options.totalMarksHeader!] : []), ...(showLevel ? [options.levelHeader ?? "LEVEL"] : [])];
  const semanticKindAt = (column: number): MeritColumnKind | null => {
    if (column >= 5 && column < 5 + subjects.length) return "marks";
    let nextColumn = 5 + subjects.length;
    if (showMean) { if (column === nextColumn) return "marks"; nextColumn += 1; }
    if (showTotalPoints) { if (column === nextColumn) return "points"; nextColumn += 1; }
    if (showTotalMarks) { if (column === nextColumn) return "marks"; nextColumn += 1; }
    if (showLevel && column === nextColumn) return "levels";
    return null;
  };
  const drawHead = (y: number) => {
    doc.setFillColor(29, 78, 77);
    doc.rect(left, y - 4.5, tableRight - left, 6.5, "F");
    heads.forEach((_, index) => {
      const kind = semanticKindAt(index);
      if (!kind) return;
      doc.setFillColor(...meritColors[kind].text);
      doc.rect(xs[index], y - 4.5, widths[index], 6.5, "F");
    });
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    const headerSize = compactPortrait ? 6.4 : options.compactPointsLayout ? 5.8 : orientation === "portrait" ? 5.8 : 7;
    heads.forEach((head, i) => {
      const label = String(head).slice(0, (showTotalPoints && head === options.totalPointsHeader) || (showTotalMarks && head === options.totalMarksHeader) ? 12 : options.compactPointsLayout ? 8 : orientation === "portrait" ? 8 : 12);
      drawMeritFittedText(doc, label, xs[i], y, widths[i], headerSize, i >= 5 ? "center" : "left");
    });
    doc.setTextColor(20, 20, 20);
    doc.setFont("helvetica", "normal");
  };
  drawHead(y);
  y += 6;
  const rowH = compactPortrait ? 5.8 : 5.4;
  options.rows.forEach((row, index) => {
    if (y > pageH - 14) {
      doc.addPage();
      y = letterhead();
      drawHead(y);
      y += 6;
    }
    if (index % 2 === 1) {
      doc.setFillColor(246, 244, 238);
      doc.rect(left, y - 3.8, tableRight - left, rowH, "F");
    }
    const rowFontSize = compactPortrait ? 6.4 : options.compactPointsLayout ? 5.8 : orientation === "portrait" ? 5.8 : 7;
    doc.setFontSize(rowFontSize);
    const cells = [row.position, String(row.roll), row.admission || "—", row.name, row.stream, ...row.scores, ...(showMean ? [row.mean] : []), ...(showTotalPoints ? [row.totalPoints ?? "—"] : []), ...(showTotalMarks ? [row.totalMarks ?? "—"] : []), ...(showLevel ? [row.level] : [])];
	    cells.forEach((cell, i) => {
	      const kind = semanticKindAt(i);
	      if (!kind) {
	        doc.setTextColor(20, 20, 20);
	        // Keep learner names visually prominent in both portrait and landscape
	        // merit lists; identity columns remain single-line in compact portrait.
	        doc.setFont("helvetica", i === 3 ? "bold" : "normal");
	        if (compactPortrait) {
	          drawMeritSingleLineText(doc, String(cell), xs[i], y, widths[i] - 1, rowFontSize, [20, 20, 20], i === 0 || i === 1 ? "center" : "left");
	        } else {
	          drawMeritFittedText(doc, String(cell), xs[i], y, widths[i], rowFontSize, i === 0 || i === 1 ? "center" : "left");
	        }
	        doc.setFont("helvetica", "normal");
	        return;
	      }
      doc.setFillColor(...meritColors[kind].fill);
      doc.rect(xs[i], y - 3.8, widths[i], rowH, "F");
      const isCombinedCell = options.compactPointsLayout && ((i >= 5 && i < 5 + subjects.length) || kind === "levels");
      drawMeritSemanticText(doc, String(cell), xs[i], y, widths[i] - 1, kind, rowFontSize, isCombinedCell, levelColors);
    });
    y += rowH;
  });
  if (!options.rows.length) doc.text("No learners in this class for the selected year and term.", left + 2, y);

  // Stream means are always included in the merit-list PDF, even when optional analytics are disabled.
  y += 2;
  if (y > pageH - 28) { doc.addPage(); y = letterhead(); }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(14, 42, 74);
  doc.text("STREAM MEAN SUMMARY", left, y + 2);
  y += 6;
  const streamSummaryColumns = orientation === "portrait"
    ? { learners: left + 45, mean: left + 70, topLearner: left + 96 }
    : { learners: left + 62, mean: left + 91, topLearner: left + 119 };
  doc.setFillColor(29, 78, 77);
  doc.rect(left, y - 3.5, pageW - 10, 5.5, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(6.5);
  doc.text("STREAM", left + 2, y);
  doc.text("LEARNERS", streamSummaryColumns.learners, y);
  doc.text("MEAN", streamSummaryColumns.mean, y);
  doc.text("TOP LEARNER", streamSummaryColumns.topLearner, y);
  y += 6;
  doc.setTextColor(20, 20, 20);
  doc.setFont("helvetica", "normal");
  options.streamSummary.forEach((item, index) => {
    if (y > pageH - 10) { doc.addPage(); y = letterhead(); }
    if (index % 2 === 1) { doc.setFillColor(246, 244, 238); doc.rect(left, y - 3.5, pageW - 10, 5.5, "F"); }
    doc.setFontSize(7);
    doc.text(item.name, left + 2, y, { maxWidth: streamSummaryColumns.learners - left - 4 });
    doc.text(String(item.learnerCount), streamSummaryColumns.learners, y);
    doc.text(item.meanLabel, streamSummaryColumns.mean, y);
    doc.text(item.topLearner, streamSummaryColumns.topLearner, y, { maxWidth: pageW - streamSummaryColumns.topLearner - 8 });
    y += 5.5;
  });
  if (!options.streamSummary.length) { doc.setFontSize(7); doc.text("No stream results available for this grade.", left + 2, y); y += 5; }

  // ---- graphs and advanced analytics (optional) ----
  const a = options.analytics;
  if (a) {
    if (shouldStartMeritPdfSectionOnNewPage(y, pageH, 80)) {
      doc.addPage();
      y = letterhead();
    } else {
      y += 5;
    }
    const heading = (text: string) => {
      if (y > pageH - 24) { doc.addPage(); y = letterhead(); }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(14, 42, 74);
      doc.text(text, left, y);
      doc.setTextColor(20, 20, 20);
      doc.setFont("helvetica", "normal");
      y += 5;
    };
    const addAnalyticsContinuation = (text: string) => {
      doc.addPage();
      y = letterhead();
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(14, 42, 74);
      doc.text(`${text} (continued)`, left, y);
      doc.setTextColor(20, 20, 20);
      doc.setFont("helvetica", "normal");
      y += 5;
    };
    heading("Class summary");
    const colW = (pageW - 10) / 4;
    const summarySegmentLines = 36;
    for (let start = 0; start < a.summary.length; start += 4) {
      const items = a.summary.slice(start, start + 4).map((item) => ({
        ...item,
        labelLines: doc.splitTextToSize(item.label.toUpperCase(), colW - 7) as string[],
        valueLines: doc.splitTextToSize(item.value, colW - 7) as string[],
      }));
      const longest = Math.max(1, ...items.map((item) => item.valueLines.length));
      for (let offset = 0; offset < longest; offset += summarySegmentLines) {
        const prepared = items.map((item) => {
          const valueLines = item.valueLines.slice(offset, offset + summarySegmentLines);
          const labelLines = offset === 0 ? item.labelLines : valueLines.length ? ["(continued)"] : [];
          return { ...item, labelLines, valueLines };
        });
        const rowHeight = Math.max(10, ...prepared.map((item) => 4 + item.labelLines.length * 2.5 + item.valueLines.length * 3.3));
        if (y + rowHeight > pageH - 12) addAnalyticsContinuation("Class summary");
        prepared.forEach((item, index) => {
          const cx = left + index * colW;
          doc.setDrawColor(200, 195, 180);
          doc.rect(cx, y, colW - 3, rowHeight);
          doc.setFontSize(6.5);
          doc.setTextColor(110, 110, 110);
          if (item.labelLines.length) doc.text(item.labelLines, cx + 2, y + 2.8);
          doc.setTextColor(20, 20, 20);
          doc.setFontSize(8.5);
          doc.setFont("helvetica", "bold");
          if (item.valueLines.length) doc.text(item.valueLines, cx + 2, y + 3 + item.labelLines.length * 2.6);
          doc.setFont("helvetica", "normal");
        });
        y += rowHeight + 2;
      }
    }
    y += 2;

    const bars = (title: string, data: Array<{ label: string; value: number; text: string }>, max: number, color: [number, number, number]) => {
      heading(title);
      const labelW = 36;
      const barMax = pageW - 10 - labelW - 22;
      doc.setFontSize(7);
      data.forEach((item) => {
        if (y > pageH - 12) {
          doc.addPage();
          y = letterhead();
          heading(`${title} (continued)`);
          doc.setFont("helvetica", "normal");
          doc.setFontSize(7);
        }
        doc.text(item.label, left, y, { maxWidth: labelW - 2 });
        doc.setDrawColor(225, 220, 208);
        doc.rect(left + labelW, y - 3.2, barMax, 3.8);
        doc.setFillColor(...color);
        doc.rect(left + labelW, y - 3.2, Math.max(0.3, (Math.min(item.value, max) / max) * barMax), 3.8, "F");
        doc.text(item.text, left + labelW + barMax + 2, y);
        y += 5.2;
      });
      y += 3;
    };
    bars("Subject means", a.subjectMeans.map((item) => ({ label: item.name, value: item.mean, text: item.mean ? item.mean.toFixed(1) : "—" })), a.subjectMeanMax ?? 100, [29, 78, 137]);
    bars("Stream means", a.streamMeans.map((item) => ({ label: item.name, value: item.mean, text: item.mean ? item.mean.toFixed(1) : "—" })), a.streamMeanMax ?? 100, [31, 122, 77]);
    const total = Math.max(1, a.scoreBands.reduce((sum, band) => sum + band.count, 0));
    bars("Score distribution (learners per mean-score band)", a.scoreBands.map((band) => ({ label: band.label, value: band.count, text: `${band.count} (${Math.round((band.count / total) * 100)}%)` })), total, [180, 100, 20]);

    if (shouldStartMeritPdfSectionOnNewPage(y, pageH, 60)) {
      doc.addPage();
      y = letterhead();
    } else {
      y += 5;
    }
    heading("Advanced learner analytics");
    const subjectColumnX = pageW - 88;
    const analyticsSideTableBottom = drawSubjectPositionColumn(doc, a.subjectPositions ?? [], a.levelDistribution ?? [], subjectColumnX, y - 5, pageH, levelColors);
    const sideInsights = orientation === "portrait" ? a.insights.slice(-5) : [];
    const portraitLeaderInsights = orientation === "portrait"
      ? a.insights.filter((item) => /^Best /.test(item.label) || item.label === "Class average")
      : [];
    const sideColumnWidth = pageW - subjectColumnX - 5;
    const sideColumnLines = (text: string, width = sideColumnWidth) => doc.splitTextToSize(text, width) as string[];
    const portraitSideDetailsFit = orientation === "portrait";
    let portraitSideAnalyticsRendered = false;
    let portraitSideAnalyticsBottom = 0;
    if (portraitSideDetailsFit) {
      let sideY = Math.min(pageH - 72, analyticsSideTableBottom + 8);
      const sidePanelTop = sideY - 3;
      const sidePanelWidth = pageW - subjectColumnX - 4;
      doc.setFillColor(255, 255, 255);
      doc.rect(subjectColumnX - 2, sidePanelTop, sidePanelWidth, pageH - sidePanelTop - 9, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(14, 42, 74);
      doc.text("ADDITIONAL ANALYTICS", subjectColumnX, sideY);
      sideY += 5;
      for (const item of sideInsights) {
        const labelLines = sideColumnLines(item.label.toUpperCase());
        const valueLines = sideColumnLines(item.value);
        const detailLines = sideColumnLines(item.detail);
        const lineCount = Math.max(labelLines.length, valueLines.length, detailLines.length, 1);
        if (sideY + lineCount * 3.2 + 3 > pageH - 12) break;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.3);
        doc.setTextColor(25, 35, 48);
        doc.text(labelLines, subjectColumnX, sideY);
        doc.text(valueLines, subjectColumnX + 30, sideY);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(40, 40, 40);
        doc.text(detailLines, subjectColumnX, sideY + lineCount * 3.2);
        sideY += lineCount * 3.2 + 4;
      }
      const trendLines = sideColumnLines(a.trend || "No term results available.");
      if (sideY + 8 + trendLines.length * 3.5 < pageH - 8) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(14, 42, 74);
        doc.text("TERM TREND", subjectColumnX, sideY);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(30, 30, 30);
        doc.text(trendLines, subjectColumnX, sideY + 4);
        portraitSideAnalyticsBottom = sideY + 4 + trendLines.length * 3.5;
        portraitSideAnalyticsRendered = true;
      }
    }
    let subjectTableBottom: number | null = portraitSideAnalyticsRendered ? pageH : analyticsSideTableBottom;
    doc.setFontSize(7.5);
    const insightLineHeight = 3.5;
    const mainInsights = (sideInsights.length ? a.insights.slice(0, -sideInsights.length) : a.insights)
      .filter((item) => !portraitLeaderInsights.includes(item));
    for (const item of mainInsights) {
      if (!portraitSideAnalyticsRendered && subjectTableBottom != null && y >= subjectTableBottom) subjectTableBottom = null;
      const leftAnalyticsRight = subjectTableBottom == null ? pageW - 5 : subjectColumnX - 10;
      const detailWidth = Math.max(10, leftAnalyticsRight - left - 87);
      const labelLines = doc.splitTextToSize(item.label, 48) as string[];
      const valueLines = doc.splitTextToSize(item.value, 28) as string[];
      const detailLines = doc.splitTextToSize(item.detail, detailWidth) as string[];
      const totalLines = Math.max(labelLines.length, valueLines.length, detailLines.length, 1);
      let offset = 0;
      while (offset < totalLines) {
        const availableLines = Math.floor((pageH - 10 - y - 2) / insightLineHeight);
        if (availableLines < 1) {
          addAnalyticsContinuation("Advanced learner analytics");
          subjectTableBottom = null;
          continue;
        }
        const lineCount = Math.min(availableLines, totalLines - offset);
        const labelChunk = labelLines.slice(offset, offset + lineCount);
        const valueChunk = valueLines.slice(offset, offset + lineCount);
        const detailChunk = detailLines.slice(offset, offset + lineCount);
        const renderedLines = Math.max(labelChunk.length, valueChunk.length, detailChunk.length, 1);
        const needed = Math.max(5, renderedLines * insightLineHeight + 1.5);
        doc.setFont("helvetica", "bold");
        if (labelChunk.length) doc.text(labelChunk, left, y);
        if (valueChunk.length) doc.text(valueChunk, left + 52, y);
        doc.setFont("helvetica", "normal");
        if (detailChunk.length) doc.text(detailChunk, left + 85, y);
        doc.setDrawColor(230, 226, 214);
        doc.line(left, y + needed - 3.2, leftAnalyticsRight, y + needed - 3.2);
        y += needed;
        offset += lineCount;
      }
    }
    if (portraitSideAnalyticsRendered && portraitLeaderInsights.length) {
      let leaderY = portraitSideAnalyticsBottom + 7;
      const leaderWidth = sideColumnWidth;
      if (leaderY + 6 < pageH - 8) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.2);
        doc.setTextColor(14, 42, 74);
        doc.text("CLASS & SUBJECT LEADERS", subjectColumnX, leaderY);
        leaderY += 4;
	        const columnGap = 2;
	        const columnWidth = (leaderWidth - columnGap) / 2;
	        const rowHeight = 8.2;
	        portraitLeaderInsights.forEach((item, index) => {
	          const column = index % 2;
	          if (column === 0 && leaderY + rowHeight > pageH - 8) return;
	          const cellX = subjectColumnX + column * (columnWidth + columnGap);
	          const label = item.label.toUpperCase();
	          doc.setFillColor(index % 2 === 0 ? 250 : 255, index % 2 === 0 ? 252 : 255, 247);
	          doc.setDrawColor(196, 188, 169);
	          doc.setLineWidth(0.2);
	          doc.roundedRect(cellX, leaderY - 1.4, columnWidth, rowHeight - 0.4, 0.7, 0.7, "FD");
          doc.setFont("helvetica", "bold");
          doc.setTextColor(25, 35, 48);
          drawFittedPdfText(doc, label, cellX + 1, leaderY, columnWidth - 2, 3.5, 2.6);
          // Leader values are learner names. Use a dedicated bold fitted
          // renderer so the helper cannot reset them to normal text.
          doc.setTextColor(14, 42, 74);
          drawBoldFittedPdfText(doc, item.value, cellX + 1, leaderY + 2.3, columnWidth - 2, 4.8, 3.2);
          doc.setFont("helvetica", "normal");
          doc.setTextColor(40, 40, 40);
          drawFittedPdfText(doc, item.detail, cellX + 1, leaderY + 4.8, columnWidth - 2, 3.5, 2.6);
          if (column === 1 || index === portraitLeaderInsights.length - 1) leaderY += rowHeight;
        });
      }
    }
    const drawFullWidthText = (text: string, continuationTitle: string) => {
      const lines = doc.splitTextToSize(text, pageW - 10) as string[];
      let offset = 0;
      while (offset < lines.length) {
        let availableLines = Math.floor((pageH - 12 - y - 2) / 3.5);
        if (availableLines < 1) {
          addAnalyticsContinuation(continuationTitle);
          availableLines = Math.floor((pageH - 12 - y - 2) / 3.5);
        }
        const chunk = lines.slice(offset, offset + Math.max(1, availableLines));
        doc.setFontSize(8);
        doc.text(chunk, left, y);
        y += chunk.length * 3.5 + 2;
        offset += chunk.length;
      }
    };
    const sideDetailsFit = orientation === "portrait";
    if (sideDetailsFit && !portraitSideAnalyticsRendered) {
      let sideY = Math.min(pageH - 72, analyticsSideTableBottom + 8);
      const sidePanelTop = sideY - 3;
      const sidePanelWidth = pageW - subjectColumnX - 4;
      doc.setFillColor(255, 255, 255);
      doc.rect(subjectColumnX - 2, sidePanelTop, sidePanelWidth, pageH - sidePanelTop - 9, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(14, 42, 74);
      doc.text("ADDITIONAL ANALYTICS", subjectColumnX, sideY);
      sideY += 5;
      for (const item of sideInsights) {
        const labelLines = sideColumnLines(item.label.toUpperCase());
        const valueLines = sideColumnLines(item.value);
        const detailLines = sideColumnLines(item.detail);
        const lineCount = Math.max(labelLines.length, valueLines.length, detailLines.length, 1);
        if (sideY + lineCount * 3.2 + 3 > pageH - 12) break;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.3);
        doc.setTextColor(25, 35, 48);
        doc.text(labelLines, subjectColumnX, sideY);
        doc.text(valueLines, subjectColumnX + 30, sideY);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(40, 40, 40);
        doc.text(detailLines, subjectColumnX, sideY + lineCount * 3.2);
        sideY += lineCount * 3.2 + 4;
      }
      const trendLines = sideColumnLines(a.trend || "No term results available.");
      if (sideY + 8 + trendLines.length * 3.5 < pageH - 8) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(14, 42, 74);
        doc.text("TERM TREND", subjectColumnX, sideY);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(30, 30, 30);
        doc.text(trendLines, subjectColumnX, sideY + 4);
      } else {
        y = Math.max(y + 3, (subjectTableBottom ?? y) + 3);
        heading("Term trend");
        drawFullWidthText(a.trend || "No term results available.", "Term trend");
      }
    } else if (orientation !== "portrait") {
      y = Math.max(y + 3, (subjectTableBottom ?? y) + 3);
      heading("Term trend");
      drawFullWidthText(a.trend || "No term results available.", "Term trend");
    }
  }

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(110, 110, 110);
    doc.text(`${options.profile.name} · ${options.title} · Page ${page} of ${pages}`, pageW / 2, pageH - 5, { align: "center" });
  }
  doc.save(options.fileName); notifyDownloadReady();
}

/** Subject-level class merit list showing a mark and performance level for every subject and learner. */
export async function downloadSubjectLevelMeritListPdf(options: {
  fileName: string;
  profile: Profile;
  logo: string;
  title: string;
  periodLabel: string;
  subjects: Array<{ id: string; shortName: string; name: string }>;
  rows: Array<{ position: string; roll: number; admission: string; name: string; stream: string; subjectScores: string[]; mean: string; totalPoints: string; totalMarks: string; level: string }>;
  analytics?: MeritPdfAnalytics | null;
  orientation?: "landscape" | "portrait";
  levelCodes?: string[];
}) {
  const { jsPDF } = await import("jspdf");
  const orientation = options.orientation ?? "landscape";
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const left = 5;
  const tableW = pageW - left * 2;
  const rowHeight = SUBJECT_LEVEL_ROW_HEIGHT_MM;
  const subjectSections = subjectLevelSubjectSections(options.subjects, orientation);
  const preparedHeaders = subjectSections.map((_, sectionIndex) => prepareMeritPdfLetterhead(
    doc,
    options.profile,
    options.title,
    `${options.periodLabel} · Subject group ${sectionIndex + 1}/${subjectSections.length}`,
    pageW,
  ));
  const maximumTableTop = Math.max(43, ...preparedHeaders.map((header) => header.layout.tableTop));
  const pageChunks = paginateSubjectLevelRows(options.rows, pageH, rowHeight, maximumTableTop + 1);

  function letterhead(sectionNumber: number, sectionCount: number) {
    const header = sectionCount === subjectSections.length
      ? preparedHeaders[sectionNumber - 1]
      : prepareMeritPdfLetterhead(doc, options.profile, options.title, `${options.periodLabel} · Subject group ${sectionNumber}/${sectionCount}`, pageW);
    return drawMeritPdfLetterhead(doc, header, options.logo, pageW);
  }
  const levelColors = reportLevelColorMap(options.profile, options.levelCodes ?? []);

  let firstPage = true;
  subjectSections.forEach((section, sectionIndex) => {
    const identityWidths = orientation === "portrait" ? [6, 5, 14, 29, 10, 10, 10, 10, 10] : [10, 9, 21, 45, 16, 14, 14, 13, 13];
    const subjectWidth = subjectLevelSubjectColumnWidth(tableW, identityWidths, section.length);
    const widths = [...identityWidths.slice(0, 5), ...section.map(() => subjectWidth), ...identityWidths.slice(5)];
    const subjectHeaderLimit = orientation === "portrait" ? Math.max(3, Math.floor(subjectWidth * 0.72)) : 12;
    const subjectFontSize = orientation === "portrait" ? Math.max(4.8, Math.min(6.8, subjectWidth * 0.82)) : 6.8;
    const identityHeads = orientation === "portrait" ? ["POS", "NO.", "ADM", "LEARNER", "STR"] : ["POS", "NO.", "ADM NO.", "LEARNER", "STREAM"];
    const endingHeads = orientation === "portrait" ? ["TOTAL PTS", "TOTAL MARKS", "MEAN", "OVR"] : ["TOTAL POINTS", "TOTAL MARKS", "MEAN", "OVERALL"];
    const heads = [...identityHeads, ...section.map((subject) => (subject.shortName || subject.name).slice(0, subjectHeaderLimit)), ...endingHeads];
    const xPositions = widths.reduce<number[]>((positions, width, index) => [...positions, index === 0 ? left : positions[index - 1] + widths[index - 1]], []);
    pageChunks.forEach((pageRows, pageIndex) => {
      if (!firstPage) doc.addPage();
      firstPage = false;
      const tableTop = letterhead(sectionIndex + 1, subjectSections.length);
      doc.setFillColor(14, 42, 74);
      doc.rect(left, tableTop - 4.2, tableW, 6.2, "F");
      section.forEach((_, subjectIndex) => {
        doc.setFillColor(...meritColors.marks.text);
        doc.rect(xPositions[5 + subjectIndex], tableTop - 4.2, widths[5 + subjectIndex], 6.2, "F");
      });
      const endingStart = 5 + section.length;
      (["points", "marks", "marks", "levels"] as const).forEach((kind, index) => {
        doc.setFillColor(...meritColors[kind].text);
        doc.rect(xPositions[endingStart + index], tableTop - 4.2, widths[endingStart + index], 6.2, "F");
      });
      doc.setFont("helvetica", "bold");
      const headerFontSize = orientation === "portrait" ? Math.min(6.4, subjectFontSize) : 6.6;
      doc.setFontSize(headerFontSize);
      doc.setTextColor(255, 255, 255);
      heads.forEach((head, index) => {
        const centered = index >= 5;
        drawMeritFittedText(doc, head, xPositions[index], tableTop, widths[index], headerFontSize, centered ? "center" : "left");
      });
      pageRows.forEach((row, rowIndex) => {
        const y = tableTop + 5.8 + rowIndex * rowHeight;
        if (rowIndex % 2 === 1) {
          doc.setFillColor(246, 244, 238);
          doc.rect(left, y - 3.9, tableW, rowHeight, "F");
        }
        const cells = [row.position, String(row.roll), row.admission || "—", row.name, row.stream, ...section.map((subject) => row.subjectScores[options.subjects.findIndex((item) => item.id === subject.id)] || "—"), row.totalPoints, row.totalMarks, row.mean, row.level || "—"];
        doc.setFont("helvetica", "normal");
        doc.setFontSize(orientation === "portrait" ? subjectFontSize : 6.1);
        // The column header is white; explicitly restore dark body text so
        // learner names and identity fields are visible on every page.
        doc.setTextColor(20, 20, 20);
        cells.forEach((cell, index) => {
          if (index >= 5 && index < 5 + section.length) {
            const kind = meritColors.marks;
            doc.setFillColor(...kind.fill);
            doc.rect(xPositions[index], y - 3.9, widths[index], rowHeight, "F");
            drawMeritSemanticText(doc, String(cell).replace(/\s*·\s*/g, " · "), xPositions[index], y, widths[index] - 1, "marks", orientation === "portrait" ? subjectFontSize : 6.1, true, levelColors);
          } else {
            const value = String(cell || (index === 3 ? "—" : ""));
            const endingIndex = index - endingStart;
            const kind = endingIndex === 0 ? "points" : endingIndex === 3 ? "levels" : endingIndex === 1 || endingIndex === 2 ? "marks" : null;
            if (kind) {
              doc.setFillColor(...meritColors[kind].fill);
              doc.rect(xPositions[index], y - 3.9, widths[index], rowHeight, "F");
              drawMeritSemanticText(doc, value, xPositions[index], y, widths[index] - 1, kind, orientation === "portrait" ? subjectFontSize : 6.1, kind === "levels", levelColors);
              return;
            }
            if (index === 3) doc.setFont("helvetica", "bold");
            drawMeritFittedText(doc, value, xPositions[index], y, widths[index], orientation === "portrait" ? subjectFontSize : 6.8, index === 0 || index === 1 ? "center" : "left");
            if (index === 3) doc.setFont("helvetica", "normal");
          }
        });
      });
      if (!pageRows.length) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(90, 90, 90);
        doc.text("No learners are available for the selected class and period.", left + 2, tableTop + 12);
      }
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(100, 100, 100);
      const rowsBeforePage = pageChunks.slice(0, pageIndex).reduce((count, chunk) => count + chunk.length, 0);
      const rowRange = pageRows.length ? `Rows ${rowsBeforePage + 1}–${rowsBeforePage + pageRows.length} of ${options.rows.length}` : "No learner rows";
      doc.text(`${rowRange} · Subject level values follow the configured assessment-band scale.`, left, pageH - 8);
    });
  });

  if (options.analytics) drawMeritAnalyticsPages(doc, options.analytics, letterhead, pageW, pageH, left, levelColors);
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 100, 100);
    doc.text(`Page ${page} of ${pageCount}`, pageW - left, pageH - 4, { align: "right" });
  }
  doc.save(options.fileName); notifyDownloadReady();
}

function drawMeritAnalyticsPages(doc: import("jspdf").jsPDF, analytics: MeritPdfAnalytics, letterhead: (sectionNumber: number, sectionCount: number) => number, pageW: number, pageH: number, left: number, levelColors: Record<string, string> = {}) {
  const bottom = pageH - 10;
  let y = 0;
  let analyticsHeaderTop = 43;
  const addPage = () => {
    doc.addPage();
    analyticsHeaderTop = letterhead(1, 1);
    y = analyticsHeaderTop;
  };
  const heading = (text: string) => {
    if (y + 8 > bottom) addPage();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(14, 42, 74);
    doc.text(text, left, y);
    doc.setTextColor(20, 20, 20);
    y += 5;
  };
  const wrap = (text: string, width: number, fontSize: number, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(fontSize);
    return doc.splitTextToSize(String(text || "—"), Math.max(2, width)) as string[];
  };
  const bars = (title: string, data: Array<{ label: string; value: number; text: string }>, max: number, color: [number, number, number]) => {
    heading(title);
    const labelW = Math.min(48, Math.max(34, pageW * 0.2));
    const barMax = Math.max(20, pageW - left - 10 - labelW - 24);
    if (!data.length) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.text("No results available.", left, y + 1);
      y += 8;
      return;
    }
    for (let index = 0; index < data.length; index += 1) {
      const item = data[index];
      const labelLines = wrap(item.label, labelW - 2, 6.8);
      const rowHeight = Math.max(6, labelLines.length * 3.4 + 1);
      if (y + rowHeight > bottom) {
        addPage();
        heading(`${title} (continued)`);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.8);
      }
      if (index % 2) {
        doc.setFillColor(249, 247, 241);
        doc.rect(left, y - 3.6, pageW - left - 5, rowHeight, "F");
      }
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.8);
      doc.setTextColor(35, 35, 35);
      doc.text(labelLines, left, y);
      doc.setDrawColor(225, 220, 208);
      doc.rect(left + labelW, y - 3.2, barMax, 3.8);
      doc.setFillColor(...color);
      doc.rect(left + labelW, y - 3.2, Math.max(0.3, (Math.min(item.value, Math.max(max, 1)) / Math.max(max, 1)) * barMax), 3.8, "F");
      doc.setFontSize(6.8);
      doc.text(item.text, left + labelW + barMax + 2, y, { maxWidth: pageW - left - (left + labelW + barMax + 2) - 4 });
      y += rowHeight + 1;
    }
    y += 2;
  };

  addPage();
  heading("Class summary");
  const cardWidth = (pageW - left - 5) / 4;
  const summarySegmentLines = 42;
  for (let start = 0; start < analytics.summary.length; start += 4) {
    const items = analytics.summary.slice(start, start + 4).map((item) => ({
      item,
      labelLines: wrap(item.label.toUpperCase(), cardWidth - 4, 6.2, true),
      valueLines: wrap(item.value, cardWidth - 4, 7.1, true),
    }));
    const longest = Math.max(1, ...items.map((card) => card.valueLines.length));
    for (let offset = 0; offset < longest; offset += summarySegmentLines) {
      const cards = items.map((card) => {
        const valueLines = card.valueLines.slice(offset, offset + summarySegmentLines);
        const labelLines = offset === 0 ? card.labelLines : valueLines.length ? ["(continued)"] : [];
        const height = Math.max(10, 3 + labelLines.length * 2.6 + valueLines.length * 2.8);
        return { ...card, labelLines, valueLines, height };
      });
      const rowHeight = Math.max(...cards.map((card) => card.height));
      if (y + rowHeight > bottom) {
        addPage();
        heading("Class summary (continued)");
      }
      cards.forEach((card, index) => {
        const x = left + index * cardWidth;
        doc.setFillColor(255, 253, 248);
        doc.setDrawColor(200, 195, 180);
        doc.roundedRect(x, y - 3.5, cardWidth - 3, rowHeight, 1.2, 1.2, "FD");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.2);
        doc.setTextColor(110, 110, 110);
        if (card.labelLines.length) doc.text(card.labelLines, x + 2, y);
        doc.setFontSize(7.1);
        doc.setTextColor(20, 20, 20);
        if (card.valueLines.length) doc.text(card.valueLines, x + 2, y + card.labelLines.length * 2.6 + 1.5);
      });
      y += rowHeight + 2;
    }
  }

  bars("Subject means", analytics.subjectMeans.map((item) => ({ label: item.name, value: item.mean, text: item.mean ? item.mean.toFixed(1) : "—" })), analytics.subjectMeanMax ?? 100, [29, 78, 137]);
  bars("Stream means", analytics.streamMeans.map((item) => ({ label: item.name, value: item.mean, text: item.mean ? item.mean.toFixed(1) : "—" })), analytics.streamMeanMax ?? 100, [31, 122, 77]);
  const total = Math.max(1, analytics.scoreBands.reduce((sum, item) => sum + item.count, 0));
  bars("Score distribution (learners per mean-score band)", analytics.scoreBands.map((item) => ({ label: item.label, value: item.count, text: `${item.count} (${Math.round(item.count / total * 100)}%)` })), total, [180, 100, 20]);

  if (shouldStartMeritPdfSectionOnNewPage(y, pageH, 60)) addPage();
  else y += 5;
  const subjectColumnX = pageW - 88;
  const labelWidth = pageW < 250 ? 32 : 46;
  const valueWidth = pageW < 250 ? 27 : 30;
  const valueX = left + labelWidth + 2;
  const detailX = valueX + valueWidth + 2;
  const detailWidth = Math.max(10, subjectColumnX - detailX - 5);
  const continuationInsightHeight = Math.max(1, bottom - analyticsHeaderTop - 5 - 3);
  const preparedInsights = analytics.insights.map((item) => {
    const labelLines = wrap(item.label, labelWidth, 6.3, true);
    const valueLines = wrap(item.value, valueWidth, 6.3, true);
    const detailLines = wrap(item.detail, detailWidth, 6.3);
    const longest = Math.max(labelLines.length, valueLines.length, detailLines.length, 1);
    const maxLinesPerSegment = Math.max(1, Math.floor((continuationInsightHeight - 1.6) / 3.2));
    return Array.from({ length: Math.ceil(longest / maxLinesPerSegment) }, (_, segmentIndex) => {
      const offset = segmentIndex * maxLinesPerSegment;
      const next = offset + maxLinesPerSegment;
      const labelChunk = labelLines.slice(offset, next);
      const valueChunk = valueLines.slice(offset, next);
      const detailChunk = detailLines.slice(offset, next);
      const visibleLabel = labelChunk.length ? labelChunk : offset > 0 ? ["(continued)"] : [];
      const lineCount = Math.max(visibleLabel.length, valueChunk.length, detailChunk.length, 1);
      return { item, labelLines: visibleLabel, valueLines: valueChunk, detailLines: detailChunk, height: Math.max(5.6, lineCount * 3.2 + 1.6) };
    });
  });
  const insightItems = preparedInsights.flat();
  if (insightItems.length && y + 5 + insightItems[0].height + 3 > bottom) addPage();
  const firstInsightHeight = Math.max(1, bottom - y - 5 - 3);
  const insightPages = paginateMeritAnalyticsItems(
    insightItems,
    firstInsightHeight,
    (item) => item.height,
    continuationInsightHeight,
  );
  const pages = insightPages.length ? insightPages : [[]];
  pages.forEach((pageItems, pageIndex) => {
    if (pageIndex > 0) addPage();
    heading(pageIndex ? "Advanced learner analytics (continued)" : "Advanced learner analytics");
    const hasSideTables = pageIndex === 0;
    const subjectColumnBottom = hasSideTables
      ? drawSubjectPositionColumn(doc, analytics.subjectPositions ?? [], analytics.levelDistribution ?? [], subjectColumnX, y - 5, pageH, levelColors)
      : y;
    if (!pageItems.length) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.text("No advanced insights are available for this roster.", left, y + 2);
      y = Math.max(y + 8, subjectColumnBottom + 3);
      return;
    }
    for (const entry of pageItems) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.3);
      doc.setTextColor(25, 35, 48);
      doc.text(entry.labelLines, left, y);
      doc.text(entry.valueLines, valueX, y);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(40, 40, 40);
      doc.text(entry.detailLines, detailX, y);
      doc.setDrawColor(230, 226, 214);
      doc.line(left, y + entry.height - 2.5, hasSideTables ? subjectColumnX - 4 : pageW - 5, y + entry.height - 2.5);
      y += entry.height;
    }
    y = hasSideTables ? Math.max(y + 3, subjectColumnBottom + 3) : y + 3;
  });

  const drawWideSection = (title: string, content: string, fallback: string) => {
    const lines = wrap(content || fallback, pageW - left - 10, 8);
    const lineHeight = 4.1;
    if (y + 5 + lineHeight > bottom) addPage();
    heading(title);
    const firstPageCapacity = Math.max(1, Math.floor((bottom - y - 2) / lineHeight));
    const continuationPageCapacity = Math.max(1, Math.floor((bottom - analyticsHeaderTop - 5 - 2) / lineHeight));
    const pages = paginateMeritTextLines(lines, firstPageCapacity, continuationPageCapacity);
    pages.forEach((pageLines, pageIndex) => {
      if (pageIndex > 0) {
        addPage();
        heading(`${title} (continued)`);
      }
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(30, 30, 30);
      doc.text(pageLines, left, y);
      y += pageLines.length * lineHeight + 2;
    });
  };
  drawWideSection("Term trend", analytics.trend, "No term results available.");
}
