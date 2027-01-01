/**
 * Single source of truth for the downloaded report-card geometry.
 *
 * `drawReport` in pdf.ts renders exactly these dimensions (mm, A4
 * landscape, one page per learner), and the Android offline renderer
 * mirrors them in `reports/ReportCardSpec.java`
 * (ian-tech1/mukuyu-school-android-app). Change a value here and in
 * that mirror together, or the offline card stops matching the
 * online card. Colours live in report-card-presentation.ts.
 */
export const REPORT_CARD_SPEC = {
  pageWidthMm: 297,
  pageHeightMm: 210,
  /** Outer border rect. */
  border: { x: 4, y: 4, width: 289, height: 202, lineWidth: 0.5 },
  /** Letterhead rect inside the border. */
  header: { x: 5, y: 5, width: 287, height: 36 },
  /** Logo boxes (image fitted, aspect preserved, centred in the box). */
  logoLeft: { x: 8, y: 7.5, width: 38, height: 28.5 },
  logoRight: { x: 251, y: 7.5, width: 38, height: 28.5 },
  centerX: 148.5,
  titleBox: { x: 88, y: 43, width: 121, height: 7 },
  titleBaselineY: 47.6,
  periodBaselineY: 52.2,
  nameBaselineY: 56,
  identityBaselineY: 62,
  qr: { x: 8, y: 61, size: 22 },
  /** Caption centred under the QR code on the downloaded report. */
  qrCaption: "SCAN & OPEN REPORT",
  chart: { x: 188, y: 63, width: 96, height: 23 },
  pathway: { x: 88, y: 62.4, width: 96, height: 18.5, estimateHeight: 25 },
  table: { x: 8, y: 88, width: 281, headerHeight: 6, rowHeight: 6.3 },
  stamp: { x: 164, width: 60, height: 31, topOffset: 3 },
  summaryBox: { x: 226, width: 62, height: 27, topOffset: 4 },
  parentSignY: 200,
  colors: {
    paper: [255, 252, 247],
    ink: [20, 20, 20],
    navy: [14, 42, 74],
    info: [29, 78, 137],
    brass: [154, 116, 48],
    rowAlt: [244, 247, 252],
    footRule: [180, 180, 180],
  },
} as const;

/** Minimum width that keeps the full teacher-initials header visible in downloaded report cards. */
export const REPORT_CARD_TEACHER_INITIALS_COLUMN_WIDTH_MM = 26;

export type ReportCardColumns = {
  widths: number[];
  headers: string[];
  catWidth: number;
  remarksWidth: number;
};

/**
 * Subject-table column widths/headers for a card. Fixed columns keep
 * their widths; exam columns share what is left (capped), and the
 * remarks column absorbs the remainder.
 */
export function reportCardColumns(
  examNames: string[],
  showRank: boolean,
  showInitials: boolean,
): ReportCardColumns {
  const tableWidth = REPORT_CARD_SPEC.table.width;
  const fixedWidths = {
    subject: showRank ? 52 : 58,
    avg: 14,
    points: 14,
    level: 15,
    pos: showRank ? 12 : 0,
    initials: showInitials ? REPORT_CARD_TEACHER_INITIALS_COLUMN_WIDTH_MM : 0,
  };
  const fixedColumnWidth =
    fixedWidths.subject + fixedWidths.avg + fixedWidths.points +
    fixedWidths.level + fixedWidths.pos + fixedWidths.initials;
  const catWidth = Math.min(
    30,
    Math.max(4, (tableWidth - fixedColumnWidth - 14) / Math.max(1, examNames.length)),
  );
  const remarksWidth = Math.max(
    14,
    tableWidth - fixedColumnWidth - catWidth * examNames.length,
  );
  return {
    widths: [
      fixedWidths.subject,
      ...examNames.map(() => catWidth),
      fixedWidths.avg,
      fixedWidths.points,
      fixedWidths.level,
      ...(showRank ? [fixedWidths.pos] : []),
      remarksWidth,
      ...(showInitials ? [fixedWidths.initials] : []),
    ],
    headers: [
      "SUBJECT",
      ...examNames,
      "AVG",
      "POINTS",
      "LEVEL",
      ...(showRank ? ["POS"] : []),
      "REMARKS",
      ...(showInitials ? ["TEACHER INITIALS"] : []),
    ],
    catWidth,
    remarksWidth,
  };
}


/** Minimum visible gap between a report-card label and its value. */
export const REPORT_CARD_LABEL_VALUE_GAP_MM = 2;

/**
 * Value column for a summary-box row. Long labels such as "TOTAL POINTS"
 * are wider than the default column offset, so the value moves right
 * instead of touching the label ("TOTAL POINTS49").
 */
export function reportCardSummaryValueLayout(labelWidthMm: number) {
  const labelX = REPORT_CARD_SPEC.summaryBox.x + 3;
  const defaultValueX = labelX + 19;
  const rightX =
    REPORT_CARD_SPEC.summaryBox.x + REPORT_CARD_SPEC.summaryBox.width - 2;
  const x = Math.max(
    defaultValueX,
    labelX + labelWidthMm + REPORT_CARD_LABEL_VALUE_GAP_MM,
  );
  return { x, width: Math.max(8, rightX - x) };
}
