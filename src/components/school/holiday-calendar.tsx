import { useEffect, useMemo, useRef, useState } from "react";
import { prefetchPdfLibraries, saveBlobDownload, saveTextDownload } from "@/lib/school/download-file";
import {
  CALENDAR_MONTH_NAMES, buildHolidayCalendarCsv, buildHolidayCalendarIcs,
  buildHolidayCalendarPrintHtml, calendarMonthLabel, holidayCountsByMonth,
  nairobiDateISO, occasionsForYear, occasionsInMonth, shiftCalendarMonth,
  shiftCalendarYear, todayTomorrowHoliday, upcomingOccasions, calendarPageLayout, type CalendarMonthsPerPage,
} from "@/lib/school/holiday-wishes";
import { resolveSchoolName } from "@/lib/school/email-footer";
import {
  TERM_LEVEL_LABEL, formatTermDate, termEventsForYear, termEventsInMonth,
  termEventsOn, termPeriodsForYear, termStatusOn, termYear, type TermDateOverrides,
} from "@/lib/school/term-dates";
import { getTermDateOverrides } from "@/lib/school/api";

// Colourful holidays & events calendar for everyone (super admin, admin,
// teacher, parent, student): month + year shifting, month/year pickers,
// clickable year strip, selected-day detail, and calendar downloads
// (.ics for phone/Google/Outlook, CSV for Excel, printable page / PDF).
const MONTH_GRADIENTS = [
  "linear-gradient(135deg,#0b2a5b,#c9a227)", "linear-gradient(135deg,#9d174d,#f59e0b)",
  "linear-gradient(135deg,#7c3aed,#ec4899)", "linear-gradient(135deg,#14532d,#22c55e)",
  "linear-gradient(135deg,#14532d,#c9a227)", "linear-gradient(135deg,#7f1d1d,#14532d)",
  "linear-gradient(135deg,#0ea5e9,#14532d)", "linear-gradient(135deg,#f59e0b,#b91c1c)",
  "linear-gradient(135deg,#14532d,#0ea5e9)", "linear-gradient(135deg,#7f1d1d,#0b2a5b)",
  "linear-gradient(135deg,#312e81,#7c3aed)", "linear-gradient(135deg,#14532d,#b91c1c)",
];
function downloadFile(name: string, content: string, type: string) {
  saveTextDownload(name, content, type);
}
export function HolidayCalendar({ schoolName, motto, termDateOverrides }: { schoolName?: string | null; motto?: string | null; termDateOverrides?: TermDateOverrides }) {
  const [fetchedOverrides, setFetchedOverrides] = useState<TermDateOverrides>([]);
  useEffect(() => { if (termDateOverrides) return; let live = true;
    getTermDateOverrides().then((rows) => { if (live) setFetchedOverrides(rows); }).catch(() => undefined);
    return () => { live = false; }; }, [termDateOverrides]);
  const overrides = termDateOverrides ?? fetchedOverrides;
  const now = new Date(), today = nairobiDateISO(now);
  const [ym, setYm] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [exportTab, setExportTab] = useState<"download" | "print">("download");
  const [downloadYear, setDownloadYear] = useState(Number(today.slice(0, 4)));
  const [monthsPerPage, setMonthsPerPage] = useState<CalendarMonthsPerPage>(4);
  const [pdfBusy, setPdfBusy] = useState(false);
  // Generated files are cached: a repeat download of the same year/layout
  // is instant instead of regenerating (or refetching) everything.
  const fileCache = useRef(new Map<string, string>());
  const pdfCache = useRef(new Map<string, Blob>());
  const cachedText = (key: string, build: () => string) => {
    const hit = fileCache.current.get(key);
    if (hit) return hit;
    const built = build();
    fileCache.current.set(key, built);
    return built;
  };
  const [y, m] = ym.split("-").map(Number);
  const name = resolveSchoolName(schoolName);
  const occ = useMemo(() => occasionsForYear(y), [y]);
  const byDay = new Map(occ.filter((o) => o.month === m).map((o) => [o.day, o]));
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const tt = todayTomorrowHoliday(now), up = upcomingOccasions(now, 90).slice(0, 8);
  const monthHolidays = occasionsInMonth(y, m);
  const counts = holidayCountsByMonth(y);
  const selectedOccasion = occ.find((o) => `${y}-${String(o.month).padStart(2, "0")}-${String(o.day).padStart(2, "0")}` === selected) ?? null;
  const termInfo = termYear(y, overrides);
  const monthTermEvents = termEventsInMonth(y, m, overrides);
  const termByDay = new Map<number, string[]>();
  for (const e of monthTermEvents) termByDay.set(Number(e.dateISO.slice(8)), [...(termByDay.get(Number(e.dateISO.slice(8))) ?? []), e.label]);
  const selectedTermEvents = termEventsOn(selected, overrides);
  const juniorNow = termStatusOn(today, "junior", overrides), seniorNow = termStatusOn(today, "senior", overrides);
  const go = (next: string) => { setYm(next); setSelected(`${next}-01`); };
  const navBtn = "rounded-full bg-white/90 px-3 py-1.5 text-sm font-bold text-navy shadow transition hover:bg-white focus:outline-none focus:ring-2 focus:ring-amber-300";
  const dlBtn = "rounded-full px-3 py-1.5 text-sm font-bold text-white shadow transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-amber-300";
  const printCalendar = () => {
    const html = buildHolidayCalendarPrintHtml(downloadYear, name, motto, [], monthsPerPage, undefined, overrides);
    const win = window.open("", "_blank");
    if (win) { win.document.write(html); win.document.close(); }
    else downloadFile(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-holidays-${downloadYear}.html`, html, "text/html");
  };
  const downloadPdf = async () => {
    const dy = downloadYear, layout = calendarPageLayout(monthsPerPage);
    const filename = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-calendar-${dy}-${monthsPerPage}-per-page.pdf`;
    const cacheKey = `${dy}|${monthsPerPage}|${name}|${motto ?? ""}`;
    const cached = pdfCache.current.get(cacheKey);
    if (cached) { saveBlobDownload(cached, filename); return; }
    if (pdfBusy) return;
    setPdfBusy(true);
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: layout.orientation, compress: true });
    doc.setProperties({ title: `${name} Calendar ${dy}`, subject: `Holidays, events and Kenya school term dates ${dy}`, author: name, keywords: "calendar,holidays,term dates,Kenya" });
    const dOcc = occasionsForYear(dy);
    const byIso = new Map(dOcc.map((o) => [`${dy}-${String(o.month).padStart(2, "0")}-${String(o.day).padStart(2, "0")}`, o]));
    const termByIso = new Map<string, string[]>();
    const termByMonth = new Map<number, typeof termEvents>();
    const termEvents = termEventsForYear(dy, overrides);
    for (const e of termEvents) {
      termByIso.set(e.dateISO, [...(termByIso.get(e.dateISO) ?? []), e.label.replace(/^\S+ /, "")]);
      const mm = Number(e.dateISO.slice(5, 7));
      termByMonth.set(mm, [...(termByMonth.get(mm) ?? []), e]);
    }
    const W = layout.orientation === "landscape" ? 297 : 210, H = layout.orientation === "landscape" ? 210 : 297;
    const margin = 8, headerH = 18, footerY = H - 6, gap = 4;
    const cellW = (W - margin * 2 - gap * (layout.columns - 1)) / layout.columns;
    const cellH = (footerY - 4 - (margin + headerH + 3) - gap * (layout.rows - 1)) / layout.rows;
    const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] as const;
    for (let page = 0; page < layout.pages; page++) {
      if (page) doc.addPage("a4", layout.orientation);
      // High-quality vector header: navy/green/red bands + gold rule (no raster, crisp at any zoom/print).
      doc.setFillColor(11, 42, 91); doc.rect(0, 0, W, headerH, "F");
      doc.setFillColor(20, 83, 45); doc.rect(W * 0.55, 0, W * 0.25, headerH, "F");
      doc.setFillColor(185, 28, 28); doc.rect(W * 0.8, 0, W * 0.2, headerH, "F");
      doc.setFillColor(201, 162, 39); doc.rect(0, headerH, W, 1.2, "F");
      doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(13);
      doc.text(name, W / 2, 8, { align: "center" });
      doc.setFontSize(10); doc.text(`Holidays, Events & School Term Dates ${dy}  ·  ${motto?.trim() || "HARD WORK PAYS"}`, W / 2, 14.5, { align: "center" });
      for (let slot = 0; slot < monthsPerPage; slot++) {
        const i = page * monthsPerPage + slot, col = slot % layout.columns, row = Math.floor(slot / layout.columns);
        const x0 = margin + col * (cellW + gap), y0 = margin + headerH + 3 + row * (cellH + gap);
        const [gr, gg, gb] = hex(["#0b2a5b","#9d174d","#7c3aed","#14532d","#14532d","#7f1d1d","#0ea5e9","#b45309","#14532d","#7f1d1d","#312e81","#14532d"][i]);
        doc.setFillColor(gr, gg, gb); doc.roundedRect(x0, y0, cellW, 9, 2, 2, "F");
        doc.setTextColor(255, 255, 255); doc.setFontSize(monthsPerPage === 4 ? 12 : 14);
        doc.text(`${CALENDAR_MONTH_NAMES[i]} ${dy}`, x0 + cellW / 2, y0 + 6.2, { align: "center" });
        const firstDay = new Date(Date.UTC(dy, i, 1)).getUTCDay(), days = new Date(Date.UTC(dy, i + 1, 0)).getUTCDate();
        const cw = cellW / 7, gridY = y0 + 10, listH = monthsPerPage === 4 ? 20 : 26, ch = (cellH - 10 - listH) / 6.6;
        ["Su","Mo","Tu","We","Th","Fr","Sa"].forEach((d, k) => { doc.setFillColor(k === 0 || k === 6 ? 185 : 11, k === 0 || k === 6 ? 28 : 42, k === 0 || k === 6 ? 28 : 91); doc.rect(x0 + k * cw, gridY, cw - 0.4, 5, "F"); doc.setTextColor(255,255,255); doc.setFontSize(7.5); doc.text(d, x0 + k * cw + cw / 2, gridY + 3.6, { align: "center" }); });
        for (let d = 1; d <= days; d++) {
          const pos = firstDay + d - 1, c = pos % 7, r = Math.floor(pos / 7), x = x0 + c * cw, yy = gridY + 5.6 + r * ch;
          const iso = `${dy}-${String(i + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`, o = byIso.get(iso), te = termByIso.get(iso);
          if (o) { const [hr, hg, hb] = hex(o.colors[0]); doc.setFillColor(hr, hg, hb); doc.setTextColor(255,255,255); }
          else if (c === 0 || c === 6) { doc.setFillColor(254, 242, 242); doc.setTextColor(185, 28, 28); }
          else { doc.setFillColor(250, 248, 242); doc.setTextColor(23, 37, 84); }
          doc.roundedRect(x, yy, cw - 0.4, ch - 0.4, 1, 1, "F");
          if (te?.length) { doc.setDrawColor(201, 162, 39); doc.setLineWidth(0.7); doc.roundedRect(x + 0.35, yy + 0.35, cw - 1.1, ch - 1.1, 1, 1, "S"); }
          doc.setFontSize(monthsPerPage === 4 ? 9 : 11); doc.text(String(d), x + cw / 2, yy + ch / 2 + 1.4, { align: "center" });
        }
        // Every holiday + term date of the month, by specific date, sorted
        // by day — never truncated: font shrinks until all lines fit.
        const mon = CALENDAR_MONTH_NAMES[i].slice(0, 3);
        const dated: Array<{ day: number; text: string }> = [
          ...dOcc.filter((o) => o.month === i + 1).map((o) => ({ day: o.day, text: `${o.day} ${mon}: ${o.name}` })),
          ...(termByMonth.get(i + 1) ?? []).map((e) => ({ day: Number(e.dateISO.slice(8)), text: `${Number(e.dateISO.slice(8))} ${mon}: ${e.label.replace(/^\S+ /, "")} (${e.period.start} to ${e.period.end})` })),
        ].sort((a, b) => a.day - b.day);
        doc.setTextColor(23, 37, 84); doc.setFont("helvetica", "normal");
        let fs = monthsPerPage === 4 ? 6.8 : 8;
        let wrapped = doc.splitTextToSize(dated.map((d) => d.text).join("  ·  ") || "No holiday this month", cellW - 2) as string[];
        while (wrapped.length * (fs * 0.42) > listH && fs > 4.6) {
          fs -= 0.4; doc.setFontSize(fs);
          wrapped = doc.splitTextToSize(dated.map((d) => d.text).join("  ·  ") || "No holiday this month", cellW - 2) as string[];
        }
        doc.setFontSize(fs);
        doc.text(wrapped, x0 + 1, y0 + cellH - listH + 4);
        doc.setFont("helvetica", "bold");
      }
      doc.setTextColor(23, 37, 84); doc.setFontSize(8);
      doc.text(`${name} · https://mukuyujs.schoolportal.eu.cc · Page ${page + 1} of ${layout.pages}`, W / 2, footerY, { align: "center" });
    }
    // Final pages: EVERY holiday by its specific date, then the Kenya
    // term-dates tables (junior + senior) when published for the year.
    {
      doc.addPage("a4", "portrait"); doc.setFillColor(185, 28, 28); doc.rect(0, 0, 210, 22, "F");
      doc.setTextColor(255,255,255); doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text(name, 105, 9, { align: "center" });
      doc.setFontSize(12); doc.text(`Holidays & Special Days ${dy} — specific dates`, 105, 17, { align: "center" });
      let hy = 32; doc.setTextColor(23, 37, 84); doc.setFontSize(9.5);
      for (const o of [...dOcc].sort((a, b) => a.month - b.month || a.day - b.day)) {
        if (hy > 278) { doc.addPage("a4", "portrait"); hy = 18; }
        const iso = `${dy}-${String(o.month).padStart(2, "0")}-${String(o.day).padStart(2, "0")}`;
        const weekday = new Date(Date.UTC(dy, o.month - 1, o.day)).toLocaleDateString("en-KE", { weekday: "long", timeZone: "UTC" });
        doc.setFont("helvetica", "bold"); doc.text(`${o.day} ${CALENDAR_MONTH_NAMES[o.month - 1]} ${dy} (${weekday})`, 12, hy);
        doc.setFont("helvetica", "normal"); doc.text(`— ${o.name}`, 82, hy);
        hy += 6.2;
        void iso;
      }
      doc.setFontSize(8); doc.text(`${name} · https://mukuyujs.schoolportal.eu.cc`, 105, 288, { align: "center" });
    }
    const ty = termYear(dy, overrides);
    if (ty) {
      doc.addPage("a4", "portrait"); doc.setFillColor(11, 42, 91); doc.rect(0, 0, 210, 22, "F");
      doc.setTextColor(255,255,255); doc.setFontSize(14); doc.text(name, 105, 9, { align: "center" });
      doc.setFontSize(12); doc.text(`Kenya School Term Dates ${dy}`, 105, 17, { align: "center" });
      let yy = 30; doc.setTextColor(23, 37, 84); doc.setFont("helvetica", "normal"); doc.setFontSize(8);
      doc.text(doc.splitTextToSize(ty.source, 190), 10, yy); yy += 12;
      for (const level of ["junior", "senior"] as const) {
        const periods = termPeriodsForYear(dy, level, overrides); if (!periods.length) continue;
        doc.setFillColor(11, 42, 91); doc.rect(10, yy - 5, 190, 8, "F"); doc.setTextColor(255,255,255); doc.setFont("helvetica", "bold"); doc.setFontSize(10);
        doc.text(TERM_LEVEL_LABEL[level], 12, yy + 0.5); yy += 8; doc.setTextColor(23,37,84); doc.setFontSize(9);
        for (const p of periods) { doc.setFont("helvetica", p.kind === "term" ? "bold" : "normal"); doc.text(`${p.label}: ${formatTermDate(p.start)} to ${formatTermDate(p.end)} (${p.duration})`, 12, yy); yy += 6; }
        yy += 5;
      }
      doc.setFontSize(8); doc.text(`${name} · https://mukuyujs.schoolportal.eu.cc`, 105, 288, { align: "center" });
    }
    const blob = doc.output("blob") as Blob;
    pdfCache.current.set(cacheKey, blob);
    saveBlobDownload(blob, filename);
    setPdfBusy(false);
  };
  return (
    <section className="overflow-hidden rounded-2xl border-2 border-amber-300 bg-card shadow-card" aria-label="Holiday and events calendar">
      <div className="p-4 text-white" style={{ background: MONTH_GRADIENTS[m - 1] }}>
        <p className="text-center text-xs font-bold uppercase tracking-[0.25em] text-amber-200">{name}</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-2xl font-bold drop-shadow">📅 Holidays &amp; events calendar</h2>
          <span className="rounded-full bg-red-600 px-3 py-1 text-sm font-bold text-white shadow">
            {tt.today ? `🔴 Today: ${tt.today.occasion.emoji} ${tt.today.occasion.name}`
              : tt.tomorrow ? `Tomorrow: ${tt.tomorrow.occasion.emoji} ${tt.tomorrow.occasion.name}`
              : tt.next ? `Next: ${tt.next.occasion.emoji} ${tt.next.occasion.name} — ${tt.next.label} (${tt.next.dateISO})` : ""}
          </span>
        </div>
        <p className="mt-1 text-sm text-white/90">Wishes are sent automatically twice on each holiday at the super-admin send times (East African Time, Kenya) from SYSTEM AUTOMATIC NOTIFICATIONS. Muslim holidays (Ramadan, Eid al-Fitr, Eid al-Adha, Mawlid, Islamic New Year) are included; moon-sighting may shift a day. 🏫 Kenya Ministry of Education term dates (junior &amp; senior) are marked on the calendar for every year published.</p>
        {/* Month + year shifting, filling the space with big clear buttons */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2" aria-label="Calendar navigation">
          <button type="button" className={navBtn} onClick={() => go(shiftCalendarYear(ym, -1))} aria-label="Previous year">« {y - 1}</button>
          <button type="button" className={navBtn} onClick={() => go(shiftCalendarMonth(ym, -1))} aria-label="Previous month">‹ Prev month</button>
          <label className="sr-only" htmlFor="holiday-cal-month">Month</label>
          <select id="holiday-cal-month" className="rounded-full bg-white px-3 py-1.5 text-sm font-bold text-navy shadow" value={m}
            onChange={(e) => go(`${y}-${String(Number(e.target.value)).padStart(2, "0")}`)}>
            {CALENDAR_MONTH_NAMES.map((monthName, i) => <option key={monthName} value={i + 1}>{monthName}</option>)}
          </select>
          <label className="sr-only" htmlFor="holiday-cal-year">Year</label>
          <select id="holiday-cal-year" className="rounded-full bg-white px-3 py-1.5 text-sm font-bold text-navy shadow" value={y}
            onChange={(e) => go(`${Number(e.target.value)}-${String(m).padStart(2, "0")}`)}>
            {Array.from({ length: 11 }, (_, i) => Number(today.slice(0, 4)) - 5 + i).map((yr) => <option key={yr} value={yr}>{yr}</option>)}
          </select>
          <button type="button" className={navBtn} onClick={() => go(shiftCalendarMonth(ym, 1))} aria-label="Next month">Next month ›</button>
          <button type="button" className={navBtn} onClick={() => go(shiftCalendarYear(ym, 1))} aria-label="Next year">{y + 1} »</button>
          <button type="button" className="rounded-full bg-red-600 px-3 py-1.5 text-sm font-bold text-white shadow transition hover:bg-red-500" onClick={() => { setYm(today.slice(0, 7)); setSelected(today); }}>● Today</button>
        </div>
        {/* One tab for downloading, one tab for printing */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2" role="tablist" aria-label="Calendar export">
          <button type="button" role="tab" aria-selected={exportTab === "download"} className={exportTab === "download" ? "rounded-full bg-amber-400 px-4 py-1.5 text-sm font-bold text-navy shadow" : navBtn} onClick={() => { setExportTab("download"); prefetchPdfLibraries(); }}>⬇ Download tab</button>
          <button type="button" role="tab" aria-selected={exportTab === "print"} className={exportTab === "print" ? "rounded-full bg-amber-400 px-4 py-1.5 text-sm font-bold text-navy shadow" : navBtn} onClick={() => setExportTab("print")}>🖨 Print tab</button>
        </div>
        {exportTab === "download" ? (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2" aria-label="Download calendar">
            <label className="text-sm font-bold text-amber-200">Year <select aria-label="Download calendar year" className="rounded-full bg-white px-2 py-1 font-bold text-navy" value={downloadYear} onChange={(e) => setDownloadYear(Number(e.target.value))}>{Array.from({ length: 11 }, (_, i) => Number(today.slice(0, 4)) - 5 + i).map((yr) => <option key={yr} value={yr}>{yr}</option>)}</select></label>
            <label className="text-sm font-bold text-amber-200">Months per page <select aria-label="Months per page" className="rounded-full bg-white px-2 py-1 font-bold text-navy" value={monthsPerPage} onChange={(e) => setMonthsPerPage(Number(e.target.value) as CalendarMonthsPerPage)}><option value={4}>4 per page (3 pages)</option><option value={2}>2 per page (6 pages)</option></select></label>
            <span className="text-sm font-bold text-amber-200">⬇ Download {downloadYear} calendar (all dates + 🏫 term dates):</span>
            <button type="button" className={dlBtn} style={{ background: "#b91c1c" }} onClick={downloadPdf} onPointerEnter={() => prefetchPdfLibraries()} onFocus={() => prefetchPdfLibraries()} disabled={pdfBusy}>{pdfBusy ? "⏳ Preparing PDF…" : "📄 Download PDF"}</button>
            <button type="button" className={dlBtn} style={{ background: "#14532d" }} onClick={() => downloadFile(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-holidays-${downloadYear}.ics`, cachedText(`ics|${downloadYear}|${name}|${overrides.length}`, () => buildHolidayCalendarIcs(downloadYear, name, [], undefined, overrides)), "text/calendar")}>📱 Phone / Google (.ics)</button>
            <button type="button" className={dlBtn} style={{ background: "#0b2a5b" }} onClick={() => downloadFile(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-calendar-${downloadYear}.csv`, cachedText(`csv|${downloadYear}|${name}|${overrides.length}`, () => buildHolidayCalendarCsv(downloadYear, name, [], overrides)), "text/csv")}>📊 Excel all dates (.csv)</button>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2" aria-label="Print calendar">
            <label className="text-sm font-bold text-amber-200">Year <select aria-label="Print calendar year" className="rounded-full bg-white px-2 py-1 font-bold text-navy" value={downloadYear} onChange={(e) => setDownloadYear(Number(e.target.value))}>{Array.from({ length: 11 }, (_, i) => Number(today.slice(0, 4)) - 5 + i).map((yr) => <option key={yr} value={yr}>{yr}</option>)}</select></label>
            <label className="text-sm font-bold text-amber-200">Months per page <select aria-label="Print months per page" className="rounded-full bg-white px-2 py-1 font-bold text-navy" value={monthsPerPage} onChange={(e) => setMonthsPerPage(Number(e.target.value) as CalendarMonthsPerPage)}><option value={4}>4 per page (3 pages)</option><option value={2}>2 per page (6 pages)</option></select></label>
            <span className="text-sm font-bold text-amber-200">🖨 Print {downloadYear} calendar — {monthsPerPage} months per page (all dates + 🏫 term dates):</span>
            <button type="button" className={dlBtn} style={{ background: "#b91c1c" }} onClick={printCalendar}>🖨 Print calendar</button>
          </div>
        )}
      </div>
      <div className="p-4">
        {/* Clickable year strip: every month, with its holiday count */}
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-12" aria-label={`Months of ${y}`}>
          {CALENDAR_MONTH_NAMES.map((monthName, i) => (
            <button key={monthName} type="button" onClick={() => go(`${y}-${String(i + 1).padStart(2, "0")}`)}
              aria-pressed={m === i + 1}
              className={`rounded-xl px-1 py-2 text-center text-xs font-bold text-white shadow transition hover:brightness-110 ${m === i + 1 ? "ring-4 ring-amber-400" : "opacity-80"}`}
              style={{ background: MONTH_GRADIENTS[i] }}>
              {monthName.slice(0, 3)}<span className="block text-[10px] font-semibold">{counts[i]} 🎉</span>
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <div className="flex items-center justify-between gap-2">
              <button type="button" className="rounded-full border-2 border-navy/30 px-3 py-1 font-bold text-navy" onClick={() => go(shiftCalendarMonth(ym, -1))} aria-label="Previous month">‹</button>
              <strong className="font-serif text-xl text-navy">{calendarMonthLabel(ym)}</strong>
              <button type="button" className="rounded-full border-2 border-navy/30 px-3 py-1 font-bold text-navy" onClick={() => go(shiftCalendarMonth(ym, 1))} aria-label="Next month">›</button>
            </div>
            <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d, i) => (
                <b key={d} className={`rounded-lg py-1 text-white ${i === 0 || i === 6 ? "bg-red-700" : "bg-navy"}`}>{d}</b>
              ))}
              {Array.from({ length: first }).map((_, i) => <span key={"e" + i} />)}
              {Array.from({ length: dim }, (_, i) => i + 1).map((d) => {
                const o = byDay.get(d), iso = `${ym}-${String(d).padStart(2, "0")}`;
                const weekend = [0, 6].includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay());
                return (
                  <button key={d} type="button" title={[o?.name, ...(termByDay.get(d) ?? [])].filter(Boolean).join(" · ") || undefined} onClick={() => setSelected(iso)} aria-pressed={selected === iso}
                    className={`min-h-14 rounded-lg px-1 py-2 font-bold transition hover:brightness-105 ${selected === iso ? "ring-4 ring-amber-400 " : ""}${iso === today ? "bg-red-600 text-white shadow" : o ? "text-white shadow" : weekend ? "bg-red-50 text-red-700" : "bg-paper text-navy"}`}
                    style={o && iso !== today ? { background: `linear-gradient(135deg,${o.colors[0]},${o.colors[1]})` } : undefined}>
                    {d}{o ? <span className="block text-[10px] leading-tight">{o.emoji} {o.name}</span> : null}
                    {(termByDay.get(d) ?? []).map((label) => <span key={label} className={`block text-[10px] font-bold leading-tight ${o || iso === today ? "text-amber-200" : "text-red-700"}`}>{label}</span>)}
                  </button>
                );
              })}
            </div>
            {/* Selected-day detail + this month's holidays fill the empty space */}
            <div className="mt-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-3" aria-live="polite">
              {selectedOccasion ? (
                <p className="text-sm"><strong className="text-red-700">{selectedOccasion.emoji} {selectedOccasion.name}</strong> · {selected}<br />
                  <span className="font-semibold text-navy">{selectedOccasion.headline}</span> {selectedOccasion.message}<br />
                  <span className="text-muted">Automatic wishes twice daily (East African Time, Africa/Nairobi) · {name}</span></p>
              ) : (
                <p className="text-sm text-navy"><strong>{selected}</strong> — no holiday this day. Tap a coloured day to see its holiday.</p>
              )}
              {selectedTermEvents.length ? (
                <p className="mt-2 border-t border-amber-300 pt-2 text-sm text-navy">
                  {selectedTermEvents.map((e) => <span key={e.label} className="block"><strong className="text-red-700">{e.label}</strong> · {TERM_LEVEL_LABEL[e.period.level]}<br /><span className="text-muted">{formatTermDate(e.period.start)} → {formatTermDate(e.period.end)} ({e.period.duration})</span></span>)}
                </p>
              ) : null}
            </div>
            <h3 className="mt-3 font-serif text-lg font-bold text-navy">🎉 Holidays &amp; 🏫 term dates in {calendarMonthLabel(ym)}</h3>
            {monthHolidays.length ? (
              <ul className="mt-1 space-y-1.5">
                {monthHolidays.map(({ occasion: o, dateISO }) => (
                  <li key={o.key}>
                    <button type="button" onClick={() => setSelected(dateISO)} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left font-bold text-white shadow transition hover:brightness-110"
                      style={{ background: `linear-gradient(90deg,${o.colors[0]},${o.colors[1]})` }}>
                      <span>{o.emoji} {o.name}</span><span>{dateISO}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 rounded-xl bg-paper px-3 py-2 text-sm text-muted">No holiday in {calendarMonthLabel(ym)} — use Next month › or the year strip above.</p>}
            {monthTermEvents.length ? (
              <ul className="mt-2 space-y-1.5">
                {monthTermEvents.map((e) => (
                  <li key={e.label + e.dateISO}>
                    <button type="button" onClick={() => setSelected(e.dateISO)} className="flex w-full items-center justify-between rounded-xl bg-navy px-3 py-2 text-left font-bold text-white shadow transition hover:brightness-125">
                      <span>{e.label}</span><span>{e.dateISO}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div>
            <h3 className="font-serif text-lg font-bold text-navy">⏳ Coming holidays</h3>
            <ul className="mt-2 space-y-2">
              {up.map((u) => (
                <li key={u.dateISO + u.occasion.key}>
                  <button type="button" onClick={() => { setYm(u.dateISO.slice(0, 7)); setSelected(u.dateISO); }}
                    className={`flex w-full justify-between rounded-xl px-3 py-2 text-left font-bold shadow-sm transition hover:brightness-105 ${u.inDays === 0 ? "bg-red-600 text-white" : u.inDays === 1 ? "bg-amber-200 text-red-800" : "text-white"}`}
                    style={u.inDays > 1 ? { background: `linear-gradient(90deg,${u.occasion.colors[0]},${u.occasion.colors[1]})` } : undefined}>
                    <span>{u.occasion.emoji} {u.occasion.name}</span><span>{u.label} · {u.dateISO}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold" aria-label="Calendar legend">
              <span className="rounded-full bg-red-600 px-2.5 py-1 text-white">● Today</span>
              <span className="rounded-full bg-amber-200 px-2.5 py-1 text-red-800">● Tomorrow</span>
              <span className="rounded-full px-2.5 py-1 text-white" style={{ background: "linear-gradient(90deg,#14532d,#b91c1c)" }}>🎉 Holiday</span>
              <span className="rounded-full bg-red-50 px-2.5 py-1 text-red-700 ring-1 ring-red-300">Weekend</span>
              <span className="rounded-full bg-paper px-2.5 py-1 text-navy ring-1 ring-line">School day</span>
              <span className="rounded-full bg-navy px-2.5 py-1 text-white">🏫 Term opens/closes</span>
            </div>
            <div className="mt-3 rounded-xl border-2 border-navy/20 bg-paper p-3" aria-label="School term now">
              <h3 className="font-serif text-lg font-bold text-navy">🏫 School term now</h3>
              {([["junior", juniorNow], ["senior", seniorNow]] as const).map(([level, st]) => (
                <p key={level} className="mt-1 text-sm text-navy">
                  <strong>{level === "junior" ? "Junior" : "Senior"}:</strong>{" "}
                  {st.current ? <>{st.current.emoji} <strong className="text-red-700">{st.current.label}</strong> until {formatTermDate(st.current.end)}</> : "—"}
                  {st.next ? <> · next: {st.next.label} {formatTermDate(st.next.start)}</> : null}
                </p>
              ))}
            </div>
            <p className="mt-3 text-center text-sm font-bold text-navy">{name} · mukuyujs.schoolportal.eu.cc</p>
          </div>
        </div>
        {termInfo ? (
          <div className="mt-4" aria-label={`Kenya term dates ${y}`}>
            <h3 className="text-center font-serif text-xl font-bold text-red-700">🏫 Kenya school term dates {y}</h3>
            <p className="mx-auto mt-1 max-w-3xl text-center text-xs text-muted">{termInfo.source}</p>
            <div className="mt-3 grid gap-4 lg:grid-cols-2">
              {(["junior", "senior"] as const).map((level) => (
                <div key={level} className="overflow-hidden rounded-xl border-2 border-navy/20">
                  <p className="bg-navy px-3 py-2 font-bold text-white">{level === "junior" ? "🧒" : "🎓"} {TERM_LEVEL_LABEL[level]}</p>
                  <table className="w-full text-left text-sm">
                    <thead><tr className="bg-amber-100 text-navy"><th className="px-3 py-1.5">Period</th><th className="px-3 py-1.5">Opens</th><th className="px-3 py-1.5">Closes</th><th className="px-3 py-1.5">Length</th></tr></thead>
                    <tbody>
                      {termPeriodsForYear(y, level, overrides).map((p) => (
                        <tr key={p.level + p.key} className={p.kind === "term" ? "bg-emerald-50 font-bold text-navy" : "text-navy"}>
                          <td className="px-3 py-1.5">{p.emoji} {p.label}</td><td className="px-3 py-1.5">{formatTermDate(p.start)}</td><td className="px-3 py-1.5">{formatTermDate(p.end)}</td><td className="px-3 py-1.5">{p.duration}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-xl bg-paper px-3 py-2 text-center text-sm text-muted">🏫 Kenya term dates for {y} have not been published by the Ministry of Education yet — holidays above still apply. They will appear here automatically once added.</p>
        )}
        {/* Bottom month/year shifting — no empty space left below the calendar */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 border-t-2 border-dashed border-amber-300 pt-3" aria-label="More calendar navigation">
          <button type="button" className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white shadow" onClick={() => go(shiftCalendarYear(ym, -1))}>« Previous year</button>
          <button type="button" className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-bold text-white shadow" onClick={() => go(shiftCalendarMonth(ym, -1))}>‹ Previous month</button>
          <span className="rounded-full bg-amber-200 px-4 py-2 text-sm font-bold text-red-800">{calendarMonthLabel(ym)}</span>
          <button type="button" className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-bold text-white shadow" onClick={() => go(shiftCalendarMonth(ym, 1))}>Next month ›</button>
          <button type="button" className="rounded-full bg-navy px-4 py-2 text-sm font-bold text-white shadow" onClick={() => go(shiftCalendarYear(ym, 1))}>Next year »</button>
        </div>
      </div>
    </section>
  );
}
