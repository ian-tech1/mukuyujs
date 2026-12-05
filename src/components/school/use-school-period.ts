import { useMemo, useState } from "react";
import { calendarFor, periodMarks, type Workspace } from "@/lib/school/model";

export function useSchoolPeriod(ws: Workspace) {
  const [yearId, setYearId] = useState(ws.profile.activeYearId || ws.years[0]?.id || "y2026");
  const [termId, setTermId] = useState(ws.profile.activeTermId || ws.terms[2]?.id || "t3");
  const marks = useMemo(() => periodMarks(ws.marks, yearId, termId), [ws.marks, yearId, termId]);
  const calendar = calendarFor(ws.calendars, yearId, termId);
  const current = yearId === ws.profile.activeYearId && termId === ws.profile.activeTermId;
  return { yearId, termId, setYearId, setTermId, marks, calendar, current };
}

