import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Gate } from "@/components/school/gate";
import { btnGhost, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { logoDataUrl } from "@/lib/school/brand";
import { writeXlsxFromMatrix } from "@/lib/school/sheet";
import { downloadMeritListPdf, downloadSubjectLevelMeritListPdf, type MeritPdfAnalytics } from "@/lib/school/pdf";
import { analysisRankingScore, firstRankByScore, rankMeritRows, selectMeritExportRows, totalMarksForMode, totalSubjectPointsForMode, type AnalysisRankingMode } from "@/lib/school/analysis-merit-rows";
import { summarizeLearnersByLevel } from "@/lib/school/analysis-level-distribution";
import { PeriodBar } from "@/components/school/period-bar";
import { useSchoolPeriod } from "@/components/school/use-school-period";
import { ANALYSIS_EXPORT_SETTINGS_KEY, DEFAULT_ANALYSIS_EXPORT_SETTINGS, LEGACY_POINTS_OPTIONS_KEY, normalizeAnalysisExportSettings, type AnalysisExportFormat, type AnalysisExportSettings } from "@/lib/school/analysis-export-settings";
import { canActorAccess } from "@/lib/school/role-access";
import { bandFor, buildBoards, decorate, fmt, meanOf, periodMarks, sortByPerformance, type Decorated, learnersForYear } from "@/lib/school/model";
import { rankSubjectsByMean } from "@/lib/school/subject-position";
import { reportLevelColor } from "@/lib/school/report-card-presentation";
import { spreadsheetCsvCell } from "@/lib/school/csv";

// Screen-only pagination: downloads and printing always use the full
// ranked/download row sets, never the visible page slice below.
const ANALYSIS_PAGE_SIZE = 25;
function AnalysisPager({ label, total, page, onPage }: { label: string; total: number; page: number; onPage: (page: number) => void }) {
  const pageCount = Math.max(1, Math.ceil(total / ANALYSIS_PAGE_SIZE));
  if (total <= ANALYSIS_PAGE_SIZE) return null;
  const start = page * ANALYSIS_PAGE_SIZE + 1;
  const end = Math.min(total, start + ANALYSIS_PAGE_SIZE - 1);
  return (
    <div className="no-print mt-3 flex flex-wrap items-center gap-2 text-sm">
      <button type="button" className="rounded-md border border-line bg-card px-3 py-1.5 font-semibold disabled:opacity-50" disabled={page <= 0} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="text-muted">{label}: showing {start}–{end} of {total} · page {page + 1} of {pageCount}. Downloads and printing include all {total}.</span>
      <button type="button" className="rounded-md border border-line bg-card px-3 py-1.5 font-semibold disabled:opacity-50" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

function notifyDownloadReady() {
  window.dispatchEvent(new Event("mukuyu-download-ready"));
}

function readAnalysisExportSettings(): AnalysisExportSettings {
  try {
    const saved = window.localStorage.getItem(ANALYSIS_EXPORT_SETTINGS_KEY);
    if (saved) return normalizeAnalysisExportSettings(JSON.parse(saved));
    const legacy = window.localStorage.getItem(LEGACY_POINTS_OPTIONS_KEY);
    if (legacy) return normalizeAnalysisExportSettings({ ...DEFAULT_ANALYSIS_EXPORT_SETTINGS, ...JSON.parse(legacy) });
  } catch { /* Use safe defaults when saved browser data is missing or malformed. */ }
  return { ...DEFAULT_ANALYSIS_EXPORT_SETTINGS };
}

const ANALYSIS_EXPORT_FORMATS: Array<{ value: AnalysisExportFormat; label: string }> = [
  { value: "points-pdf", label: "General Merit List · PDF" },
  { value: "points-only-pdf", label: "Points Merit List · PDF" },
  { value: "merit-pdf", label: "Merit list · PDF" },
  { value: "subject-levels-pdf", label: "Subject levels · PDF" },
  { value: "merit-excel", label: "Merit list · Excel" },
  { value: "merit-csv", label: "Merit list · CSV" },
];

const ANALYSIS_VIEW_SETTINGS_KEY = "mukuyu.analysis.view.settings";

function readAnalysisViewSettings(): { mode?: string; rankingMode?: AnalysisRankingMode } {
  try {
    const saved = JSON.parse(window.localStorage.getItem(ANALYSIS_VIEW_SETTINGS_KEY) ?? "null") as { mode?: unknown; rankingMode?: unknown } | null;
    return {
      mode: typeof saved?.mode === "string" ? saved.mode : undefined,
      rankingMode: saved?.rankingMode === "points" ? "points" : saved?.rankingMode === "marks" ? "marks" : undefined,
    };
  } catch {
    return {};
  }
}

export function AnalysisView({ ws, flash }: Gate) {
  const canDownload = canActorAccess(ws.roleAccess, ws.me, "analysis", "download");
  const subjects = [...ws.subjects].sort((a, b) => a.sort - b.sort);
  const bandCodes = ws.bands.map((band) => band.code);
  const allExams = [...ws.exams].sort((a, b) => a.sort - b.sort);
  const period = useSchoolPeriod(ws);
  const configuredAssessments = ws.termAssessments.filter((item) => item.yearId === period.yearId && item.termId === period.termId);
  const activeExamIds = configuredAssessments.length ? new Set(configuredAssessments.filter((item) => item.active).map((item) => item.examId)) : null;
  const exams = allExams.filter((exam) => !activeExamIds || activeExamIds.has(exam.id));
  const [gradeId, setGradeId] = useState(ws.grades[1]?.id ?? ws.grades[0]?.id ?? "");
  const [streamId, setStreamId] = useState("");
  const [mode, setMode] = useState(() => readAnalysisViewSettings().mode ?? exams[0]?.id ?? "avg");
  const currentMode = mode === "avg" || exams.some((exam) => exam.id === mode) ? mode : exams[0]?.id ?? "avg";
  useEffect(() => {
    if (mode !== currentMode) setMode(currentMode);
  }, [mode, currentMode]);
  const [learnerSearch, setLearnerSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState("all");
  const [rankSort, setRankSort] = useState<"performance" | "name" | "roll">("performance");
  const [rankingMode, setRankingMode] = useState<AnalysisRankingMode>(() => readAnalysisViewSettings().rankingMode ?? "marks");
  const [viewSettingsSaved, setViewSettingsSaved] = useState(false);
  const [showAdmission, setShowAdmission] = useState(true);
  const grade = ws.grades.find((item) => item.id === gradeId);
  const yearLearners = useMemo(() => learnersForYear(ws, period.yearId), [ws, period.yearId]);
  const gradeIds = useMemo(() => new Set(yearLearners.filter((learner) => learner.gradeId === gradeId).map((learner) => learner.id)), [yearLearners, gradeId]);
  const learners = useMemo(() => yearLearners.filter((learner) => learner.gradeId === gradeId && (!streamId || learner.streamId === streamId)), [yearLearners, gradeId, streamId]);
  const marksForGrade = period.marks.filter((mark) => gradeIds.has(mark.learnerId) && (!mark.gradeId || mark.gradeId === gradeId));
  const decorated = useMemo(() => sortByPerformance(decorate(buildBoards(learners, marksForGrade, subjects, exams, ws.bands), ws.streams, exams)), [learners, marksForGrade, subjects, exams, ws.bands, ws.streams]);

  function valueOf(row: Decorated) {
    if (currentMode === "avg") return row.avgMean;
    return row.means[currentMode];
  }
  const subjectPointsForMode = (row: Decorated) => totalSubjectPointsForMode(row, currentMode, (score) => bandFor(score, ws.bands));
  const rankingScoreOf = (row: Decorated) => analysisRankingScore(row, currentMode, rankingMode, (score) => bandFor(score, ws.bands));
  const rankedAll = rankMeritRows(decorated, rankingScoreOf);
  const ranked = rankedAll.filter((row) => {
    const query = learnerSearch.trim().toLocaleLowerCase();
    const matchesSearch = !query || [row.learner.fullName, row.learner.admissionNumber ?? "", String(row.learner.roll)].some((value) => value.toLocaleLowerCase().includes(query));
    return matchesSearch && (levelFilter === "all" || (row.level ?? "Unassigned") === levelFilter);
  }).sort((a, b) => rankSort === "name" ? a.learner.fullName.localeCompare(b.learner.fullName) : rankSort === "roll" ? a.learner.roll - b.learner.roll : (rankingScoreOf(b) ?? -1) - (rankingScoreOf(a) ?? -1));
  const rankByScore = firstRankByScore(rankedAll, rankingScoreOf);
  const rankOf = (row: Decorated) => {
    const score = rankingScoreOf(row);
    return score == null ? "—" : String(rankByScore.get(score) ?? "—");
  };
  const rankingMean = meanOf(rankedAll.map(rankingScoreOf));
  const rankingLabel = rankingMode === "marks" ? "Total marks" : "Total subject points";
  const topScoringLearner = rankedAll.find((row) => valueOf(row) != null);
  const classMean = meanOf(rankedAll.map(valueOf));
  const subjectChart = subjects.map((subject) => {
    const scores = decorated.flatMap((row) => {
      const cell = row.cells.find((item) => item.subjectId === subject.id);
      const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
      return score == null ? [] : [score];
    });
    const rawMean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    return { name: subject.shortName, fullName: subject.name, mean: rawMean == null ? 0 : Math.round(rawMean * 10) / 10, rawMean };
  });
  const subjectPositions = rankSubjectsByMean(subjectChart.map((subject) => ({ name: subject.fullName, mean: subject.rawMean })));
  const streams = ws.streams.filter((stream) => stream.gradeId === gradeId);
  const streamCompare = streams.map((stream) => {
    const group = decorate(buildBoards(yearLearners.filter((learner) => learner.gradeId === gradeId && learner.streamId === stream.id), marksForGrade.filter((mark) => yearLearners.some((learner) => learner.id === mark.learnerId && learner.streamId === stream.id)), subjects, exams, ws.bands), ws.streams, exams);
    const mean = meanOf(group.map((row) => (currentMode === "avg" ? row.avgMean : row.means[currentMode])));
    const streamLeader = [...group].sort((a, b) => ((currentMode === "avg" ? b.avgMean : b.means[currentMode]) ?? -1) - ((currentMode === "avg" ? a.avgMean : a.means[currentMode]) ?? -1))[0];
    return { name: stream.name, mean: mean ?? 0, meanLabel: fmt(mean), learnerCount: group.length, topLearner: streamLeader?.learner.fullName ?? "—" };
  });
  const pointsRanked = [...rankedAll].sort((a, b) => (subjectPointsForMode(b) ?? -1) - (subjectPointsForMode(a) ?? -1) || a.learner.fullName.localeCompare(b.learner.fullName));
  const bestStream = [...streamCompare].sort((a, b) => b.mean - a.mean)[0];
  const girls = meanOf(rankedAll.filter((row) => row.learner.gender === "FEMALE").map(valueOf));
  const boys = meanOf(rankedAll.filter((row) => row.learner.gender === "MALE").map(valueOf));

  function saveViewSettings() {
    try {
      window.localStorage.setItem(ANALYSIS_VIEW_SETTINGS_KEY, JSON.stringify({ mode: currentMode, rankingMode }));
      setViewSettingsSaved(true);
      window.setTimeout(() => setViewSettingsSaved(false), 2500);
    } catch {
      setViewSettingsSaved(false);
    }
  }

  const meritTitle = `CLASS ANALYSIS / MERIT LIST — ${grade?.name ?? "Class"}${streamId ? ` · ${ws.streams.find((item) => item.id === streamId)?.name ?? ""}` : " · All streams"}`;
  const meritAssessment = currentMode === "avg" ? "AVERAGE OF CATS" : exams.find((exam) => exam.id === currentMode)?.name ?? currentMode.toUpperCase();
  const meritPeriod = `${ws.terms.find((item) => item.id === period.termId)?.name ?? ws.profile.termName} · ${ws.years.find((item) => item.id === period.yearId)?.name ?? ws.profile.academicYear} · ${meritAssessment}`;
  const [pdfBusy, setPdfBusy] = useState(false);
  const [exportSettingsDraft, setExportSettingsDraft] = useState<AnalysisExportSettings>(readAnalysisExportSettings);
  const [exportSettings, setExportSettings] = useState<AnalysisExportSettings>(readAnalysisExportSettings);
  const [exportSettingsSaved, setExportSettingsSaved] = useState(false);
  const [exportTab, setExportTab] = useState<"selections" | "preview" | "download">("selections");
  const [previewPage, setPreviewPage] = useState(0);
  const [rankedPage, setRankedPage] = useState(0);
  // Duplicated analytics/charts (preview copy + main copy) start collapsed
  // so neither mounts its charts/cards until asked for.
  const [showPreviewAnalytics, setShowPreviewAnalytics] = useState(false);
  const [showMainAnalytics, setShowMainAnalytics] = useState(false);
  const [showCharts, setShowCharts] = useState(false);
  const [printAll, setPrintAll] = useState(false);
  useEffect(() => { setPreviewPage(0); setRankedPage(0); }, [gradeId, streamId, currentMode, learnerSearch, levelFilter, rankSort, rankingMode, exportSettings.format, period.yearId, period.termId]);
  useEffect(() => {
    const expand = () => flushSync(() => setPrintAll(true));
    const collapse = () => setPrintAll(false);
    window.addEventListener("beforeprint", expand);
    window.addEventListener("afterprint", collapse);
    return () => { window.removeEventListener("beforeprint", expand); window.removeEventListener("afterprint", collapse); };
  }, []);

  function download() {
    if (!canDownload) return;
    const header = ["Position", "Roll", "Admission Number", "Name", "Gender", "Stream", ...subjects.map((subject) => subject.shortName), "Mean", "Total Points", "Total Marks", "Level"];
    const lines = downloadRows.map((row) => {
      const stream = ws.streams.find((item) => item.id === row.learner.streamId)?.name ?? "";
      const scores = subjects.map((subject) => {
        const cell = row.cells.find((item) => item.subjectId === subject.id);
        const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
        return score == null ? "" : score.toFixed(2);
      });
      return [downloadRankOf(row), row.learner.roll, row.learner.admissionNumber ?? "", row.learner.fullName, row.learner.gender, stream, ...scores, valueOf(row)?.toFixed(2) ?? "", subjectPointsForMode(row) ?? "", totalMarksForMode(row, currentMode) ?? "", row.level ?? ""].map(spreadsheetCsvCell).join(",");
    });
    // Keep the learner table rectangular: the header is first and each learner is one complete CSV row.
    const metadata = [["School", ws.profile.name], ["Report", meritTitle], ["Period", meritPeriod]].map((row) => row.map(spreadsheetCsvCell).join(","));
    const streamLines = ["", ["STREAM PERFORMANCE SUMMARY", "", "", ""].map(spreadsheetCsvCell).join(","), ["Stream", "Learners", "Mean", "Top learner"].map(spreadsheetCsvCell).join(","), ...downloadStreamSummary.map((item) => [item.name, item.learnerCount, item.meanLabel, item.topLearner].map(spreadsheetCsvCell).join(","))];
    const blob = new Blob(["\uFEFF" + [header.map(spreadsheetCsvCell).join(","), ...lines, ...metadata, ...streamLines].join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${grade?.name ?? "class"}-${currentMode}-merit.csv`;
    link.click();
    notifyDownloadReady();
    URL.revokeObjectURL(link.href);
    flash(`Analysis merit list downloaded with ${downloadRows.length} learners, ${exportSettings.includeUnmarked ? "including" : "excluding"} those without marks.`);
  }

  const termBook = ws.terms.map((term) => {
    const marks = periodMarks(ws.marks, period.yearId, term.id).filter((mark) => gradeIds.has(mark.learnerId) && (!mark.gradeId || mark.gradeId === gradeId));
    const mean = meanOf(buildBoards(learners, marks, subjects, exams, ws.bands).map((row) => row.avgMean));
    return { term, mean };
  });
  const possibleMarks = rankedAll.length * subjects.length * exams.length;
  const enteredMarks = rankedAll.reduce((sum, row) => sum + row.cells.reduce((cellSum, cell) => cellSum + exams.filter((exam) => cell.byExam[exam.id] != null).length, 0), 0);
  const coverage = possibleMarks ? Math.round((enteredMarks / possibleMarks) * 100) : 0;
  const atRisk = rankedAll.filter((row) => row.avgMean != null && row.avgMean < 50);
  const unscored = rankedAll.filter((row) => row.avgMean == null);
  const highAchievers = rankedAll.filter((row) => row.avgMean != null && row.avgMean >= 80);
  const subjectRanked = [...subjectChart].sort((a, b) => b.mean - a.mean);
  const strongestSubject = subjectRanked[0];
  const supportSubject = subjectRanked.filter((item) => item.mean > 0).at(-1);
  const scoreValues = rankedAll.map((row) => row.avgMean).filter((value): value is number => value != null);
  const scoreSpread = scoreValues.length ? Math.max(...scoreValues) - Math.min(...scoreValues) : 0;
  const sortedScores = [...scoreValues].sort((a, b) => a - b);
  const medianScore = sortedScores.length ? (sortedScores.length % 2 ? sortedScores[Math.floor(sortedScores.length / 2)] : (sortedScores[sortedScores.length / 2 - 1] + sortedScores[sortedScores.length / 2]) / 2) : null;
  const passCount = scoreValues.filter((score) => score >= 50).length;
  const passRate = scoreValues.length ? Math.round((passCount / scoreValues.length) * 100) : null;
  const subjectCoverage = subjects.length && rankedAll.length ? Math.round((rankedAll.reduce((sum, row) => sum + row.cells.filter((cell) => cell.avg != null).length, 0) / (subjects.length * rankedAll.length)) * 100) : 0;
  const subjectMeansAvailable = subjectChart.filter((item) => item.mean > 0);
  const subjectMeanSpread = subjectMeansAvailable.length > 1 ? Math.max(...subjectMeansAvailable.map((item) => item.mean)) - Math.min(...subjectMeansAvailable.map((item) => item.mean)) : 0;
  const learnersBelowClassMean = classMean == null ? 0 : scoreValues.filter((score) => score < classMean).length;
  const examMeans = exams.map((exam) => ({ name: exam.name, mean: meanOf(rankedAll.map((row) => row.means[exam.id])) }));
  const bestExam = [...examMeans].filter((item) => item.mean != null).sort((a, b) => (b.mean ?? 0) - (a.mean ?? 0))[0];
  const catDelta = examMeans.length > 1 && examMeans[0].mean != null && examMeans[1].mean != null ? examMeans[1].mean - examMeans[0].mean : null;
  const streamGap = streamCompare.length > 1 ? Math.max(...streamCompare.map((row) => row.mean)) - Math.min(...streamCompare.map((row) => row.mean)) : 0;
  const scoreBands = [
    { label: "Below 40", count: rankedAll.filter((row) => row.avgMean != null && row.avgMean < 40).length },
    { label: "40–59", count: rankedAll.filter((row) => row.avgMean != null && row.avgMean >= 40 && row.avgMean < 60).length },
    { label: "60–79", count: rankedAll.filter((row) => row.avgMean != null && row.avgMean >= 60 && row.avgMean < 80).length },
    { label: "80+", count: highAchievers.length },
  ];
  const trend = termBook.map((item) => `${item.term.name}: ${fmt(item.mean)}`).join(" · ");
  const bestRows = (items: Decorated[]) => {
    const valid = items.map((row) => ({ row, score: valueOf(row) })).filter((item): item is { row: Decorated; score: number } => item.score != null);
    const topScore = valid.length ? Math.max(...valid.map((item) => item.score)) : null;
    return topScore == null ? [] : valid.filter((item) => item.score === topScore).map((item) => item.row);
  };
  const bestBoyNorth = bestRows(rankedAll.filter((row) => row.learner.gender === "MALE" && /north/i.test(ws.streams.find((stream) => stream.id === row.learner.streamId)?.name ?? "")));
  const bestBoySouth = bestRows(rankedAll.filter((row) => row.learner.gender === "MALE" && /south/i.test(ws.streams.find((stream) => stream.id === row.learner.streamId)?.name ?? "")));
  const bestGirlNorth = bestRows(rankedAll.filter((row) => row.learner.gender === "FEMALE" && /north/i.test(ws.streams.find((stream) => stream.id === row.learner.streamId)?.name ?? "")));
  const bestGirlSouth = bestRows(rankedAll.filter((row) => row.learner.gender === "FEMALE" && /south/i.test(ws.streams.find((stream) => stream.id === row.learner.streamId)?.name ?? "")));
  const bestBoysOverall = bestRows(rankedAll.filter((row) => row.learner.gender === "MALE"));
  const bestGirlsOverall = bestRows(rankedAll.filter((row) => row.learner.gender === "FEMALE"));
  const bestOverall = bestRows(rankedAll);
  const bestBySubject = subjects.map((subject) => {
    const candidates = rankedAll.map((row) => ({ row, score: row.cells.find((cell) => cell.subjectId === subject.id)?.avg ?? null })).filter((item): item is { row: Decorated; score: number } => item.score != null);
    const high = candidates.length ? Math.max(...candidates.map((item) => item.score)) : null;
    return { subject, rows: high == null ? [] : candidates.filter((item) => item.score === high).map((item) => item.row), score: high };
  });
  const names = (rows: Decorated[]) => rows.map((row) => row.learner.fullName).join(", ") || "—";
  const leaderScoreDetail = (rows: Decorated[]) => rows.length ? `Score ${fmt(valueOf(rows[0]))}` : "No recorded score";
  const advancedInsights = [
    { label: "Marks coverage", value: `${coverage}%`, detail: `${enteredMarks} of ${possibleMarks} expected score cells entered` },
    { label: "Learners at risk", value: String(atRisk.length), detail: "Mean below 50; review support needs" },
    { label: "High achievers", value: String(highAchievers.length), detail: "Mean of 80 or above" },
    { label: "No recorded marks", value: String(unscored.length), detail: "No scored subjects in this period" },
    { label: "Strongest subject", value: strongestSubject?.name ?? "—", detail: strongestSubject ? `Mean ${fmt(strongestSubject.mean)}` : "No scores yet" },
    { label: "Priority subject", value: supportSubject?.name ?? "—", detail: supportSubject ? `Mean ${fmt(supportSubject.mean)}; consider intervention` : "No scores yet" },
    { label: "Score spread", value: fmt(scoreSpread), detail: "Difference between highest and lowest learner mean" },
    { label: "Stream performance gap", value: fmt(streamGap), detail: "Difference between highest and lowest stream means" },
    { label: "CAT improvement", value: catDelta == null ? "—" : `${catDelta > 0 ? "+" : ""}${fmt(catDelta)}`, detail: examMeans.length > 1 ? `${examMeans[0].name} compared with ${examMeans[1].name}` : "Add another CAT to compare" },
    { label: "Female / male mean", value: `${fmt(girls)} / ${fmt(boys)}`, detail: girls != null && boys != null ? `Difference ${fmt(girls - boys)}` : "Not enough gender-separated scores" },
    { label: "Class average", value: fmt(classMean), detail: `${rankedAll.length} learners in the selected grade/stream` },
    { label: "Top learner", value: topScoringLearner?.learner.fullName ?? "—", detail: topScoringLearner ? `Mean ${fmt(valueOf(topScoringLearner))}` : "No recorded marks" },
    { label: "Median learner score", value: fmt(medianScore), detail: "Middle score after ordering learner averages" },
    { label: "Pass rate", value: passRate == null ? "—" : `${passRate}%`, detail: `${passCount} of ${scoreValues.length} scored learners at 50 or above` },
    { label: "Subject mark coverage", value: `${subjectCoverage}%`, detail: "Learner-subject averages recorded in the selected class" },
    { label: "Subject mean spread", value: fmt(subjectMeanSpread), detail: "Difference between strongest and weakest subject means" },
    { label: "Below class mean", value: String(learnersBelowClassMean), detail: "Learners whose average is below the class mean" },
    { label: "Strongest assessment", value: bestExam?.name ?? "—", detail: bestExam ? `Mean ${fmt(bestExam.mean)}` : "No assessment means available" },
  ];
  const buildCompleteAnalytics = (): MeritPdfAnalytics => {
    const scopedScores = downloadRows.map((row) => row.avgMean).filter((value): value is number => value != null);
    const scopedPassCount = scopedScores.filter((score) => score >= 50).length;
    const scopedPassRate = scopedScores.length ? Math.round((scopedPassCount / scopedScores.length) * 100) : null;
    const scopedStreamGap = downloadStreamSummary.length > 1 ? Math.max(...downloadStreamSummary.map((row) => row.mean)) - Math.min(...downloadStreamSummary.map((row) => row.mean)) : 0;
    const scopedSubjectCoverage = subjects.length && downloadRows.length
      ? Math.round((downloadRows.reduce((sum, row) => sum + row.cells.filter((cell) => cell.avg != null).length, 0) / (subjects.length * downloadRows.length)) * 100)
      : 0;
    const pointSubjectMeans = subjects.map((subject) => {
      const values = downloadRows.flatMap((row) => {
        const cell = row.cells.find((item) => item.subjectId === subject.id);
        const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
        const points = score == null ? null : bandFor(score, ws.bands)?.points ?? null;
        return points == null ? [] : [points];
      });
      return { name: subject.name, mean: meanOf(values) };
    });
    const subjectPositionsWithBothMeans = subjectPositions.map((item) => ({
      ...item,
      meanMarks: item.mean,
      meanPoints: pointSubjectMeans.find((subject) => subject.name === item.name)?.mean ?? null,
      subjectLevel: item.mean == null ? null : bandFor(item.mean, ws.bands)?.code ?? null,
    }));
    return {
      levelDistribution: downloadLevelDistribution,
      summary: [
        { label: "Class mean", value: fmt(classMean) },
        { label: "Learners in selected roster", value: String(downloadRows.length) },
        { label: "Learners with marks", value: String(downloadRows.length - downloadUnscored.length) },
        { label: "Learners without marks", value: String(downloadUnscored.length) },
        { label: "Top learner", value: names(bestOverall) },
        { label: "Best boy — North", value: names(bestBoyNorth) },
        { label: "Best boy — South", value: names(bestBoySouth) },
        { label: "Best boy overall", value: names(bestBoysOverall) },
        { label: "Best girl — North", value: names(bestGirlNorth) },
        { label: "Best girl — South", value: names(bestGirlSouth) },
        { label: "Best girl overall", value: names(bestGirlsOverall) },
        { label: "Best student overall", value: names(bestOverall) },
        { label: "Top stream", value: [...downloadStreamSummary].sort((a, b) => b.mean - a.mean)[0]?.name ?? "—" },
        { label: "Girls / boys", value: `${fmt(girls)} / ${fmt(boys)}` },
        { label: "Pass rate", value: scopedPassRate == null ? "—" : `${scopedPassRate}%` },
        { label: "Marks coverage", value: `${downloadCoverage}%` },
      ],
      subjectMeans: subjectChart,
      subjectPositions: subjectPositionsWithBothMeans,
      streamMeans: downloadStreamSummary,
      scoreBands,
      insights: [
        { label: "Marks coverage", value: `${downloadCoverage}%`, detail: `${downloadEnteredMarks} of ${downloadPossibleMarks} expected score cells entered for this export roster` },
        { label: "Learners at risk", value: String(downloadAtRisk.length), detail: "Mean below 50; review support needs" },
        { label: "High achievers", value: String(downloadHighAchievers.length), detail: "Mean of 80 or above" },
        { label: "No recorded marks", value: String(downloadUnscored.length), detail: "No recorded marks in the selected term and active assessments" },
        { label: "Strongest subject", value: strongestSubject?.name ?? "—", detail: strongestSubject ? `Mean ${fmt(strongestSubject.mean)}` : "No scores yet" },
        { label: "Priority subject", value: supportSubject?.name ?? "—", detail: supportSubject ? `Mean ${fmt(supportSubject.mean)}; consider intervention` : "No scores yet" },
        { label: "Score spread", value: fmt(scoreSpread), detail: "Difference between highest and lowest learner mean" },
        { label: "Stream performance gap", value: fmt(scopedStreamGap), detail: "Difference between highest and lowest stream means in this export roster" },
        { label: "CAT improvement", value: catDelta == null ? "—" : `${catDelta > 0 ? "+" : ""}${fmt(catDelta)}`, detail: examMeans.length > 1 ? `${examMeans[0].name} compared with ${examMeans[1].name}` : "Add another CAT to compare" },
        { label: "Female / male mean", value: `${fmt(girls)} / ${fmt(boys)}`, detail: girls != null && boys != null ? `Difference ${fmt(girls - boys)}` : "Not enough gender-separated scores" },
        { label: "Median learner score", value: fmt(medianScore), detail: "Middle score after ordering learner averages" },
        { label: "Below class mean", value: String(learnersBelowClassMean), detail: "Scored learners below the selected class mean" },
        { label: "Pass rate", value: scopedPassRate == null ? "—" : `${scopedPassRate}%`, detail: `${scopedPassCount} of ${scopedScores.length} learners with marks at 50 or above` },
        { label: "Subject marks coverage", value: `${scopedSubjectCoverage}%`, detail: "Share of learners with a mean recorded for each subject" },
        { label: "Subject mean spread", value: fmt(subjectMeanSpread), detail: "Difference between strongest and lowest scored subject means" },
        { label: "Best assessment", value: bestExam?.name ?? "—", detail: bestExam ? `Class mean ${fmt(bestExam.mean)}` : "No scored assessments" },
        { label: "Best boy — North", value: names(bestBoyNorth), detail: leaderScoreDetail(bestBoyNorth) },
        { label: "Best boy — South", value: names(bestBoySouth), detail: leaderScoreDetail(bestBoySouth) },
        { label: "Best boy overall", value: names(bestBoysOverall), detail: leaderScoreDetail(bestBoysOverall) },
        { label: "Best girl — North", value: names(bestGirlNorth), detail: leaderScoreDetail(bestGirlNorth) },
        { label: "Best girl — South", value: names(bestGirlSouth), detail: leaderScoreDetail(bestGirlSouth) },
        { label: "Best girl overall", value: names(bestGirlsOverall), detail: leaderScoreDetail(bestGirlsOverall) },
        { label: "Best student overall", value: names(bestOverall), detail: leaderScoreDetail(bestOverall) },
        ...bestBySubject.map((item) => ({ label: `Best ${item.subject.name}`, value: names(item.rows), detail: item.score == null ? "No recorded subject scores" : `Score ${fmt(item.score)}` })),
        { label: "Class average", value: fmt(classMean), detail: `${downloadRows.length} learners in the selected grade/stream export roster` },
      ],
      trend,
      review: downloadAtRisk.map((row) => `${row.learner.fullName} (${fmt(row.avgMean)})`).join(" · "),
    };
  };
  const buildPointsAnalytics = (): MeritPdfAnalytics => {
    const analytics = buildCompleteAnalytics();
    const averagePoints = meanOf(downloadPointsRanked.map(subjectPointsForMode));
    const lowestPoints = downloadScoredPointsRanked.length ? subjectPointsForMode(downloadScoredPointsRanked.at(-1)!) : null;
    const topPoints = downloadScoredPointsRanked.length ? subjectPointsForMode(downloadScoredPointsRanked[0]) : null;
    const topPointRows = topPoints == null ? [] : downloadScoredPointsRanked.filter((row) => subjectPointsForMode(row) === topPoints);
    const withoutPoints = downloadPointsRanked.filter((row) => subjectPointsForMode(row) == null);
    const pointSubjectMeans = subjects.map((subject) => {
      const values = downloadPointsRanked.flatMap((row) => {
        const cell = row.cells.find((item) => item.subjectId === subject.id);
        const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
        const points = score == null ? null : bandFor(score, ws.bands)?.points ?? null;
        return points == null ? [] : [points];
      });
      return { name: subject.shortName, mean: meanOf(values) ?? 0 };
    });
    const markSubjectMeans = subjects.map((subject) => {
      const values = downloadPointsRanked.flatMap((row) => {
        const cell = row.cells.find((item) => item.subjectId === subject.id);
        const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
        return score == null ? [] : [score];
      });
      return { name: subject.shortName, mean: meanOf(values) };
    });
    const pointSubjectPositions = rankSubjectsByMean(subjects.map((subject) => {
      const values = downloadPointsRanked.flatMap((row) => {
        const cell = row.cells.find((item) => item.subjectId === subject.id);
        const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
        const points = score == null ? null : bandFor(score, ws.bands)?.points ?? null;
        return points == null ? [] : [points];
      });
      return { name: subject.shortName, mean: meanOf(values) };
    }));
    const pointSubjectPositionsWithBothMeans = pointSubjectPositions.map((item) => ({
      ...item,
      meanMarks: markSubjectMeans.find((subject) => subject.name === item.name)?.mean ?? null,
      meanPoints: item.mean,
      subjectLevel: (() => {
        const meanMarks = markSubjectMeans.find((subject) => subject.name === item.name)?.mean ?? null;
        return meanMarks == null ? null : bandFor(meanMarks, ws.bands)?.code ?? null;
      })(),
    }));
    return {
      ...analytics,
      subjectMeans: pointSubjectMeans,
      subjectPositions: pointSubjectPositionsWithBothMeans,
      subjectMeanMax: Math.max(1, ...pointSubjectMeans.map((item) => item.mean)),
      streamMeans: downloadPointsStreamSummary,
      streamMeanMax: Math.max(1, ...downloadPointsStreamSummary.map((item) => item.mean)),
      summary: [
        ...analytics.summary,
        { label: "Average total points", value: averagePoints == null ? "—" : fmt(averagePoints, 0) },
        { label: "Highest total points", value: topPoints == null ? "—" : String(topPoints) },
        { label: "Top points learner", value: names(topPointRows) },
      ],
      insights: [
        ...analytics.insights,
        { label: "Average total points", value: averagePoints == null ? "—" : fmt(averagePoints, 0), detail: "Total of the points awarded for each recorded subject level" },
        { label: "Top points learner", value: names(topPointRows), detail: topPoints == null ? "No recorded points" : `Total points ${topPoints}` },
        { label: "Highest level points", value: topPointRows[0]?.levelPoints == null ? "—" : String(topPointRows[0].levelPoints), detail: "Overall band points for the highest points learner" },
        { label: "Learners without points", value: String(withoutPoints.length), detail: "No recorded subject levels available for points ranking" },
        { label: "Points range", value: lowestPoints == null || topPoints == null ? "—" : `${lowestPoints}–${topPoints}`, detail: "Lowest to highest recorded total points" },
      ],
      review: [
        ...downloadAtRisk.map((row) => `${row.learner.fullName} (${fmt(row.avgMean)})`),
        ...withoutPoints.map((row) => `${row.learner.fullName} (no points)`),
      ].join(" · "),
    };
  };
  const downloadRows = selectMeritExportRows(rankedAll, exportSettings.includeUnmarked);
  const downloadLevelDistribution = summarizeLearnersByLevel(downloadRows.map((row) => ({ level: row.level, gender: row.learner.gender })));
  const downloadRankByScore = firstRankByScore(downloadRows, rankingScoreOf);
  const downloadRankOf = (row: Decorated) => {
    const score = rankingScoreOf(row);
    return score == null ? "—" : String(downloadRankByScore.get(score) ?? "—");
  };
  const downloadStreamSummary = streams.map((stream) => {
    const group = downloadRows.filter((row) => row.learner.streamId === stream.id);
    const mean = meanOf(group.map(valueOf));
    const leader = [...group].filter((row) => valueOf(row) != null).sort((a, b) => (valueOf(b) ?? -1) - (valueOf(a) ?? -1))[0];
    return { name: stream.name, meanLabel: fmt(mean), mean: mean ?? 0, learnerCount: group.length, topLearner: leader ? names([leader]) : "—" };
  }).filter((item) => item.learnerCount > 0);
  const downloadPointsRanked = selectMeritExportRows(pointsRanked, exportSettings.includeUnmarked);
  const downloadScoredPointsRanked = downloadPointsRanked.filter((row) => subjectPointsForMode(row) != null);
  const downloadPointsStreamSummary = streams.map((stream) => {
    const group = downloadPointsRanked.filter((row) => row.learner.streamId === stream.id);
    const scored = group.filter((row) => subjectPointsForMode(row) != null);
    const mean = meanOf(group.map(subjectPointsForMode));
    const leader = [...scored].sort((a, b) => (subjectPointsForMode(b) ?? -1) - (subjectPointsForMode(a) ?? -1))[0];
    return { name: stream.name, mean: mean ?? 0, meanLabel: fmt(mean, 0), learnerCount: group.length, topLearner: leader?.learner.fullName ?? "—" };
  }).filter((item) => item.learnerCount > 0);
  const pointExportRows = exportTab === "preview" && exportSettings.format === "points-pdf" ? downloadRows.map((row) => ({
    position: downloadRankOf(row),
    roll: row.learner.roll,
    admission: row.learner.admissionNumber ?? "",
    name: row.learner.fullName,
    stream: ws.streams.find((item) => item.id === row.learner.streamId)?.name ?? "",
    scores: subjects.map((subject) => {
      const cell = row.cells.find((item) => item.subjectId === subject.id);
      const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
      if (score == null) return "—";
      const parts = [String(Number(score.toFixed(0)))];
      const subjectPoints = score == null ? null : bandFor(score, ws.bands)?.points ?? null;
      if (exportSettings.includeSubjectLevels) parts.push(bandFor(score, ws.bands)?.code ?? "—");
      if (exportSettings.includeSubjectPoints) parts.push(`${subjectPoints ?? "—"}p`);
      return parts.join("·");
    }),
    mean: subjectPointsForMode(row) == null ? "—" : String(subjectPointsForMode(row)),
    totalPoints: subjectPointsForMode(row) == null ? "—" : String(subjectPointsForMode(row)),
    totalMarks: fmt(totalMarksForMode(row, currentMode), 0),
    level: `${row.level ?? "—"} · ${row.levelPoints ?? "—"} pts`,
  })) : [];
  const pointsOnlyExportRows = exportTab === "preview" && exportSettings.format === "points-only-pdf" ? downloadRows.map((row) => ({
    position: downloadRankOf(row),
    roll: row.learner.roll,
    admission: row.learner.admissionNumber ?? "",
    name: row.learner.fullName,
    stream: ws.streams.find((item) => item.id === row.learner.streamId)?.name ?? "",
    scores: subjects.map((subject) => {
      const cell = row.cells.find((item) => item.subjectId === subject.id);
      const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
      const subjectPoints = score == null ? null : bandFor(score, ws.bands)?.points ?? null;
      return score == null ? "—" : `${Number(score.toFixed(0))}·${subjectPoints ?? "—"}p`;
    }),
    mean: subjectPointsForMode(row) == null ? "—" : String(subjectPointsForMode(row)),
    totalPoints: subjectPointsForMode(row) == null ? "—" : String(subjectPointsForMode(row)),
    totalMarks: fmt(totalMarksForMode(row, currentMode), 0),
    level: "",
  })) : [];
  const downloadPossibleMarks = downloadRows.length * subjects.length * exams.length;
  const downloadEnteredMarks = downloadRows.reduce((sum, row) => sum + row.cells.reduce((cellSum, cell) => cellSum + exams.filter((exam) => cell.byExam[exam.id] != null).length, 0), 0);
  const downloadCoverage = downloadPossibleMarks ? Math.round((downloadEnteredMarks / downloadPossibleMarks) * 100) : 0;
  const downloadAtRisk = downloadRows.filter((row) => row.avgMean != null && row.avgMean < 50);
  const downloadUnscored = downloadRows.filter((row) => row.avgMean == null);
  const downloadHighAchievers = downloadRows.filter((row) => row.avgMean != null && row.avgMean >= 80);
  const analysisPreviewRows = exportTab === "preview" && exportSettings.format !== "points-pdf" && exportSettings.format !== "points-only-pdf" ? downloadRows.map((row) => ({
    position: downloadRankOf(row),
    roll: row.learner.roll,
    admission: row.learner.admissionNumber ?? "",
    name: row.learner.fullName,
    stream: ws.streams.find((item) => item.id === row.learner.streamId)?.name ?? "",
    scores: subjects.map((subject) => {
      const cell = row.cells.find((item) => item.subjectId === subject.id);
      const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
      if (score == null) return "—";
      const scoreLabel = currentMode === "avg" ? score.toFixed(0) : String(score);
      return exportSettings.format === "subject-levels-pdf" ? `${scoreLabel} · ${bandFor(score, ws.bands)?.code ?? "—"}` : scoreLabel;
    }),
    mean: fmt(valueOf(row)),
    totalPoints: subjectPointsForMode(row) == null ? "—" : String(subjectPointsForMode(row)),
    totalMarks: fmt(totalMarksForMode(row, currentMode), 0),
    level: row.level ?? "—",
  })) : [];
  const previewIsPoints = exportSettings.format === "points-pdf" || exportSettings.format === "points-only-pdf";
  const previewIsPointsOnly = exportSettings.format === "points-only-pdf";
  const previewRows = exportSettings.format === "points-pdf" ? pointExportRows : previewIsPointsOnly ? pointsOnlyExportRows : analysisPreviewRows;
  const exportFormatLabel = ANALYSIS_EXPORT_FORMATS.find((item) => item.value === exportSettings.format)?.label ?? "Analysis report";
  const exportSettingsDirty = JSON.stringify(exportSettingsDraft) !== JSON.stringify(exportSettings);

  async function downloadPdf() {
    if (!canDownload) return;
    setPdfBusy(true);
    try {
      const modeName = currentMode === "avg" ? "average" : exams.find((exam) => exam.id === currentMode)?.name ?? currentMode;
      await downloadMeritListPdf({
        fileName: `${grade?.name ?? "class"}-${modeName}-${exportSettings.orientation}-merit-list.pdf`.replace(/[^a-zA-Z0-9._-]+/g, "_"),
        profile: ws.profile,
        levelCodes: bandCodes,
        logo: await logoDataUrl(ws.profile.logoData),
        title: `${meritTitle} (${modeName})`,
        periodLabel: meritPeriod,
        subjects,
        orientation: exportSettings.orientation,
        rows: downloadRows.map((row) => ({
          position: downloadRankOf(row),
          roll: row.learner.roll,
          admission: row.learner.admissionNumber ?? "",
          name: row.learner.fullName,
          stream: ws.streams.find((item) => item.id === row.learner.streamId)?.name ?? "",
          scores: subjects.map((subject) => {
            const cell = row.cells.find((item) => item.subjectId === subject.id);
            const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
            return score == null ? "—" : currentMode === "avg" ? score.toFixed(0) : String(score);
          }),
          mean: fmt(valueOf(row)),
          totalPoints: subjectPointsForMode(row) == null ? "—" : String(subjectPointsForMode(row)),
          totalMarks: fmt(totalMarksForMode(row, currentMode), 0),
          level: row.level ?? "—",
        })),
        streamSummary: downloadStreamSummary,
        meanHeader: "MEAN",
        totalPointsHeader: "TOTAL POINTS",
        totalMarksHeader: "TOTAL MARKS",
        analytics: exportSettings.includeAnalytics ? buildCompleteAnalytics() : null,
      });
      notifyDownloadReady();
      flash(`Merit list PDF downloaded with ${downloadRows.length} learners, ${exportSettings.includeUnmarked ? "including" : "excluding"} those without marks.`);
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setPdfBusy(false);
    }
  }

  function applyAndSaveExportSettings() {
    setExportSettings(exportSettingsDraft);
    setExportTab("preview");
    try {
      window.localStorage.setItem(ANALYSIS_EXPORT_SETTINGS_KEY, JSON.stringify(exportSettingsDraft));
      setExportSettingsSaved(true);
      flash("Analysis download settings applied and saved for this browser.");
    } catch {
      setExportSettingsSaved(false);
      flash("Settings were applied for this page, but this browser could not save them for next time.", true);
    }
  }

  async function downloadSelectedAnalysis() {
    if (!canDownload) return;
    switch (exportSettings.format) {
      case "points-pdf": await downloadPointsPdf(); break;
      case "points-only-pdf": await downloadPointsPdf(true); break;
      case "merit-pdf": await downloadPdf(); break;
      case "subject-levels-pdf": await downloadSubjectLevelsPdf(); break;
      case "merit-excel": await downloadExcel(); break;
      case "merit-csv": download(); break;
    }
  }

  async function downloadPointsPdf(pointsOnly = false) {
    if (!canDownload) return;
    if (!grade) return;
    setPdfBusy(true);
    try {
      await downloadMeritListPdf({
        fileName: `${grade.name}-${currentMode}-${exportSettings.orientation}-${pointsOnly ? "points-merit-list" : "general-merit-list"}.pdf`.replace(/[^a-zA-Z0-9._-]+/g, "_"),
        profile: ws.profile,
        levelCodes: bandCodes,
        logo: await logoDataUrl(ws.profile.logoData),
        title: `${pointsOnly ? "POINTS MERIT LIST — MARKS AND POINTS" : "GENERAL MERIT LIST — MARKS, POINTS AND LEVELS"} — ${grade.name}${streamId ? ` · ${ws.streams.find((item) => item.id === streamId)?.name ?? ""}` : " · All streams"}`,
        periodLabel: `${meritPeriod} · Ranked by ${rankingMode === "points" ? "total subject points" : "total marks"}`,
        subjects,
        orientation: exportSettings.orientation,
        rows: pointsOnly ? pointsOnlyExportRows : pointExportRows,
        streamSummary: downloadPointsStreamSummary,
        meanHeader: null,
        totalPointsHeader: "TOTAL POINTS",
        totalMarksHeader: "TOTAL MARKS",
        levelHeader: pointsOnly ? null : "LEVEL / PTS",
        compactPointsLayout: true,
        analytics: exportSettings.includeAnalytics ? buildPointsAnalytics() : null,
      });
      notifyDownloadReady();
      flash(`${pointsOnly ? "Points-only" : "General"} merit list downloaded with ${downloadRows.length} learners, ${exportSettings.includeUnmarked ? "including" : "excluding"} those without marks.`);
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setPdfBusy(false);
    }
  }

  async function downloadExcel() {
    if (!canDownload) return;
    const quoteRows = [
      [ws.profile.name.toUpperCase()],
      [`P.O. BOX ${ws.profile.poBox} · ${ws.profile.location}`],
      [`VISION: ${ws.profile.vision}`],
      [`MISSION: ${ws.profile.mission}`],
      [`MOTTO: ${ws.profile.motto}`],
      [meritTitle],
      [meritPeriod],
      [],
      ["Position", "Roll", "Admission Number", "Name", "Gender", "Stream", ...subjects.map((subject) => subject.shortName), "Mean", "Total Points", "Total Marks", "Level"],
      ...downloadRows.map((row) => {
        const stream = ws.streams.find((item) => item.id === row.learner.streamId)?.name ?? "";
        const scores = subjects.map((subject) => {
          const cell = row.cells.find((item) => item.subjectId === subject.id);
          const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
          return score == null ? "" : Number(score.toFixed(2));
        });
        return [downloadRankOf(row), row.learner.roll, row.learner.admissionNumber ?? "", row.learner.fullName, row.learner.gender, stream, ...scores, valueOf(row) == null ? "" : Number(valueOf(row)!.toFixed(2)), subjectPointsForMode(row) ?? "", totalMarksForMode(row, currentMode) ?? "", row.level ?? ""];
      }),
      [],
      ["STREAM PERFORMANCE SUMMARY"],
      ["Stream", "Learners", "Mean", "Top learner"],
      ...downloadStreamSummary.map((item) => [item.name, item.learnerCount, item.meanLabel, item.topLearner]),
    ];
    const marksStart = 6;
    const marksEnd = marksStart + subjects.length;
    const bytes = writeXlsxFromMatrix(quoteRows, {
      sheetName: "Merit list",
      headerRow: 9,
      orientation: exportSettings.orientation,
      logo: await logoDataUrl(ws.profile.logoData),
      semanticColumns: {
        ...Object.fromEntries(subjects.map((_, index) => [marksStart + index, "marks" as const])),
        [marksEnd]: "marks",
        [marksEnd + 1]: "points",
        [marksEnd + 2]: "marks",
        [marksEnd + 3]: "levels",
      },
      profile: ws.profile as { reportLevelColors?: Record<string, string> },
      levelCodes: bandCodes,
    });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const link = document.createElement("a"); link.href = url; link.download = `${grade?.name ?? "class"}-${currentMode}-${exportSettings.orientation}-merit-list.xlsx`.replace(/[^a-zA-Z0-9._-]+/g, "_"); link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 0); notifyDownloadReady();
    flash(`Merit list Excel workbook downloaded with ${downloadRows.length} learners, ${exportSettings.includeUnmarked ? "including" : "excluding"} those without marks.`);
  }
  async function downloadSubjectLevelsPdf() {
    if (!canDownload) return;
    if (!grade) return;
    setPdfBusy(true);
    try {
      const modeName = currentMode === "avg" ? "average" : exams.find((exam) => exam.id === currentMode)?.name ?? currentMode;
      await downloadSubjectLevelMeritListPdf({
        fileName: `${grade.name}-${modeName}-${exportSettings.orientation}-subject-level-merit-list.pdf`.replace(/[^a-zA-Z0-9._-]+/g, "_"),
        profile: ws.profile,
        levelCodes: bandCodes,
        logo: await logoDataUrl(ws.profile.logoData),
        title: `SUBJECT LEVEL MERIT LIST — ${grade.name}${streamId ? ` · ${ws.streams.find((item) => item.id === streamId)?.name ?? ""}` : " · All streams"}`,
        periodLabel: `${meritPeriod} · Merit positions, subject scores, and levels follow ${currentMode === "avg" ? "the average across active assessments" : modeName}`,
        orientation: exportSettings.orientation,
        analytics: exportSettings.includeAnalytics ? buildCompleteAnalytics() : null,
        subjects: subjects.map(({ id, shortName, name }) => ({ id, shortName, name })),
        rows: downloadRows.map((row) => ({
          position: downloadRankOf(row),
          roll: row.learner.roll,
          admission: row.learner.admissionNumber ?? "",
          name: row.learner.fullName,
          stream: ws.streams.find((item) => item.id === row.learner.streamId)?.name ?? "",
          subjectScores: subjects.map((subject) => { const cell = row.cells.find((item) => item.subjectId === subject.id); const score = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode]; const level = score == null ? null : bandFor(score, ws.bands)?.code ?? null; return `${score == null ? "—" : Number.isInteger(score) ? score : Number(score.toFixed(2))} · ${level ?? "—"}`; }),
          totalPoints: subjectPointsForMode(row) == null ? "—" : String(subjectPointsForMode(row)),
          totalMarks: fmt(totalMarksForMode(row, currentMode), 0),
          mean: fmt(valueOf(row)),
          level: row.level ?? "—",
        })),
      });
      notifyDownloadReady();
      flash(`Subject-level merit list downloaded with ${downloadRows.length} learners, ${exportSettings.includeUnmarked ? "including" : "excluding"} those without marks.`);
    } catch (error) {
      flash(errText(error), true);
    } finally {
      setPdfBusy(false);
    }
  }

  const previewPageCount = Math.max(1, Math.ceil(previewRows.length / ANALYSIS_PAGE_SIZE));
  const safePreviewPage = Math.min(previewPage, previewPageCount - 1);
  const visiblePreviewRows = previewRows.slice(safePreviewPage * ANALYSIS_PAGE_SIZE, safePreviewPage * ANALYSIS_PAGE_SIZE + ANALYSIS_PAGE_SIZE);
  const rankedPageCount = Math.max(1, Math.ceil(ranked.length / ANALYSIS_PAGE_SIZE));
  const safeRankedPage = Math.min(rankedPage, rankedPageCount - 1);
  const visibleRanked = printAll ? ranked : ranked.slice(safeRankedPage * ANALYSIS_PAGE_SIZE, safeRankedPage * ANALYSIS_PAGE_SIZE + ANALYSIS_PAGE_SIZE);
  const streamNameById = new Map(ws.streams.map((stream) => [stream.id, stream.name]));

  return (
    <div className="analysis-print-area space-y-5">
      <header className="analysis-school-header hidden grid-cols-[4.5rem_1fr_4.5rem] items-center gap-3 border-b-2 border-amber-500 pb-3 text-slate-900">
        <img src={ws.profile.logoData || "/logo.png"} alt="School logo" className="h-16 w-16 object-contain" />
        <div className="text-center">
          <h1 className="text-xl font-bold uppercase">{ws.profile.name}</h1>
          <p className="text-xs">P.O. BOX {ws.profile.poBox} · {ws.profile.location}</p>
          <p className="mt-1 text-xs"><strong>VISION:</strong> {ws.profile.vision}</p>
          <p className="text-xs"><strong>MISSION:</strong> {ws.profile.mission}</p>
          <p className="mt-1 text-sm font-semibold"><strong>MOTTO:</strong> {ws.profile.motto}</p>
          <p className="mt-1 text-sm font-bold">CLASS ANALYSIS / MERIT LIST — {grade?.name ?? "Class"}{streamId ? ` · ${ws.streams.find((item) => item.id === streamId)?.name ?? ""}` : " · All streams"}</p>
          <p className="text-xs">{ws.terms.find((item) => item.id === period.termId)?.name ?? ws.profile.termName} · {ws.years.find((item) => item.id === period.yearId)?.name ?? ws.profile.academicYear}</p>
        </div>
        <img src={ws.profile.logoData || "/logo.png"} alt="School logo" className="h-16 w-16 object-contain" />
      </header>
      <header className="no-print flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl text-navy">Analysis</h1>
          <p className="text-sm text-muted">Merit order for one year and term. Compare CAT 1, CAT 2, or the average, and see the other terms beside it.</p>
        </div>
        {canDownload ? <button className="print-action-button rounded-md border border-amber-800 bg-amber-700 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700" type="button" onClick={() => { flushSync(() => setPrintAll(true)); flash("Preparing the full class analysis for printing…"); window.setTimeout(() => window.print(), 400); }}>Print analysis</button> : <span className="text-sm text-muted">Downloads and printing are disabled by the Super Admin for your role.</span>}
      </header>
      {canDownload ? <section className="no-print rounded-md border border-line bg-card p-4 space-y-4">
        <div>
          <h2 className="font-serif text-xl text-navy">Analysis downloads</h2>
          <p className="text-sm text-muted">Start with Selections to choose and save a report. Use the next tab for a quick merit-list download, or open Preview & analytics to review graphs and report rows before downloading.</p>
        </div>
        <div role="tablist" aria-label="Analysis download setup" className="flex flex-wrap gap-2 border-b border-line">
          <button type="button" role="tab" data-no-download-overlay aria-selected={exportTab === "selections"} className={`rounded-t-md border-b-2 px-3 py-2 text-sm font-semibold ${exportTab === "selections" ? "border-indigo-700 bg-indigo-50 text-indigo-900" : "border-transparent text-indigo-700 hover:bg-indigo-50"}`} onClick={() => setExportTab("selections")}>Selections</button>
          <button type="button" role="tab" data-no-download-overlay aria-selected={exportTab === "download"} className={`rounded-t-md border-b-2 px-3 py-2 text-sm font-semibold ${exportTab === "download" ? "border-emerald-700 bg-emerald-50 text-emerald-900" : "border-transparent text-emerald-800 hover:bg-emerald-50"}`} onClick={() => setExportTab("download")}>Download Merit List</button>
          <button type="button" role="tab" data-no-download-overlay aria-selected={exportTab === "preview"} className={`rounded-t-md border-b-2 px-3 py-2 text-sm font-semibold ${exportTab === "preview" ? "border-amber-600 bg-amber-50 text-amber-900" : "border-transparent text-amber-800 hover:bg-amber-50"}`} onClick={() => setExportTab("preview")}>Preview & analytics ({downloadRows.length})</button>
        </div>
        {exportTab === "selections" ? <div role="tabpanel" className="space-y-4">
          <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3">
            <h3 className="font-semibold text-indigo-950">Download period and assessment</h3>
            <p className="mt-1 text-xs text-indigo-900">Choose the academic year, term, and assessment to use in the downloaded Analysis. CAT 1, CAT 2, and Average recalculate marks, levels, points, and positions for the selected period.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-semibold text-indigo-950">Academic year
                <select className={inputClass + " mt-1 block w-full"} value={period.yearId} onChange={(event) => period.setYearId(event.target.value)}>
                  {ws.years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-indigo-950">Term
                <select className={inputClass + " mt-1 block w-full"} value={period.termId} onChange={(event) => period.setTermId(event.target.value)}>
                  {ws.terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-indigo-950">Assessment
                <select className={inputClass + " mt-1 block w-full"} value={currentMode} onChange={(event) => setMode(event.target.value)}>
                  {exams.map((exam) => <option key={exam.id} value={exam.id}>{exam.name}</option>)}
                  <option value="avg">Average of CATs</option>
                </select>
              </label>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs font-semibold text-muted">Report type
              <select className={inputClass + " mt-1 block w-full"} value={exportSettingsDraft.format} onChange={(event) => { setExportSettingsDraft((current) => ({ ...current, format: event.target.value as AnalysisExportFormat })); setExportSettingsSaved(false); }}>
                {ANALYSIS_EXPORT_FORMATS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-muted">Page layout
              <select className={inputClass + " mt-1 block w-full"} value={exportSettingsDraft.orientation} onChange={(event) => { setExportSettingsDraft((current) => ({ ...current, orientation: event.target.value as AnalysisExportSettings["orientation"] })); setExportSettingsSaved(false); }}>
                <option value="landscape">Landscape</option><option value="portrait">Portrait</option>
              </select>
            </label>
            <label className="flex items-center gap-2 rounded-md border border-line bg-paper px-3 py-2 text-sm"><input type="checkbox" checked={exportSettingsDraft.includeUnmarked} onChange={(event) => { setExportSettingsDraft((current) => ({ ...current, includeUnmarked: event.target.checked })); setExportSettingsSaved(false); }} aria-describedby="analysis-unmarked-help" />Include learners with no marks</label>
            <label className="flex items-center gap-2 rounded-md border border-line bg-paper px-3 py-2 text-sm"><input type="checkbox" checked={exportSettingsDraft.includeAnalytics} onChange={(event) => { setExportSettingsDraft((current) => ({ ...current, includeAnalytics: event.target.checked })); setExportSettingsSaved(false); }} />Include graphs and advanced analytics in downloaded PDFs</label>
            <label className="flex items-center gap-2 rounded-md border border-line bg-paper px-3 py-2 text-sm"><input type="checkbox" checked={exportSettingsDraft.format === "points-pdf" && exportSettingsDraft.includeSubjectLevels} disabled={exportSettingsDraft.format !== "points-pdf"} onChange={(event) => { setExportSettingsDraft((current) => ({ ...current, includeSubjectLevels: event.target.checked })); setExportSettingsSaved(false); }} />Include subject levels in General Merit List</label>
            <label className="flex items-center gap-2 rounded-md border border-line bg-paper px-3 py-2 text-sm"><input type="checkbox" checked={exportSettingsDraft.format === "points-only-pdf" || (exportSettingsDraft.format === "points-pdf" && exportSettingsDraft.includeSubjectPoints)} disabled={exportSettingsDraft.format !== "points-pdf"} onChange={(event) => { setExportSettingsDraft((current) => ({ ...current, includeSubjectPoints: event.target.checked })); setExportSettingsSaved(false); }} />Include subject points (always included in Points Merit List)</label>
          </div>
          <p className="text-xs text-muted">The General Merit List includes marks, subject points and levels. Points Merit List shows marks and subject points only. Every export includes Total Points immediately followed by Total Marks. Preview graphs remain visible; this checkbox only controls whether analytics are added to downloaded PDFs. Learner search only filters the on-screen roster.</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="rounded-md border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800" onClick={applyAndSaveExportSettings}>Apply & save settings</button>
            {exportSettingsSaved ? <span role="status" className="text-sm text-emerald-700">Applied and saved for this browser.</span> : <span className="text-sm text-muted">Save applies these choices to the preview and next download.</span>}
          </div>
        </div> : exportTab === "preview" ? <div role="tabpanel" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-paper p-3">
            <div><p className="font-semibold text-navy">{exportFormatLabel}</p><p className="text-xs text-muted">{grade?.name ?? "Selected class"}{streamId ? ` · ${ws.streams.find((item) => item.id === streamId)?.name ?? ""}` : " · All streams"} · {meritPeriod} · {previewRows.length} learners · {exportSettings.orientation}</p></div>
            <button type="button" disabled={pdfBusy || !previewRows.length} className="rounded-md border border-emerald-800 bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60" onClick={() => void downloadSelectedAnalysis()}>{pdfBusy ? "Preparing report…" : `Download ${exportFormatLabel}`}</button>
          </div>
          {exportSettingsDirty ? <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">You have changed selections. This preview and download still use the last applied settings; go to Selections and choose “Apply & save settings” to update them.</p> : null}
          <section className="space-y-3 rounded-md border border-line bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-serif text-lg text-navy">Advanced analytics & graphs</h3><p className="text-xs text-muted">These selected-period insights and graphs always appear in Preview. The Selections checkbox controls PDF downloads only.</p></div><button type="button" aria-expanded={showPreviewAnalytics} className="rounded-md border border-line bg-paper px-3 py-1.5 text-sm font-semibold" onClick={() => setShowPreviewAnalytics((value) => !value)}>{showPreviewAnalytics ? "Hide analytics & graphs" : "Show analytics & graphs"}</button></div>
            {showPreviewAnalytics ? <>
              <div className="grid gap-3 lg:grid-cols-2"><Chart title="Subject means" data={subjectChart} /><Chart title="Stream means" data={streamCompare} /></div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{advancedInsights.map((item) => <Insight key={item.label} {...item} />)}</div>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-md border border-line bg-paper p-3"><h4 className="font-semibold text-navy">Score distribution</h4><div className="mt-2 space-y-2">{scoreBands.map((band) => <div key={band.label} className="grid grid-cols-[5rem_1fr_2rem] items-center gap-2 text-sm"><span>{band.label}</span><div className="h-2 rounded bg-card"><div className="h-2 rounded bg-info" style={{ width: `${rankedAll.length ? band.count / rankedAll.length * 100 : 0}%` }} /></div><strong>{band.count}</strong></div>)}</div></div>
                <div className="rounded-md border border-line bg-paper p-3"><h4 className="font-semibold text-navy">Term trend & learners to review</h4><p className="mt-1 text-sm text-muted">{trend || "No term results available."}</p><p className="mt-3 text-sm">{atRisk.slice(0, 8).map((row) => `${row.learner.fullName} (${fmt(row.avgMean)})`).join(" · ") || "No learners currently fall below the intervention threshold."}</p></div>
              </div>
            </> : null}
            </section>
          <section className="space-y-3">
            <div><h3 className="font-serif text-lg text-navy">Report rows preview</h3><p className="text-xs text-muted">One learner per row. {previewIsPointsOnly ? "Subject marks and points only; levels are omitted." : previewIsPoints ? "General Merit List: subject marks, selected points/levels, and overall level." : "Subject columns match the selected report type."} Total Points is followed by Total Marks.</p>
              <div aria-label="Merit list color key" className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold"><span className="rounded bg-blue-50 px-2 py-1 text-blue-800 ring-1 ring-blue-200">Marks · blue</span><span className="rounded bg-purple-50 px-2 py-1 text-purple-800 ring-1 ring-purple-200">Points · purple</span><span className="rounded bg-orange-50 px-2 py-1 text-orange-800 ring-1 ring-orange-200">Levels · orange</span></div>
            </div>
            <div className="max-h-[32rem] overflow-auto rounded border border-line">
              <table className="min-w-max w-full text-left text-xs">
                <thead className="sticky top-0 bg-paper text-[10px] uppercase text-muted"><tr>
                  <th className="whitespace-nowrap px-2 py-2">Pos</th><th className="whitespace-nowrap px-2 py-2">No.</th><th className="whitespace-nowrap px-2 py-2">Admission</th><th className="whitespace-nowrap px-2 py-2">Learner</th><th className="whitespace-nowrap px-2 py-2">Stream</th>
                  {subjects.map((subject) => <th key={subject.id} className="whitespace-nowrap bg-blue-700 px-2 py-2 text-white">{subject.shortName}</th>)}
                  <th className={`whitespace-nowrap px-2 py-2 ${previewIsPoints ? "bg-purple-700 text-white" : "bg-blue-700 text-white"}`}>{previewIsPoints ? "Total points" : "Mean"}</th>{!previewIsPoints ? <th className="whitespace-nowrap bg-purple-700 px-2 py-2 text-white">Total points</th> : null}<th className="whitespace-nowrap bg-blue-700 px-2 py-2 text-white">Total marks</th>{!previewIsPointsOnly ? <th className="whitespace-nowrap bg-orange-600 px-2 py-2 text-white">Level / pts</th> : null}
                </tr></thead>
                <tbody>{visiblePreviewRows.map((row, index) => <tr key={`${row.position}-${row.roll}-${row.name}`} className={`border-t border-line ${index % 2 ? "bg-paper/60" : ""}`}>
                  <td className="whitespace-nowrap px-2 py-1.5">{row.position}</td><td className="whitespace-nowrap px-2 py-1.5">{row.roll}</td><td className="whitespace-nowrap px-2 py-1.5">{row.admission || "—"}</td><td className="whitespace-nowrap px-2 py-1.5 font-medium">{row.name}</td><td className="whitespace-nowrap px-2 py-1.5">{row.stream}</td>
                  {row.scores.map((score, subjectIndex) => <td key={`${subjectIndex}-${subjects[subjectIndex]?.id}`} className="whitespace-nowrap bg-blue-50/70 px-2 py-1.5 font-medium text-blue-800"><SemanticScore value={score} composite={previewIsPoints || exportSettings.format === "subject-levels-pdf"} profile={ws.profile as { reportLevelColors?: Record<string, string> }} knownCodes={bandCodes} /></td>)}
                  <td className={`whitespace-nowrap px-2 py-1.5 font-semibold ${previewIsPoints ? "bg-purple-50 text-purple-800" : "bg-blue-50 text-blue-800"}`}>{row.mean}</td>{!previewIsPoints ? <td className="whitespace-nowrap bg-purple-50 px-2 py-1.5 font-semibold text-purple-800">{row.totalPoints}</td> : null}<td className="whitespace-nowrap bg-blue-50 px-2 py-1.5 font-semibold text-blue-800">{row.totalMarks}</td>{!previewIsPointsOnly ? <td className="whitespace-nowrap bg-orange-50 px-2 py-1.5"><SemanticScore value={row.level} composite profile={ws.profile as { reportLevelColors?: Record<string, string> }} knownCodes={bandCodes} /></td> : null}
                </tr>)}</tbody>
              </table>
            </div>
            <AnalysisPager label="Preview rows" total={previewRows.length} page={safePreviewPage} onPage={setPreviewPage} />
          </section>
        </div> : <div role="tabpanel" className="space-y-4 rounded-md border border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-teal-50 p-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">Quick download · one tap</p>
              <h3 className="mt-1 font-serif text-xl text-navy">Download Merit List</h3>
              <p className="mt-1 text-sm text-muted">Download the selected class and stream immediately using the last applied settings. You do not need to open the preview first.</p>
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-indigo-100 px-2.5 py-1 font-semibold text-indigo-900">{exportFormatLabel}</span>
                <span className="rounded-full bg-sky-100 px-2.5 py-1 font-semibold text-sky-900">{grade?.name ?? "Selected class"}{streamId ? ` · ${ws.streams.find((item) => item.id === streamId)?.name ?? ""}` : " · All streams"}</span>
                <span className="rounded-full bg-violet-100 px-2.5 py-1 font-semibold text-violet-900">{meritPeriod}</span>
                <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900">{downloadRows.length} learners · {exportSettings.orientation}</span>
              </div>
            </div>
            <button type="button" disabled={pdfBusy || !downloadRows.length} className="rounded-md border border-emerald-800 bg-emerald-700 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60" onClick={() => void downloadSelectedAnalysis()}>{pdfBusy ? "Preparing report…" : `Download ${exportFormatLabel}`}</button>
          </div>
          {exportSettingsDirty ? <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">There are unapplied changes. This quick download uses your last applied settings. <button type="button" className="font-semibold underline" onClick={() => setExportTab("selections")}>Open Selections to apply them.</button></p> : <p className="text-xs text-emerald-800">Your saved selections, include/exclude choices and analytics option are applied to this download.</p>}
        </div>}
      </section> : null}
      {!canDownload ? <div className="no-print"><PeriodBar ws={ws} yearId={period.yearId} termId={period.termId} onYear={period.setYearId} onTerm={period.setTermId} /></div> : null}
      <p id="analysis-unmarked-help" className="no-print -mt-3 text-xs text-muted">No marks means no score recorded for this year, term and active assessments. This option changes downloads only; the screen roster and counts remain unchanged.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {termBook.map((item) => (
          <button key={item.term.id} type="button" className={`rounded-md border px-3 py-2 text-left ${item.term.id === period.termId ? "border-navy bg-navy text-paper" : "border-line bg-card"}`} onClick={() => period.setTermId(item.term.id)}>
            <p className="text-xs uppercase tracking-wide opacity-80">{item.term.name}</p>
            <p className="font-serif text-2xl">{fmt(item.mean)}</p>
          </button>
        ))}
      </div>
      <div className="no-print flex flex-wrap gap-2">
        <select className={inputClass} value={gradeId} onChange={(event) => { setGradeId(event.target.value); setStreamId(""); }}>
          {ws.grades.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className={inputClass} value={streamId} onChange={(event) => setStreamId(event.target.value)}>
          <option value="">All streams</option>
          {streams.map((stream) => <option key={stream.id} value={stream.id}>{stream.name}</option>)}
        </select>
        <div className="flex rounded-md border border-line bg-card p-1">
          {[...exams.map((exam) => ({ id: exam.id, label: exam.name })), { id: "avg", label: "Average" }].map((item) => (
            <button key={item.id} type="button" className={`h-9 rounded-md px-3 text-sm ${currentMode === item.id ? "bg-navy text-paper" : "text-ink"}`} onClick={() => setMode(item.id)}>{item.label}</button>
          ))}
        </div>
        <label className="text-xs font-semibold text-muted">Position learners by
          <select className={inputClass + " mt-1 block"} value={rankingMode} onChange={(event) => setRankingMode(event.target.value as AnalysisRankingMode)}>
            <option value="marks">Total marks</option>
            <option value="points">Total subject points</option>
          </select>
        </label>
        <button type="button" className="h-9 rounded-md bg-navy px-3 text-sm font-semibold text-paper" onClick={saveViewSettings}>{viewSettingsSaved ? "Settings saved" : "Save analysis settings"}</button>
      </div>
      <section className="no-print flex flex-wrap items-end gap-3 rounded-md border border-line bg-card p-3">
        <label className="min-w-[13rem] flex-1 text-xs font-semibold text-muted">Find learner
          <input className={inputClass + " mt-1 w-full"} value={learnerSearch} onChange={(event) => setLearnerSearch(event.target.value)} placeholder="Name, admission number or roll no." />
        </label>
        <label className="text-xs font-semibold text-muted">Filter level
          <select className={inputClass + " mt-1 block"} value={levelFilter} onChange={(event) => setLevelFilter(event.target.value)}>
            <option value="all">All levels</option>
            {[...new Set(decorated.map((row) => row.level ?? "Unassigned"))].sort().map((level) => <option key={level} value={level}>{level}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-muted">Sort learners
          <select className={inputClass + " mt-1 block"} value={rankSort} onChange={(event) => setRankSort(event.target.value as typeof rankSort)}>
            <option value="performance">Best to lowest</option><option value="name">Name A–Z</option><option value="roll">Roll number</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={showAdmission} onChange={(event) => setShowAdmission(event.target.checked)} />Show admission numbers</label>
        <button type="button" className={btnGhost} onClick={() => { setLearnerSearch(""); setLevelFilter("all"); setRankSort("performance"); setShowAdmission(true); }}>Reset filters</button>
        <p className="w-full text-xs text-muted">Showing {visibleRanked.length} of {ranked.length} filtered learners ({rankedAll.length} in class) on this page. Positions use {rankingMode === "marks" ? "total marks" : "total subject points"} for the selected assessment mode; total marks is the default. Search and level filters affect this table only; downloads and grade-wide counts include everyone in the selected grade/stream, including learners without recorded marks.</p>
      </section>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Info label={`${rankingLabel} mean`} value={fmt(rankingMean, rankingMode === "points" ? 0 : 2)} />
        <Info label="Top learner" value={topScoringLearner?.learner.fullName ?? "—"} hint={topScoringLearner ? `${rankingLabel}: ${fmt(rankingScoreOf(topScoringLearner), rankingMode === "points" ? 0 : 2)}` : "No recorded marks"} />
        <Info label="Top stream" value={bestStream?.name ?? "—"} hint={bestStream ? fmt(bestStream.mean) : ""} />
        <Info label="Girls / boys" value={`${fmt(girls)} / ${fmt(boys)}`} />
      </section>
      <section className="no-print rounded-md border border-line bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-xl text-navy">Subject & stream mean charts</h2><button type="button" aria-expanded={showCharts} className="rounded-md border border-line bg-paper px-3 py-1.5 text-sm font-semibold" onClick={() => setShowCharts((value) => !value)}>{showCharts ? "Hide charts" : "Show charts"}</button></div>
        {showCharts ? <div className="mt-3 grid gap-4 lg:grid-cols-2"><Chart title="Subject means" data={subjectChart} /><Chart title="Stream means" data={streamCompare} /></div> : null}
      </section>
      {printAll ? <section className="grid gap-4 lg:grid-cols-2"><Chart title="Subject means" data={subjectChart} /><Chart title="Stream means" data={streamCompare} /></section> : null}
      <section className="rounded-md border border-line bg-card p-4">
        <h2 className="font-serif text-xl text-navy">Stream performance summary</h2>
        <p className="mb-3 text-xs text-muted">Mean, learner count and top performer for each stream in this grade.</p>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-paper text-xs uppercase text-muted"><tr><th className="px-2 py-2">Stream</th><th className="px-2 py-2">Learners</th><th className="px-2 py-2">Mean</th><th className="px-2 py-2">Top learner</th></tr></thead><tbody>
          {streamCompare.map((item) => <tr key={item.name} className="border-t border-line"><td className="px-2 py-2 font-semibold">{item.name}</td><td className="px-2 py-2">{item.learnerCount}</td><td className="px-2 py-2 font-semibold">{item.meanLabel}</td><td className="px-2 py-2">{item.topLearner}</td></tr>)}
        </tbody></table></div>
      </section>
      <section className="rounded-md border border-line bg-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-serif text-xl text-navy">Advanced learner analytics</h2><p className="text-sm text-muted">More than ten decision-support indicators calculated from the selected grade, academic year and term. Use these to plan intervention; they do not replace teacher judgement.</p></div><button type="button" aria-expanded={showMainAnalytics} className="no-print rounded-md border border-line bg-paper px-3 py-1.5 text-sm font-semibold" onClick={() => setShowMainAnalytics((value) => !value)}>{showMainAnalytics ? "Hide analytics" : "Show analytics"}</button></div>
        {showMainAnalytics || printAll ? <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {advancedInsights.map((item) => <Insight key={item.label} {...item} />)}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-md border border-line bg-paper p-3"><h3 className="font-semibold text-navy">Top and support learners</h3><div className="mt-2 grid gap-3 sm:grid-cols-2 text-sm"><div><strong>Top 5</strong>{rankedAll.filter((row) => valueOf(row) != null).slice(0, 5).map((row) => <p key={row.learner.id}>{rankOf(row)}. {row.learner.fullName} — {fmt(valueOf(row))}</p>)}</div><div><strong>Bottom 5</strong>{[...rankedAll].filter((row) => valueOf(row) != null).sort((a, b) => (valueOf(a) ?? 0) - (valueOf(b) ?? 0)).slice(0, 5).map((row) => <p key={row.learner.id}>{row.learner.fullName} — {fmt(valueOf(row))}</p>)}</div></div></div>
          <div className="rounded-md border border-line bg-paper p-3"><h3 className="font-semibold text-navy">Subject coverage</h3><div className="mt-2 space-y-2 text-sm">{subjects.map((subject) => { const scored = rankedAll.filter((row) => row.cells.find((cell) => cell.subjectId === subject.id)?.avg != null).length; const pct = rankedAll.length ? Math.round(scored / rankedAll.length * 100) : 0; return <div key={subject.id}><div className="flex justify-between"><span>{subject.name}</span><strong>{pct}%</strong></div><div className="h-2 rounded bg-paper"><div className="h-2 rounded bg-info" style={{ width: `${pct}%` }} /></div></div>; })}</div></div>
          <div className="rounded-md border border-line bg-paper p-3"><h3 className="font-semibold text-navy">Class awards and subject leaders</h3><div className="mt-2 space-y-1 text-sm">
            <p><strong>Best boy North:</strong> {names(bestBoyNorth)}</p><p><strong>Best boy South:</strong> {names(bestBoySouth)}</p><p><strong>Best boy overall:</strong> {names(bestBoysOverall)}</p>
            <p><strong>Best girl North:</strong> {names(bestGirlNorth)}</p><p><strong>Best girl South:</strong> {names(bestGirlSouth)}</p><p><strong>Best girl overall:</strong> {names(bestGirlsOverall)}</p><p><strong>Best student overall:</strong> {names(bestOverall)}</p>
            {bestBySubject.map((item) => <p key={item.subject.id}><strong>Best in {item.subject.name}:</strong> {names(item.rows)}{item.score == null ? "" : ` (${fmt(item.score)})`}</p>)}
          </div></div>
          <div><h3 className="font-semibold text-navy">Score distribution</h3><div className="mt-2 space-y-2">{scoreBands.map((band) => <div key={band.label} className="grid grid-cols-[5rem_1fr_2rem] items-center gap-2 text-sm"><span>{band.label}</span><div className="h-2 rounded bg-paper"><div className="h-2 rounded bg-info" style={{ width: `${rankedAll.length ? band.count / rankedAll.length * 100 : 0}%` }} /></div><strong>{band.count}</strong></div>)}</div></div>
          <div><h3 className="font-semibold text-navy">Term trend snapshot</h3><p className="mt-2 text-sm text-muted">{trend || "No term results available."}</p><h3 className="mt-4 font-semibold text-navy">Learners needing review</h3><p className="mt-1 text-sm">{atRisk.slice(0, 8).map((row) => `${row.learner.fullName} (${fmt(row.avgMean)})`).join(" · ") || "No learners currently fall below the intervention threshold."}</p></div>
        </div>
        </> : null}
      </section>
      <div className="overflow-x-auto rounded-md border border-line bg-card">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead className="bg-paper text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-2 py-2">Pos</th><th className="px-2 py-2">No.</th>{showAdmission && <th className="px-2 py-2">Admission No.</th>}<th className="px-2 py-2">Learner</th><th className="px-2 py-2">Stream</th>
              {subjects.map((subject) => <th key={subject.id} className="px-2 py-2">{subject.shortName}</th>)}
              <th className="px-2 py-2">{rankingLabel}</th><th className="px-2 py-2">Dev</th><th className="px-2 py-2">Level</th>
            </tr>
          </thead>
          <tbody>
            {visibleRanked.map((row) => (
                <tr key={row.learner.id} className="border-t border-line">
                  <td className="px-2 py-1.5 font-semibold">{rankOf(row)}</td>
                  <td className="px-2 py-1.5">{row.learner.roll}</td>
                  {showAdmission && <td className="px-2 py-1.5 font-medium">{row.learner.admissionNumber || "—"}</td>}
                  <td className="px-2 py-1.5">{row.learner.fullName}</td>
                  <td className="px-2 py-1.5">{streamNameById.get(row.learner.streamId)}</td>
                  {subjects.map((subject) => {
                    const cell = row.cells.find((item) => item.subjectId === subject.id);
                    const cellScore = currentMode === "avg" ? cell?.avg : cell?.byExam[currentMode];
                    return <td key={subject.id} className="bg-blue-50/70 px-2 py-1.5 text-blue-800">{cellScore == null ? "—" : currentMode === "avg" ? cellScore.toFixed(0) : cellScore}</td>;
                  })}
                  <td className="bg-blue-50 px-2 py-1.5 font-semibold text-blue-800">{fmt(rankingScoreOf(row), rankingMode === "points" ? 0 : 2)}</td>
                  <td className="px-2 py-1.5">{rankingScoreOf(row) == null || rankingMean == null ? "—" : (rankingScoreOf(row)! - rankingMean).toFixed(1)}</td>
                  <td className="bg-orange-50 px-2 py-1.5 font-semibold" style={{ color: reportLevelColor(row.level ?? "", ws.profile as { reportLevelColors?: Record<string, string> }, bandCodes) }}>{row.level ?? "—"}</td>
                </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AnalysisPager label="Merit rows" total={ranked.length} page={safeRankedPage} onPage={setRankedPage} />
    </div>
  );
}

function Insight({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div className="rounded-md border border-line bg-paper p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p><p className="mt-1 text-lg font-semibold text-navy">{value}</p><p className="mt-1 text-xs text-muted">{detail}</p></div>;
}

function Info({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <article className="rounded-md border border-line bg-card p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 font-serif text-2xl text-navy">{value}</p>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </article>
  );
}

function SemanticScore({ value, composite = false, profile, knownCodes = [] }: { value: string; composite?: boolean; profile?: { reportLevelColors?: Record<string, string> }; knownCodes?: string[] }) {
  if (!composite) return <span className="text-blue-800">{value}</span>;
  const parts = value.split(/\s*·\s*/);
  return <>{parts.map((part, index) => { const points = /p(?:ts?)?$/i.test(part); const levelToken = /\b[A-Z]{1,5}\d{1,3}\b/i.test(part); const color = profile && !points && (index > 0 || levelToken) ? reportLevelColor(part, profile, knownCodes) : undefined; return <span key={`${index}-${part}`} className={index === 0 && !levelToken ? "text-blue-800" : points ? "text-purple-800" : ""} style={color ? { color } : undefined}>{index ? <span className="px-0.5 text-muted">·</span> : null}{part}</span>; })}</>;
}

function Chart({ title, data }: { title: string; data: Array<{ name: string; mean: number }> }) {
  return (
    <article className="rounded-md border border-line bg-card p-4">
      <h2 className="font-serif text-xl text-navy">{title}</h2>
      <div className="mt-3 h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data}>
            <CartesianGrid stroke="#e3dac8" vertical={false} />
            <XAxis dataKey="name" tick={{ fill: "#6b6258", fontSize: 12 }} />
            <YAxis domain={[0, 100]} tick={{ fill: "#6b6258", fontSize: 12 }} />
            <Tooltip />
            <Bar dataKey="mean" fill="#0e2a4a" radius={3} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </article>
  );
}
