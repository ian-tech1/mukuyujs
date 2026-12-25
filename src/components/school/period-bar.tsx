import { inputClass } from "@/components/school/gate";
import { calendarFor, type Workspace } from "@/lib/school/model";

export function PeriodBar({
  ws,
  yearId,
  termId,
  onYear,
  onTerm,
}: {
  ws: Workspace;
  yearId: string;
  termId: string;
  onYear: (id: string) => void;
  onTerm: (id: string) => void;
}) {
  const calendar = calendarFor(ws.calendars, yearId, termId);
  // Hide implausible seeded years (e.g. 1990) and duplicate year names from
  // everyday selectors; Settings still lists every year for admin cleanup.
  const selectableYears = [...new Map(ws.years
    .filter((year) => { const n = Number(year.name); return !Number.isFinite(n) || (n >= 2000 && n <= 2100) || year.id === yearId; })
    .map((year) => [year.name.trim(), year])).values()];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Academic year" className={`${inputClass} max-w-[8rem]`} value={yearId} onChange={(event) => onYear(event.target.value)}>
        {selectableYears.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
      </select>
      <select aria-label="Academic term" className={`${inputClass} max-w-[8rem]`} value={termId} onChange={(event) => onTerm(event.target.value)}>
        {ws.terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
      </select>
      <p className="text-xs text-muted">
        Closing {calendar?.closingDate || "not set"} · Opening {calendar?.openingDate || "not set"}
        {yearId === ws.profile.activeYearId && termId === ws.profile.activeTermId ? " · current term" : ""}
      </p>
    </div>
  );
}
