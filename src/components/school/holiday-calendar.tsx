import { useMemo, useState } from "react";
import {
  CALENDAR_MONTH_NAMES, buildHolidayCalendarCsv, buildHolidayCalendarIcs,
  buildHolidayCalendarPrintHtml, calendarMonthLabel, holidayCountsByMonth,
  nairobiDateISO, occasionsForYear, occasionsInMonth, shiftCalendarMonth,
  shiftCalendarYear, todayTomorrowHoliday, upcomingOccasions,
} from "@/lib/school/holiday-wishes";
import { resolveSchoolName } from "@/lib/school/email-footer";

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
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function HolidayCalendar({ schoolName, motto }: { schoolName?: string | null; motto?: string | null }) {
  const now = new Date(), today = nairobiDateISO(now);
  const [ym, setYm] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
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
  const go = (next: string) => { setYm(next); setSelected(`${next}-01`); };
  const navBtn = "rounded-full bg-white/90 px-3 py-1.5 text-sm font-bold text-navy shadow transition hover:bg-white focus:outline-none focus:ring-2 focus:ring-amber-300";
  const dlBtn = "rounded-full px-3 py-1.5 text-sm font-bold text-white shadow transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-amber-300";
  const printCalendar = () => {
    const html = buildHolidayCalendarPrintHtml(y, name, motto);
    const win = window.open("", "_blank");
    if (win) { win.document.write(html); win.document.close(); }
    else downloadFile(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-holidays-${y}.html`, html, "text/html");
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
        <p className="mt-1 text-sm text-white/90">Wishes are sent automatically twice on each holiday (05:30 &amp; 17:30) from SYSTEM AUTOMATIC NOTIFICATIONS. Muslim holidays (Ramadan, Eid al-Fitr, Eid al-Adha, Mawlid, Islamic New Year) are included; moon-sighting may shift a day.</p>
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
        {/* Download options */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2" aria-label="Download calendar">
          <span className="text-sm font-bold text-amber-200">⬇ Download {y} calendar:</span>
          <button type="button" className={dlBtn} style={{ background: "#14532d" }} onClick={() => downloadFile(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-holidays-${y}.ics`, buildHolidayCalendarIcs(y, name), "text/calendar")}>📱 Phone / Google (.ics)</button>
          <button type="button" className={dlBtn} style={{ background: "#0b2a5b" }} onClick={() => downloadFile(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-holidays-${y}.csv`, buildHolidayCalendarCsv(y, name), "text/csv")}>📊 Excel (.csv)</button>
          <button type="button" className={dlBtn} style={{ background: "#b91c1c" }} onClick={printCalendar}>🖨 Print / Save PDF</button>
        </div>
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
                  <button key={d} type="button" title={o?.name} onClick={() => setSelected(iso)} aria-pressed={selected === iso}
                    className={`min-h-14 rounded-lg px-1 py-2 font-bold transition hover:brightness-105 ${selected === iso ? "ring-4 ring-amber-400 " : ""}${iso === today ? "bg-red-600 text-white shadow" : o ? "text-white shadow" : weekend ? "bg-red-50 text-red-700" : "bg-paper text-navy"}`}
                    style={o && iso !== today ? { background: `linear-gradient(135deg,${o.colors[0]},${o.colors[1]})` } : undefined}>
                    {d}{o ? <span className="block text-[10px] leading-tight">{o.emoji} {o.name}</span> : null}
                  </button>
                );
              })}
            </div>
            {/* Selected-day detail + this month's holidays fill the empty space */}
            <div className="mt-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-3" aria-live="polite">
              {selectedOccasion ? (
                <p className="text-sm"><strong className="text-red-700">{selectedOccasion.emoji} {selectedOccasion.name}</strong> · {selected}<br />
                  <span className="font-semibold text-navy">{selectedOccasion.headline}</span> {selectedOccasion.message}<br />
                  <span className="text-muted">Automatic wishes: 05:30 &amp; 17:30 (Africa/Nairobi) · {name}</span></p>
              ) : (
                <p className="text-sm text-navy"><strong>{selected}</strong> — no holiday this day. Tap a coloured day to see its holiday.</p>
              )}
            </div>
            <h3 className="mt-3 font-serif text-lg font-bold text-navy">🎉 Holidays in {calendarMonthLabel(ym)}</h3>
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
            </div>
            <p className="mt-3 text-center text-sm font-bold text-navy">{name} · mukuyujs.schoolportal.eu.cc</p>
          </div>
        </div>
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
