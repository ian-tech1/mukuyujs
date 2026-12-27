import { useMemo, useState } from "react";
import { ReportSheet } from "@/components/school/report-sheet";
import type { Gate } from "@/components/school/gate";
import { btnClass, btnGhost, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { btnDownload } from "@/components/school/download-button";
import { PeriodBar } from "@/components/school/period-bar";
import { useSchoolPeriod } from "@/components/school/use-school-period";
import { buildBoards, canEditLearner, decorate, sortByPerformance, sortByRoll, learnersForYear } from "@/lib/school/model";
import { liveReportLinks, logoDataUrl } from "@/lib/school/brand";
import { extrasFor } from "@/lib/school/extras";
import { downloadReportPdf, qrFor } from "@/lib/school/pdf";
import { buildReportExamChoices, chooseReportExams, filterReportMarksToGrade, remapMarksForReport, reportExamLabel } from "@/lib/school/report-period";
import { reportProfileForDownload } from "@/lib/school/report-card-download";
import { savePathwayScores, saveTermDate, saveTermNote } from "@/lib/school/api";
import { reportTermDates } from "@/lib/school/term-dates";
import { can } from "@/lib/school/model";
import { canActorAccess } from "@/lib/school/role-access";

const PAGE_SIZE = 25;
export function ReportsView({ ws, flash, refresh, beginActivity }: Gate) {
  const [learnerVisible, setLearnerVisible] = useState(PAGE_SIZE);
  const canDownload = canActorAccess(ws.roleAccess, ws.me, "reports", "download");
  const subjects = [...ws.subjects].sort((a, b) => a.sort - b.sort);
  const allExams = [...ws.exams].sort((a, b) => a.sort - b.sort);
  const period = useSchoolPeriod(ws);
  const reportExamChoices = useMemo(() => buildReportExamChoices(period.yearId, ws.terms, allExams, ws.termAssessments), [period.yearId, ws.terms, allExams, ws.termAssessments]);
  const profileForPeriod = { ...ws.profile, activeYearId: period.yearId, activeTermId: period.termId, academicYear: ws.years.find((year) => year.id === period.yearId)?.name ?? ws.profile.academicYear, termName: ws.terms.find((term) => term.id === period.termId)?.name ?? ws.profile.termName, reportTitle: period.calendar?.reportTitle || ws.profile.reportTitle, catNote: period.calendar?.catNote ?? "", requirements: period.calendar?.requirements ?? "", greeting: period.calendar?.greeting ?? "" };
  const [markOptions, setMarkOptions] = useState(() => ({ showMarkLevels: ws.profile.showMarkLevels !== false, showMarkPoints: Boolean(ws.profile.showMarkPoints) }));
  const configuredAssessments = ws.termAssessments.filter((item) => item.yearId === period.yearId && item.termId === period.termId);
  const activeExamIds = configuredAssessments.length ? new Set(configuredAssessments.filter((item) => item.active).map((item) => item.examId)) : null;
  const exams = allExams.filter((exam) => !activeExamIds || activeExamIds.has(exam.id));
  const displayExams = exams.slice(0, Math.max(1, ws.profile.reportExamCount || 2));
  const yearTerms = [...ws.terms].sort((a, b) => a.sort - b.sort);
  const [gradeId, setGradeId] = useState(ws.grades.find((grade) => ws.learners.some((learner) => learner.gradeId === grade.id))?.id ?? ws.grades[0]?.id ?? "");
  const [streamId, setStreamId] = useState("");
  const [order, setOrder] = useState<"merit" | "roll">("merit");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [pdfOrientation, setPdfOrientation] = useState<"portrait" | "landscape">("landscape");
  const [downloadScope, setDownloadScope] = useState<"current" | "year" | "custom">("current");
  const [showTermNames, setShowTermNames] = useState(true);
  const [selectedExportTerms, setSelectedExportTerms] = useState<string[]>([period.termId]);
  const [selectedExportExamKeys, setSelectedExportExamKeys] = useState<string[]>(() => reportExamChoices.filter((choice) => choice.termId === period.termId).map((choice) => choice.key));
  const [includePathwayEstimateInDownload, setIncludePathwayEstimateInDownload] = useState(true);
  const grade = ws.grades.find((item) => item.id === gradeId);
  const streams = ws.streams.filter((stream) => stream.gradeId === gradeId);
  const yearLearners = useMemo(() => learnersForYear(ws, period.yearId), [ws, period.yearId]);
  const gradeIds = useMemo(() => new Set(yearLearners.filter((learner) => learner.gradeId === gradeId).map((learner) => learner.id)), [yearLearners, gradeId]);
  const learners = useMemo(() => yearLearners.filter((learner) => learner.gradeId === gradeId && (!streamId || learner.streamId === streamId)), [yearLearners, gradeId, streamId]);
  const marksForGrade = period.marks.filter((mark) => gradeIds.has(mark.learnerId) && (!mark.gradeId || mark.gradeId === gradeId));
  const rows = useMemo(() => {
    const decorated = decorate(buildBoards(learners, marksForGrade, subjects, exams, ws.bands), ws.streams, exams);
    return order === "merit" ? sortByPerformance(decorated) : sortByRoll(decorated);
  }, [learners, marksForGrade, subjects, exams, ws.bands, ws.streams, order]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => row.learner.fullName.toLowerCase().includes(q) || (row.learner.admissionNumber ?? "").toLowerCase().includes(q));
  }, [rows, query]);
  const [selected, setSelected] = useState(rows[0]?.learner.id ?? "");
  const current = shown.find((row) => row.learner.id === selected) ?? shown[0];
  // Only the dropdown options are paginated; search above and "Download all"
  // still operate on the full class. Keep the selected learner in the options
  // even when it sits beyond the current page (e.g. found via search).
  const visibleShown = shown.slice(0, learnerVisible);
  const learnerOptions = current && !visibleShown.some((row) => row.learner.id === current.learner.id) ? [...visibleShown, current] : visibleShown;
  const currentExtras = current ? extrasFor(ws, current.learner, period.yearId, period.termId, subjects, exams) : undefined;
  const exportTermIds = downloadScope === "current" ? [period.termId] : downloadScope === "year" ? yearTerms.map((term) => term.id) : selectedExportTerms;
  const availableExportChoices = reportExamChoices.filter((choice) => exportTermIds.includes(choice.termId));
  const selectedReportChoices = downloadScope === "custom"
    ? chooseReportExams(availableExportChoices, exportTermIds, selectedExportExamKeys)
    : availableExportChoices;
  const exportRows = useMemo(() => {
    if (downloadScope === "current") return rows;
    if (!selectedReportChoices.length) return [];
    const exportExams = selectedReportChoices.flatMap((choice, index) => {
      const source = allExams.find((exam) => exam.id === choice.examId);
      return source ? [{ ...source, id: choice.key, name: reportExamLabel(choice, showTermNames), sort: index + 1 }] : [];
    });
    const exportLearnerIds = new Set(learners.map((learner) => learner.id));
    const exportMarks = filterReportMarksToGrade(remapMarksForReport(ws.marks, selectedReportChoices), exportLearnerIds, gradeId);
    const decorated = decorate(buildBoards(learners, exportMarks, subjects, exportExams, ws.bands), ws.streams, exportExams);
    return sortByPerformance(decorated);
  }, [downloadScope, rows, selectedReportChoices, allExams, showTermNames, learners, ws.marks, subjects, ws.bands, ws.streams, gradeId]);

  async function download(which: "one" | "all") {
    if (!grade) return;
    const isCurrentTerm = downloadScope === "current";
    const exportExams = isCurrentTerm
      ? displayExams
      : selectedReportChoices.flatMap((choice, index) => {
          const source = allExams.find((exam) => exam.id === choice.examId);
          return source ? [{ ...source, id: choice.key, name: reportExamLabel(choice, showTermNames), sort: index + 1 }] : [];
        });
    if (!exportExams.length) {
      flash("Choose at least one term and exam for the report.", true);
      return;
    }
    const sourceRows = isCurrentTerm ? rows : exportRows;
    const selectedRow = current ? sourceRows.find((row) => row.learner.id === current.learner.id) : undefined;
    const pack = which === "one" ? (selectedRow ? [selectedRow] : []) : sortByPerformance(sourceRows);
    if (!pack.length) return;
    const selectedTerms = yearTerms.filter((term) => exportTermIds.includes(term.id));
    const yearName = ws.years.find((year) => year.id === period.yearId)?.name ?? ws.profile.academicYear;
    const selectedTermName = selectedTerms.map((term) => term.name).join(", ");
    const periodLabel = showTermNames ? `${yearName} · ${selectedTermName}` : `ACADEMIC YEAR ${yearName}`;
    const exportProfile = {
      ...profileForPeriod,
      academicYear: yearName,
      termName: selectedTermName || profileForPeriod.termName,
      activeTermId: selectedTerms.at(-1)?.id ?? period.termId,
      catNote: isCurrentTerm ? period.calendar?.catNote ?? "" : "",
      requirements: "",
      greeting: isCurrentTerm ? period.calendar?.greeting ?? "" : "",
    };
    setBusy(true);
    try {
      const generateQrValues = async () => {
        if (!ws.profile.showQr) return pack.map(() => "");
        const values: string[] = [];
        for (let start = 0; start < pack.length; start += 12) {
          const batch = pack.slice(start, start + 12);
          values.push(...await Promise.all(batch.map((row) => {
            const link = liveReportLinks(ws.profile.reportPrimaryDomain || ws.profile.publicBaseUrl, ws.profile.reportBackupDomain || "", row.learner.publicCode)[0];
            return qrFor(link);
          })));
        }
        return values;
      };
      const [logo, qrValues] = await Promise.all([
        logoDataUrl(ws.profile.logoData),
        generateQrValues(),
      ]);
      const marksByLearner = pack.length > 1 ? new Map<string, typeof ws.marks>() : null;
      if (marksByLearner) {
        for (const mark of ws.marks) {
          const learnerMarks = marksByLearner.get(mark.learnerId) ?? [];
          learnerMarks.push(mark);
          marksByLearner.set(mark.learnerId, learnerMarks);
        }
      }
      const pages = pack.map((row, index) => {
        const stream = ws.streams.find((item) => item.id === row.learner.streamId);
        const learnerMarks = marksByLearner ? marksByLearner.get(row.learner.id) ?? [] : ws.marks.filter((mark) => mark.learnerId === row.learner.id);
        return {
          profile: { ...reportProfileForDownload(exportProfile), ...markOptions },
          grade,
          stream,
          subjects,
          bands: ws.bands,
          exams: exportExams,
          row,
          qr: qrValues[index] ?? "",
          logo,
          closingDate: isCurrentTerm ? period.calendar?.closingDate ?? "" : "",
          openingDate: isCurrentTerm ? period.calendar?.openingDate ?? "" : "",
          title: isCurrentTerm ? period.calendar?.reportTitle : downloadScope === "year" ? "WHOLE YEAR REPORT" : "SELECTED TERMS REPORT",
          periodLabel,
          showDates: isCurrentTerm,
          includeAllExams: !isCurrentTerm,
          showPathwayEstimate: includePathwayEstimateInDownload,
          extras: isCurrentTerm
            ? extrasFor(ws, row.learner, period.yearId, period.termId, subjects, exams, learnerMarks)
            : (() => {
                const latestTermId = selectedTerms.at(-1)?.id ?? period.termId;
                const extras = extrasFor(ws, row.learner, period.yearId, latestTermId, subjects, allExams, learnerMarks);
                return { ...extras, previousMean: null, termNote: null, customRemarks: {} };
              })(),
        };
      });
      const name = which === "one"
        ? `${selectedRow?.learner.fullName ?? "report"}.pdf`
        : `${grade.name}-${streamId || "all"}-${downloadScope}-${yearName}-best-to-lowest.pdf`;
      await downloadReportPdf(name.replace(/\s+/g, "_"), pages, pdfOrientation);
      flash(which === "one" ? "Report downloaded." : "All report cards downloaded, best to lowest.");
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setBusy(false);
    }
  }

  function toggleExportTerm(termId: string, checked: boolean) {
    const termExamKeys = reportExamChoices.filter((choice) => choice.termId === termId).map((choice) => choice.key);
    setSelectedExportTerms((currentTerms) => checked
      ? [...new Set([...currentTerms, termId])]
      : currentTerms.filter((id) => id !== termId));
    setSelectedExportExamKeys((currentKeys) => checked
      ? [...new Set([...currentKeys, ...termExamKeys])]
      : currentKeys.filter((key) => !termExamKeys.includes(key)));
  }

  function selectAllExportTerms() {
    setSelectedExportTerms(yearTerms.map((term) => term.id));
    setSelectedExportExamKeys(reportExamChoices.map((choice) => choice.key));
  }

  function clearExportTerms() {
    setSelectedExportTerms([]);
    setSelectedExportExamKeys([]);
  }

  function toggleExportExam(key: string, checked: boolean) {
    setSelectedExportExamKeys((currentKeys) => checked
      ? [...new Set([...currentKeys, key])]
      : currentKeys.filter((item) => item !== key));
  }

  const reportCardRows = downloadScope === "current" ? rows : exportRows;
  const selectionSummary = downloadScope === "current"
    ? `Current term · ${ws.terms.find((term) => term.id === period.termId)?.name ?? "Selected term"} · ${displayExams.length} exam${displayExams.length === 1 ? "" : "s"}`
    : downloadScope === "year"
      ? `Whole academic year · ${yearTerms.length} terms · ${selectedReportChoices.length} exam${selectedReportChoices.length === 1 ? "" : "s"}`
      : `Custom selection · ${selectedExportTerms.length} term${selectedExportTerms.length === 1 ? "" : "s"} · ${selectedReportChoices.length} exam${selectedReportChoices.length === 1 ? "" : "s"}`;
  const exportYearName = ws.years.find((year) => year.id === period.yearId)?.name ?? ws.profile.academicYear;
  const selectedTermNames = yearTerms.filter((term) => exportTermIds.includes(term.id)).map((term) => term.name);
  const exportSelectedLearnerExists = current ? reportCardRows.some((row) => row.learner.id === current.learner.id) : false;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl text-navy">Report cards</h1>
          <p className="text-sm text-muted">Print the year and term you choose. Each card carries the school logo and a QR code that opens that learner's report.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdminOrDeputy(ws.me) ? <button className={btnGhost} type="button" onClick={async () => { await refresh(); flash("All pathway estimates recalculated from the latest recorded marks."); }}>Recalculate all pathways</button> : null}
          {canDownload ? <button className={btnGhost} type="button" disabled={!current} onClick={async () => {
            if (!current) return;
            const links = liveReportLinks(ws.profile.reportPrimaryDomain || ws.profile.publicBaseUrl, ws.profile.reportBackupDomain || "", current.learner.publicCode);
            const text = `Report link: ${links[0]}\nBackup report link: ${links[1] ?? links[0]}`;
            try { await navigator.clipboard.writeText(text); flash("Report and backup links copied."); }
            catch { flash(text); }
          }}>Copy report links</button> : null}
          {canDownload ? <button className={`${btnGhost} print-action-button`} type="button" disabled={!current} onClick={() => window.print()}>Print this card</button> : null}
        </div>
      </header>
      {!canDownload ? <p className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-900">🔒 Report-card downloading and printing are prevented for your account by the Super Admin. You can still view report cards on screen.</p> : null}
      {canDownload ? <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-card p-3">
        <label className="text-sm font-medium" htmlFor="report-pdf-orientation">PDF page orientation</label>
        <select id="report-pdf-orientation" className={inputClass + " max-w-48"} value={pdfOrientation} onChange={(event) => setPdfOrientation(event.target.value as "portrait" | "landscape")}>
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
        <span className="text-xs text-muted">Applies to downloaded report-card PDFs.</span>
      </div> : null}
      <PeriodBar ws={ws} yearId={period.yearId} termId={period.termId} onYear={period.setYearId} onTerm={period.setTermId} />
      {can(ws.me, "calendar") ? <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-card p-3">
        <button className={btnGhost} type="button" onClick={async () => {
          const yearNum = Number(ws.years.find((y) => y.id === period.yearId)?.name);
          const termNum = Number(period.termId.replace(/\D/g, "")) || (ws.terms.findIndex((t) => t.id === period.termId) + 1);
          const auto = reportTermDates(yearNum, termNum, "junior", ws.termDateOverrides);
          if (!auto.closingDate && !auto.openingDate) { flash(`No Kenya term dates for ${yearNum} Term ${termNum} yet — add them in Settings → Kenya term dates editor.`, true); return; }
          try {
            await saveTermDate({ data: { yearId: period.yearId, termId: period.termId,
              closingDate: auto.closingDate || period.calendar?.closingDate || "",
              openingDate: auto.openingDate || period.calendar?.openingDate || "",
              reportTitle: period.calendar?.reportTitle ?? "", requirements: period.calendar?.requirements ?? "",
              catNote: period.calendar?.catNote ?? "", greeting: period.calendar?.greeting ?? "" } });
            await refresh();
            flash(`Report closing ${auto.closingDate || "—"} and opening ${auto.openingDate || "—"} selected from term dates. Preview and PDF now use them; edit in Settings → Report dates if needed.`);
          } catch (error) { flash(errText(error), true); }
        }}>📅 Auto select opening &amp; closing dates from term dates</button>
        <span className="text-xs text-muted">Closing {period.calendar?.closingDate || "not set"} · Opening {period.calendar?.openingDate || "not set"} (junior term dates; editable in Settings)</span>
      </div> : null}
      <section className="space-y-3 rounded-md border border-line bg-card p-4" aria-labelledby="report-download-options-title">
        <div>
          <h2 id="report-download-options-title" className="font-serif text-xl text-navy">Report-card download options</h2>
          <p className="text-sm text-muted">The academic year follows the selector above. Your current single-term report remains the default.</p>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <label className="min-w-56 text-sm font-medium" htmlFor="report-download-scope">Download range
            <select id="report-download-scope" className={inputClass + " mt-1"} value={downloadScope} onChange={(event) => setDownloadScope(event.target.value as "current" | "year" | "custom")}>
              <option value="current">Current selected term</option>
              <option value="year">Whole academic year</option>
              <option value="custom">Choose terms and exams</option>
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={showTermNames} onChange={(event) => setShowTermNames(event.target.checked)} />Show term names on downloaded reports</label>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={includePathwayEstimateInDownload} onChange={(event) => setIncludePathwayEstimateInDownload(event.target.checked)} />Include automatic pathway estimates in downloaded reports</label>
        </div>
        {downloadScope === "custom" ? (
          <div className="grid gap-4 rounded-md border border-line bg-paper/50 p-3 md:grid-cols-2">
            <fieldset className="min-w-0 space-y-2">
              <legend className="font-semibold text-navy">Terms to include</legend>
              <div className="flex flex-wrap gap-2">
                <button className={btnGhost + " px-2 py-1 text-xs"} type="button" onClick={selectAllExportTerms}>Select all terms</button>
                <button className={btnGhost + " px-2 py-1 text-xs"} type="button" onClick={clearExportTerms}>Clear terms</button>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {yearTerms.map((term) => <label key={term.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedExportTerms.includes(term.id)} onChange={(event) => toggleExportTerm(term.id, event.target.checked)} />{term.name}</label>)}
              </div>
            </fieldset>
            <fieldset className="min-w-0 space-y-2">
              <legend className="font-semibold text-navy">Exams to include</legend>
              {selectedExportTerms.length ? (
                <div className="max-h-56 space-y-3 overflow-y-auto">
                  {yearTerms.filter((term) => selectedExportTerms.includes(term.id)).map((term) => {
                    const termChoices = reportExamChoices.filter((choice) => choice.termId === term.id);
                    return (
                      <div key={term.id}>
                        <h3 className="text-sm font-medium text-muted">{term.name}</h3>
                        {termChoices.length ? <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
                          {termChoices.map((choice) => <label key={choice.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedExportExamKeys.includes(choice.key)} onChange={(event) => toggleExportExam(choice.key, event.target.checked)} />{choice.examName}</label>)}
                        </div> : <p className="mt-1 text-xs text-muted">No active exams are configured for this term.</p>}
                      </div>
                    );
                  })}
                </div>
              ) : <p className="text-sm text-muted">Select one or more terms to choose their exams.</p>}
            </fieldset>
          </div>
        ) : null}
        <div className="space-y-1 border-t border-line pt-3">
          <p aria-live="polite" className="text-sm font-semibold text-navy">Export selection: {selectionSummary} · {exportYearName} · Term names {showTermNames ? "will be shown" : "will be hidden"}</p>
          {downloadScope === "custom" ? <p className="text-xs text-muted">Selected terms: {selectedTermNames.join(", ") || "none"}. Selected exams: {selectedReportChoices.length}.</p> : null}
          <p className="text-xs text-muted">Combined reports average scores across the chosen exam columns. Attendance, previous-term comparisons, closing/opening dates, and term-specific comments are omitted from combined reports because they belong to a single term.</p>
        </div>
        {canDownload ? <div className="flex flex-wrap gap-2">
          <button className={btnDownload.blue} type="button" disabled={busy || !exportSelectedLearnerExists} onClick={() => download("one")}>{downloadScope === "current" ? "Download this PDF" : "Download selected report card"}</button>
          <button className={btnDownload.rose} type="button" disabled={busy || !reportCardRows.length} onClick={() => download("all")}>{busy ? "Preparing…" : downloadScope === "current" ? "Download all, best to lowest" : "Download all selected cards, best to lowest"}</button>
        </div> : null}
      </section>
      <input className={inputClass} value={query} onChange={(event) => { setQuery(event.target.value); setLearnerVisible(PAGE_SIZE); }} placeholder="Find a learner by name or admission number" />
      <div className="grid gap-2 sm:grid-cols-4">
        <select className={inputClass} value={gradeId} onChange={(event) => { setGradeId(event.target.value); setStreamId(""); setSelected(""); setLearnerVisible(PAGE_SIZE); }}>
          {ws.grades.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className={inputClass} value={streamId} onChange={(event) => { setStreamId(event.target.value); setSelected(""); setLearnerVisible(PAGE_SIZE); }}>
          <option value="">All streams</option>
          {streams.map((stream) => <option key={stream.id} value={stream.id}>{stream.name}</option>)}
        </select>
        <select className={inputClass} value={order} onChange={(event) => { setOrder(event.target.value as "merit" | "roll"); setLearnerVisible(PAGE_SIZE); }}>
          <option value="merit">Best to lowest</option>
          <option value="roll">Roll number</option>
        </select>
        <select className={inputClass} value={current?.learner.id ?? ""} onChange={(event) => setSelected(event.target.value)}>
          {learnerOptions.map((row) => <option key={row.learner.id} value={row.learner.id}>{order === "merit" ? `${row.overall.position ?? "—"}. ` : `${row.learner.roll}. `}{row.learner.fullName}</option>)}
        </select>
      </div>
      {shown.length > learnerVisible ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btnGhost} onClick={() => setLearnerVisible((v) => v + PAGE_SIZE)}>Show more learners</button>
          <span className="text-xs text-muted">Showing {Math.min(learnerVisible, shown.length)} of {shown.length} learners in the list — search finds any learner, and Download all still includes everyone.</span>
        </div>
      ) : null}
      {current && grade ? (
        <>
          <ReportSheet profile={profileForPeriod} grade={grade} stream={ws.streams.find((stream) => stream.id === current.learner.streamId)} subjects={subjects} bands={ws.bands} exams={displayExams} row={current} closingDate={period.calendar?.closingDate ?? ""} openingDate={period.calendar?.openingDate ?? ""} title={period.calendar?.reportTitle} extras={currentExtras} markOptions={markOptions} onMarkOptionsChange={setMarkOptions} />
          {isAdminOrDeputy(ws.me) ? <PathwayEditor key={`${current.learner.id}-${period.yearId}-${period.termId}`} flash={flash} refresh={refresh} beginActivity={beginActivity} learnerId={current.learner.id} learnerName={current.learner.fullName} yearId={period.yearId} termId={period.termId} scores={currentExtras?.pathwayScores ?? null} /> : null}
          {canEditLearner(ws.me, ws.assignments, current.learner.streamId) ? <AttendanceEditor key={`${current.learner.id}-${period.yearId}-${period.termId}`} ws={ws} flash={flash} refresh={refresh} beginActivity={beginActivity} learnerId={current.learner.id} learnerName={current.learner.fullName} yearId={period.yearId} termId={period.termId} note={currentExtras?.termNote ?? null} /> : null}
        </>
      ) : <p className="text-sm text-muted">{query.trim() ? "No learner matches that name or admission number." : "No learners in this class yet."}</p>}
    </div>
  );
}

function isAdminOrDeputy(me: Gate["ws"]["me"]) {
  return me.role === "super_admin" || me.isDeputy || me.role === "admin";
}

function PathwayEditor({ flash, refresh, beginActivity, learnerId, learnerName, yearId, termId, scores }: {
  flash: Gate["flash"];
  refresh: Gate["refresh"];
  beginActivity: Gate["beginActivity"];
  learnerId: string;
  learnerName: string;
  yearId: string;
  termId: string;
  scores: { artsSports: number | null; socialSciences: number | null; stem: number | null } | null;
}) {
  const [artsSports, setArtsSports] = useState(scores?.artsSports == null ? "" : String(scores.artsSports));
  const [socialSciences, setSocialSciences] = useState(scores?.socialSciences == null ? "" : String(scores.socialSciences));
  const [stem, setStem] = useState(scores?.stem == null ? "" : String(scores.stem));
  const [busy, setBusy] = useState(false);
  return <form className="no-print space-y-3 rounded-md border border-info/30 bg-card p-4" onSubmit={async (event) => {
    event.preventDefault();
    setBusy(true);
    const finishActivity = beginActivity?.("KJSEA pathway results are being saved…");
    try {
      await savePathwayScores({ data: { learnerId, yearId, termId, artsSports: artsSports.trim() ? Number(artsSports) : null, socialSciences: socialSciences.trim() ? Number(socialSciences) : null, stem: stem.trim() ? Number(stem) : null } });
      finishActivity?.("KJSEA pathway results saved.");
      await refresh();
      flash("KJSEA pathway results saved. They now appear on the report card and PDF.");
    } catch (error) { finishActivity?.(); flash(errText(error), true); }
    finally { setBusy(false); }
  }}>
    <h2 className="font-serif text-xl text-navy">KJSEA pathway results · {learnerName}</h2>
    <p className="text-sm text-muted">The school-based estimates above update automatically from recorded marks. Use this optional form only when official KNEC pathway outputs are available for this learner and term. Each value must be from 0 to 75. Leave all three blank and save to remove official values.</p>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="text-sm">Arts &amp; Sports Pathway<input className={inputClass + " mt-1"} inputMode="decimal" min="0" max="75" step="0.0001" value={artsSports} onChange={(event) => setArtsSports(event.target.value)} /></label>
      <label className="text-sm">Social Sciences Pathway<input className={inputClass + " mt-1"} inputMode="decimal" min="0" max="75" step="0.0001" value={socialSciences} onChange={(event) => setSocialSciences(event.target.value)} /></label>
      <label className="text-sm">STEM Pathway<input className={inputClass + " mt-1"} inputMode="decimal" min="0" max="75" step="0.0001" value={stem} onChange={(event) => setStem(event.target.value)} /></label>
    </div>
    <button className={btnGhost} type="submit" disabled={busy}>{busy ? "Saving…" : "Save pathway results"}</button>
  </form>;
}

function AttendanceEditor({
  ws, flash, refresh, beginActivity, learnerId, learnerName, yearId, termId, note,
}: {
  ws: Gate["ws"];
  flash: Gate["flash"];
  refresh: Gate["refresh"];
  beginActivity: Gate["beginActivity"];
  learnerId: string;
  learnerName: string;
  yearId: string;
  termId: string;
  note: { daysPresent: number | null; daysExpected: number | null; conduct: string; comment: string } | null;
}) {
  const [present, setPresent] = useState(note?.daysPresent == null ? "" : String(note.daysPresent));
  const [expected, setExpected] = useState(note?.daysExpected == null ? "" : String(note.daysExpected));
  const [conduct, setConduct] = useState(note?.conduct ?? "");
  const [comment, setComment] = useState(note?.comment ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <form className="no-print space-y-3 rounded-md border border-line bg-card p-4" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      const finishActivity = beginActivity?.("Report attendance and conduct are being saved…");
      try {
        await saveTermNote({ data: {
          learnerId, yearId, termId,
          daysPresent: present.trim() === "" ? null : Number(present),
          daysExpected: expected.trim() === "" ? null : Number(expected),
          conduct, comment,
        } });
        finishActivity?.("Report attendance and conduct saved.");
        await refresh();
        flash(ws.profile.showAttendance ? "Attendance and conduct saved. They show on this report card." : "Attendance and conduct saved. Turn on “Show attendance” in report layout to print them.");
      } catch (error) { finishActivity?.(); flash(errText(error), true); }
      finally { setBusy(false); }
    }}>
      <h2 className="font-serif text-xl text-navy">Attendance and conduct · {learnerName}</h2>
      <p className="text-sm text-muted">Saved for this year and term. Leave the boxes blank and save to remove them from the report. This is separate from the class-teacher initials already used after the remarks section.</p>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="text-sm">Days present<input className={inputClass + " mt-1"} inputMode="numeric" value={present} onChange={(event) => setPresent(event.target.value)} /></label>
        <label className="text-sm">Days expected<input className={inputClass + " mt-1"} inputMode="numeric" value={expected} onChange={(event) => setExpected(event.target.value)} /></label>
        <label className="text-sm">Conduct
          <select className={inputClass + " mt-1"} value={conduct} onChange={(event) => setConduct(event.target.value)}>
            <option value="">—</option>
            {["Excellent", "Very good", "Good", "Fair", "Needs support"].map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <label className="text-sm">Class teacher comment<input className={inputClass + " mt-1"} maxLength={180} value={comment} onChange={(event) => setComment(event.target.value)} /></label>
      </div>
      <button className={btnClass} type="submit" disabled={busy}>{busy ? "Saving…" : "Save attendance"}</button>
    </form>
  );
}
