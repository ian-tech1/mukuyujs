import { useEffect, useState, type CSSProperties } from "react";
import { SchoolLogo } from "@/components/school/logo";
import { liveReportLinks } from "@/lib/school/brand";
import type { Band, Decorated, Exam, Grade, Profile, ReportExtras, Stream, Subject } from "@/lib/school/model";
import { fmt, formatReportMark } from "@/lib/school/model";
import { remarkBody, reportFootnote } from "@/lib/school/extras";
import { reportCardColors, reportLevelColor, reportLevelColorMap, reportMarkSegments, type ReportCardColors } from "@/lib/school/report-card-presentation";
import { selectReportCardLinks } from "@/lib/school/report-link";

export function ReportSheet({
  profile,
  grade,
  stream,
  subjects,
  bands = [],
  exams: allExams,
  row,
  closingDate,
  openingDate,
  title,
  extras,
  includeAllExams = false,
  showDates = true,
  markOptions,
  onMarkOptionsChange,
}: {
  profile: Profile;
  grade: Grade;
  stream?: Stream;
  subjects: Subject[];
  bands?: Band[];
  exams: Exam[];
  row: Decorated;
  closingDate?: string;
  openingDate?: string;
  title?: string;
  extras?: ReportExtras;
  includeAllExams?: boolean;
  showDates?: boolean;
  markOptions?: { showMarkLevels: boolean; showMarkPoints: boolean };
  onMarkOptionsChange?: (options: { showMarkLevels: boolean; showMarkPoints: boolean }) => void;
}) {
  const exams = includeAllExams ? allExams : allExams.slice(0, Math.max(1, Math.min(profile.reportExamCount || 2, allExams.length)));
  const visibleMarkOptions = markOptions ?? { showMarkLevels: profile.showMarkLevels !== false, showMarkPoints: Boolean(profile.showMarkPoints) };
  const termColor = profile.activeTermId === "t1" ? (profile.term1Color || "#1d4e89") : profile.activeTermId === "t2" ? (profile.term2Color || "#9a7430") : (profile.term3Color || "#1f7a4d");
  const links = liveReportLinks(profile.reportPrimaryDomain || profile.publicBaseUrl, profile.reportBackupDomain || "", row.learner.publicCode || "");
  const visibleLinks = selectReportCardLinks(links, profile.showReportPrimaryLink !== false, profile.showReportBackupLink !== false);
  const link = links[0];
  const qr = useQr(profile.showQr ? link : "");
  const logo = profile.logoData || "/logo.png";
  const closing = closingDate !== undefined ? closingDate : profile.closingDate;
  const opening = openingDate !== undefined ? openingDate : profile.resumptionDate;
  const heading = title || grade.reportTitle || profile.reportTitle;
  const footnote = reportFootnote(profile, row, subjects, extras);
  const showRank = Boolean(profile.showSubjectRank);
  const reportColors = reportCardColors(profile);
  const levelColors = reportLevelColorMap(profile, bands.map((band) => band.code));
  const tableHeadings = ["SUBJECT", ...exams.map((exam) => exam.name), "AVG", "POINTS", "LEVEL", ...(showRank ? ["POS"] : []), "REMARKS", ...(profile.showSubjectTeacherInitials ? ["TEACHER INITIALS"] : [])];
  return (
    <div>
    {onMarkOptionsChange ? <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border border-line bg-card px-3 py-2 text-xs print:hidden" role="group" aria-label="Report card mark display settings">
      <span className="font-semibold text-navy">Mark display:</span>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={visibleMarkOptions.showMarkLevels} onChange={(event) => onMarkOptionsChange({ ...visibleMarkOptions, showMarkLevels: event.target.checked })} /> Show levels</label>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={visibleMarkOptions.showMarkPoints} onChange={(event) => onMarkOptionsChange({ ...visibleMarkOptions, showMarkPoints: event.target.checked })} /> Show points</label>
    </div> : null}
    <article className="report-print-area overflow-hidden rounded-md border border-ink bg-card text-ink shadow-card">
      <header className="grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-2 border-b border-brass bg-card px-3 py-3 text-navy sm:grid-cols-[5.5rem_1fr_5.5rem] sm:px-5">
        <SchoolLogo src={logo} className="size-16 sm:size-20" />
        <div className="text-center">
          <h3 className="font-serif text-xl leading-tight sm:text-[1.625rem]">{profile.name}</h3>
          <p className="mt-1 text-[13px]">P.O. BOX {profile.poBox}</p>
          <p className="mt-1 text-[12px] leading-snug">VISION: {profile.vision}</p>
          <p className="text-[12px] leading-snug">MISSION: {profile.mission}</p>
          <p className="mt-1 font-serif text-[15px] tracking-wide text-brass">MOTTO: {profile.motto}</p>
          {profile.showSubjectTeacherInitials ? <p className="mt-1 text-[9px] font-semibold tracking-wide">SUBJECT TEACHER INITIALS: {subjects.map((subject) => extras?.initials[subject.id] ? `${subject.shortName}: ${extras.initials[subject.id]}` : "").filter(Boolean).join(" · ") || "NOT RECORDED"}</p> : null}
        </div>
        <SchoolLogo src={logo} className="size-16 sm:size-20" />
      </header>
      <div className="px-4 py-3 sm:px-6">
        <p className="mx-auto w-fit border px-4 py-1 text-center text-xs font-semibold tracking-wide text-navy sm:text-sm" style={{ borderColor: termColor, boxShadow: `inset 0 -2px 0 ${termColor}` }}>
          {heading}
        </p>
        <p className="mt-1 text-center text-xs font-bold uppercase tracking-wide text-muted">{profile.termName} · {profile.academicYear}</p>
        <div className="mt-3 grid grid-cols-1 items-start gap-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
          {profile.showQr ? (
            <div className="w-28 shrink-0 border border-line bg-white p-1 text-center">
              {qr ? <img src={qr} alt="Scan to open this report" className="mx-auto block size-24 object-contain" /> : <span className="text-xs text-muted">Loading QR…</span>}
              <span className="block whitespace-nowrap text-[8px] font-semibold leading-tight tracking-wide text-muted">SCAN &amp; OPEN REPORT</span>
            </div>
          ) : null}
          <div className="min-w-0">
            <div className="text-sm">
              <p><span className="text-muted">NAME: </span><strong>{row.learner.fullName}</strong><span className="ml-3 text-muted">ADMISSION NO: </span><strong>{row.learner.admissionNumber || "Not assigned"}</strong></p>
              <p className="mt-1"><span className="text-muted">GENDER: </span>{row.learner.gender} <span className="ml-3 text-muted">GRADE: </span>{grade.level} <span className="ml-3 text-muted">STREAM: </span>{stream?.name}</p>
              {showDates ? <><p className="report-term-date mt-1 text-xs font-semibold text-navy">CLOSING DATE: {closing || "—"}</p><p className="report-term-date text-xs font-semibold text-navy">OPENING DATE: {opening || "—"}</p></> : null}
              <p className="mt-1 text-xs italic text-muted">{profile.catNote}</p>
              {profile.showReportLinksOnCard !== false && visibleLinks.length ? <div className="mt-1 max-w-full break-all text-[9px] leading-tight text-info" aria-label="Report card links">{visibleLinks.map((url) => <p key={url}><a href={url} target="_blank" rel="noreferrer" className="underline">{url}</a></p>)}</div> : null}
            </div>
          </div>
          {profile.showChart ? <MiniChart subjects={subjects} exams={exams} row={row} /> : null}
        </div>
        <div aria-label="Report-card color key" className="mt-3 flex flex-wrap gap-2 text-[10px] font-semibold">
          <ColorKey label="CAT marks" color={reportColors.marks} />
          <ColorKey label="Total marks" color={reportColors.totalMarks} />
          <ColorKey label="Points" color={reportColors.points} />
          <ColorKey label="Levels" color={reportColors.levels} />
          <ColorKey label="Positions" color={reportColors.positions} />
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-left text-xs sm:text-sm">
            <thead className="text-paper">
              <tr>
                {tableHeadings.map((heading, index) => {
                  const color = index > 0 && index <= exams.length ? reportColors.marks
                    : heading === "AVG" ? reportColors.totalMarks
                      : heading === "POINTS" ? reportColors.points
                        : heading === "LEVEL" ? reportColors.levels
                          : heading === "POS" ? reportColors.positions : "#1d4e89";
                  return <th key={`${index}-${heading}`} className="px-2 py-2 font-semibold text-paper" style={{ backgroundColor: color }}>{heading}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {subjects.map((subject) => {
                const cell = row.cells.find((item) => item.subjectId === subject.id);
                return (
                  <tr key={subject.id} className="border-b border-line">
                    <td className="px-2 py-1.5">{subject.name}</td>
                    {exams.map((exam) => <td key={exam.id} className="px-2 py-1.5" style={reportCellStyle(reportColors.marks)}><ReportMarkValue value={formatReportMark(cell?.byExam[exam.id], bands, visibleMarkOptions.showMarkLevels, visibleMarkOptions.showMarkPoints)} colors={reportColors} levelColors={levelColors} /></td>)}
                    <td className="px-2 py-1.5 font-medium" style={reportCellStyle(reportColors.totalMarks)}>{cell?.avg == null ? "—" : fmt(cell.avg)}</td>
                    <td className="px-2 py-1.5 font-semibold" style={reportCellStyle(reportColors.points)}>{cell?.points ?? "—"}</td>
                    <td className="px-2 py-1.5 font-semibold" style={reportCellStyle(reportLevelColor(cell?.level ?? "", profile, bands.map((band) => band.code)))}>{cell?.level ?? "—"}</td>
                    {showRank ? <td className="px-2 py-1.5 font-semibold" style={reportCellStyle(reportColors.positions)}>{rankText(row.subjectRanks?.[cell?.subjectId ?? ""])}</td> : null}
                    <td className="px-2 py-1.5">{remarkBody(profile, cell?.remark, extras?.customRemarks[subject.id])}</td>
                    {profile.showSubjectTeacherInitials ? <td className="px-2 py-1.5 text-center font-semibold tracking-wide">{extras?.initials[subject.id] || "—"}</td> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {extras?.pathwayEstimate || extras?.pathwayScores ? <section className="mt-4 rounded-md border border-info/30 bg-info/5 p-3" aria-labelledby="kjsea-pathway-title">
          <h4 id="kjsea-pathway-title" className="text-xs font-bold uppercase tracking-wide text-navy">KJSEA pathway indicators</h4>
          {extras.pathwayEstimate ? <>
            <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-bad">School-based estimated pathway indicators – not official KNEC results.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <PathwayScore label="Arts & Sports Pathway" value={extras.pathwayEstimate.values.artsSports?.score ?? null} />
              <PathwayScore label="Social Sciences Pathway" value={extras.pathwayEstimate.values.socialSciences?.score ?? null} />
              <PathwayScore label="STEM Pathway" value={extras.pathwayEstimate.values.stem?.score ?? null} />
            </div>
            <p className="mt-2 text-[10px] text-muted">{rankingText(extras.pathwayEstimate.ranking)}</p>
            <p className="text-[10px] text-muted">Coverage: {extras.pathwayEstimate.coverage} · Calculated: {formatCalculationDate(extras.pathwayEstimate.calculatedAt)}</p>
          </> : null}
          {extras.pathwayScores ? <div className="mt-3 border-t border-info/20 pt-2">
            <p className="text-[10px] font-bold uppercase tracking-wide text-navy">Official KNEC pathway results</p>
            <div className="mt-1 grid gap-2 sm:grid-cols-3">
              <PathwayScore label="Arts & Sports Pathway" value={extras.pathwayScores.artsSports} />
              <PathwayScore label="Social Sciences Pathway" value={extras.pathwayScores.socialSciences} />
              <PathwayScore label="STEM Pathway" value={extras.pathwayScores.stem} />
            </div>
          </div> : null}
        </section> : null}
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_16rem]">
          <div className="text-sm">
            {profile.showPositions ? (
              <div className="space-y-0.5 text-xs">
                {exams.map((exam) => (
                  <p key={exam.id}>
                    <NumberColorText text={`${row.streamByExam[exam.id]?.position ?? "—"} out of ${row.streamByExam[exam.id]?.outOf ?? "—"} ${row.streamByExam[exam.id]?.label ?? ""} · ${row.genderByExam[exam.id]?.position ?? "—"} out of ${row.genderByExam[exam.id]?.outOf ?? "—"} ${row.genderByExam[exam.id]?.label ?? ""} ${exam.name}`} color={profile.reportCatPositionColor || reportColors.positions} underline={profile.underlineCatPositions !== false} lineStyle={profile.catPositionLineStyle || "solid"} />
                  </p>
                ))}
              </div>
            ) : null}
            <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
              {exams.map((exam) => <Stat key={exam.id + "-total"} label={`${exam.name} total`} value={String(row.totals[exam.id] ?? "—")} emphasized color={reportColors.totalMarks} />)}
              <Stat label="Average total" value={fmt(row.avgTotal)} color={reportColors.totalMarks} />
              <Stat label="Mean" value={fmt(row.avgMean)} color={reportColors.totalMarks} />
              {exams.map((exam) => <Stat key={exam.id + "-position"} label={`${exam.name} position`} value={String(row.byExam[exam.id]?.position ?? "—")} emphasized color={reportColors.positions} />)}
              <Stat label="Out of" value={String(row.overall.outOf)} />
              <Stat label="Total points" value={String(row.totalPoints ?? "—")} color={reportColors.points} />
            </div>
            {profile.showRemarks ? <p className="mt-3 text-xs"><span className="font-semibold">HEADTEACHER / DEPUTY: </span>{row.headRemark}</p> : null}
            <p className="mt-1 text-xs"><span className="font-semibold">CLASS TEACHER: </span>{stream?.classTeacherLabel || "—"}</p>
            {profile.showRemarks ? <p className="mt-1 text-xs"><span className="font-semibold">CLASS TEACHER REMARKS: </span>{row.classRemark}</p> : null}
            {footnote ? <p className="mt-2 text-xs">{footnote}</p> : null}
            <p className="report-requirements-online-only mt-3 text-xs">{profile.requirements}</p>
            <p className="report-greeting-online-only mt-1 text-xs">{profile.greeting}</p>
            <p className="text-xs italic">{profile.homeNote}</p>
            <p className="mt-4 text-xs">PARENT'S SIGN ________________________________</p>
          </div>
          <aside className="border border-navy p-3 text-sm">
            <Row k="POSITION" v={String(row.overall.position ?? "—")} color={reportColors.positions} />
            <Row k="TOTAL POINTS" v={String(row.totalPoints ?? "—")} color={reportColors.points} />
            <Row k="LEVEL" v={row.level ?? "—"} color={reportLevelColor(row.level ?? "", profile, bands.map((band) => band.code))} />
            <Row k="REMARKS" v={profile.showRemarks ? row.headRemark ?? "—" : "—"} />
          </aside>
        </div>
      </div>
    </article>
    </div>
  );
}

function Stat({ label, value, emphasized = false, color }: { label: string; value: string; emphasized?: boolean; color?: string }) {
  return (
    <p>
      <span className="block text-xs text-black">{label}</span>
      <span className={emphasized ? "font-bold underline underline-offset-2" : "font-semibold"}><NumberColorText text={value} color={color} /></span>
    </p>
  );
}

function Row({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <p className="flex justify-between gap-3 border-b border-line py-1.5 last:border-0">
      <span className="text-xs font-semibold text-black">{k}</span>
      <span className="text-right text-xs text-black"><NumberColorText text={v} color={color} /></span>
    </p>
  );
}

function NumberColorText({ text, color, underline = false, lineStyle = "solid" }: { text: string; color?: string; underline?: boolean; lineStyle?: "solid" | "double" | "dashed" | "dotted" }) {
  const parts = text.split(/(\d+(?:\.\d+)?)/g);
  return <>{parts.map((part, index) => /^\d/.test(part) && color ? <span key={index} style={{ color, textDecoration: underline ? `underline ${lineStyle}` : "none", textDecorationColor: color, textUnderlineOffset: "2px" }}>{part}</span> : <span key={index} className="text-black">{part}</span>)}</>;
}

function ReportMarkValue({ value, colors, levelColors }: { value: string; colors: ReportCardColors; levelColors: Record<string, string> }) {
  return <span className="font-medium">{reportMarkSegments(value).map((part, index) => <span key={`${index}-${part.text}`} style={part.kind === "neutral" ? undefined : { color: part.kind === "levels" ? (part.levelCode ? levelColors[part.levelCode] : undefined) || colors.levels : colors[part.kind] }}>{part.text}</span>)}</span>;
}

function ColorKey({ label, color }: { label: string; color: string }) {
  return <span className="rounded px-2 py-1 ring-1 ring-black/10" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 10%, white)` }}>{label}</span>;
}

function reportCellStyle(color: string): CSSProperties {
  return { color, backgroundColor: `color-mix(in srgb, ${color} 10%, white)` };
}

function PathwayScore({ label, value }: { label: string; value: number | null }) {
  return <div className="rounded border border-line bg-card px-3 py-2"><span className="block text-xs font-medium text-muted">{label}</span><strong className="text-lg leading-7 text-navy">{value == null ? "—" : value.toFixed(2)}</strong><span className="ml-1 text-sm font-semibold text-navy">/ 75</span></div>;
}

function pathwayName(key: "stem" | "socialSciences" | "artsSports") {
  return key === "stem" ? "STEM" : key === "socialSciences" ? "Social Sciences" : "Arts & Sports";
}

function rankingText(ranking: Array<"stem" | "socialSciences" | "artsSports">) {
  return ["Strongest", "Second", "Third"].map((label, index) => `${label}: ${ranking[index] ? pathwayName(ranking[index]) : "—"}`).join(" · ");
}

function formatCalculationDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function rankText(slot: { position: number | null; outOf: number } | undefined) {
  if (!slot || slot.position == null) return "—";
  return `${slot.position}/${slot.outOf}`;
}

function MiniChart({ subjects, exams, row }: { subjects: Subject[]; exams: Exam[]; row: Decorated }) {
  return (
    <div className="w-full max-w-xs">
      <div className="flex h-24 items-end gap-1 border border-line bg-paper px-1 pt-2">
        {subjects.map((subject) => {
          const cell = row.cells.find((item) => item.subjectId === subject.id);
          const bars = [cell?.byExam[exams[0]?.id ?? ""], cell?.byExam[exams[1]?.id ?? ""], cell?.avg];
          const colors = ["bg-info", "bg-brass", "bg-muted"];
          return (
            <div key={subject.id} className="flex h-full flex-1 items-end gap-px">
              {bars.map((score, index) => {
                const barHeight = Math.max(2, Math.min(100, score ?? 0) * 0.78);
                const label = score == null ? "" : Number.isInteger(score) ? String(score) : String(Number(score.toFixed(1)));
                return (
                  <div key={index} className="relative flex h-full min-w-0 flex-1 items-end justify-center">
                    {label ? <span className="absolute z-10 whitespace-nowrap text-[6px] font-semibold leading-none text-ink" style={{ bottom: `${barHeight + 1}%` }}>{label}</span> : null}
                    <span className={`${colors[index]} w-full`} style={{ height: `${barHeight}%` }} />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="mt-1 grid text-center text-[8px] leading-tight text-muted print:!visible" style={{ gridTemplateColumns: `repeat(${subjects.length}, minmax(0, 1fr))` }}>
        {subjects.map((subject) => <span key={subject.id} title={subject.name} className="min-w-0 break-words">{subject.shortName || subject.name}</span>)}
      </div>
    </div>
  );
}

function useQr(text: string) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let live = true;
    import("qrcode")
      .then((mod) => mod.default.toDataURL(text, { margin: 0, width: 180, color: { dark: "#0e2a4a", light: "#ffffff" } }))
      .then((value) => {
        if (live) setUrl(value);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [text]);
  return url;
}
