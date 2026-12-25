import { todayTomorrowHoliday } from "@/lib/school/holiday-wishes";

// Shared navy dashboard header band (same style as the parent dashboard /
// portal Overview) used at the top of every scanned (QR) report page and
// again on the parent dashboard below the report card.
export function ScannedReportHeader({ eyebrow, learnerName, schoolName, subtitle, rounded = true, headingLevel = 1 }: {
  eyebrow: string;
  learnerName: string;
  schoolName?: string;
  subtitle: string;
  rounded?: boolean;
  headingLevel?: 1 | 2;
}) {
  const hol = todayTomorrowHoliday();
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <header className={`bg-gradient-to-br from-navy via-[#16294d] to-[#3b1d3a] px-4 py-5 text-white shadow-card print:hidden sm:px-6 ${rounded ? "mb-4 overflow-hidden rounded-3xl border border-line" : ""}`}>
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">{eyebrow} · {schoolName || "MUKUYU JUNIOR SECONDARY SCHOOL"}</p>
      <Heading className="mt-1 font-serif text-2xl font-bold sm:text-3xl">👨‍👩‍👧 Welcome, parent of {learnerName}{hol.today && <span className="font-bold text-red-400"> — Today: {hol.today.occasion.emoji} {hol.today.occasion.name}</span>}{!hol.today && hol.tomorrow && <span className="font-bold text-red-400"> — Tomorrow: {hol.tomorrow.occasion.emoji} {hol.tomorrow.occasion.name}</span>}</Heading>
      <p className="mt-1 text-sm text-white/80">{subtitle}</p>
      <a href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer" className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-amber-400 px-4 py-3 text-center font-bold text-navy shadow hover:bg-amber-300">🌐 Access the school portal / website<br /><span className="underline">mukuyujs.schoolportal.eu.cc</span></a>
      <p className="mt-1 text-center text-xs text-white/70">Sign in as PARENTS with your parent account to see results, notices and more.</p>
    </header>
  );
}
