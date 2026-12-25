import { useEffect, useState } from "react";
import { todayTomorrowHoliday } from "@/lib/school/holiday-wishes";

// Shared navy dashboard header band (same style as the parent dashboard /
// portal Overview) used at the top of every scanned (QR) report page and
// again on the parent dashboard below the report card.
// The top header carries the dashboard "3 short lines" (☰) menu at the
// top left, like the main portal drawer: it jumps to every part of the
// scanned page (report card, previous reports, download, write to
// teachers, parent dashboard sections) and to the school portal.
const MENU: Array<{ icon: string; label: string; sub: string; href?: string; tab?: string }> = [
  { icon: "📋", label: "Report card", sub: "This term's official report", href: "#scanned-report-card" },
  { icon: "🗂️", label: "Previous report cards", sub: "Earlier years & terms", href: "#previous-reports" },
  { icon: "⬇️", label: "Download / print", sub: "PDF copy for your records", href: "#download-report" },
  { icon: "✉️", label: "Write email / message to teachers", sub: "Message your child's teachers", href: "#write-teachers" },
  { icon: "👨‍👩‍👧", label: "Parent dashboard", sub: "Calendar, account, notices & contacts", href: "#parent-dashboard" },
  { icon: "📅", label: "Calendar & term dates", sub: "Holidays and school terms", tab: "calendar" },
  { icon: "🔑", label: "Create parent account", sub: "Phone number required", tab: "account" },
  { icon: "🔔", label: "Notifications & newsletters", sub: "Latest school notices", tab: "notices" },
  { icon: "📞", label: "Update contact details", sub: "Add / change phone & email", tab: "contact" },
];

export function ScannedReportHeader({ eyebrow, learnerName, schoolName, subtitle, rounded = true, headingLevel = 1, showMenu = false }: {
  eyebrow: string;
  learnerName: string;
  schoolName?: string;
  subtitle: string;
  rounded?: boolean;
  headingLevel?: 1 | 2;
  showMenu?: boolean;
}) {
  const hol = todayTomorrowHoliday();
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [menuOpen]);
  function go(item: (typeof MENU)[number]) {
    setMenuOpen(false);
    if (item.tab) {
      window.dispatchEvent(new CustomEvent("mukuyu-parent-tab", { detail: item.tab }));
      document.getElementById("parent-dashboard")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else if (item.href) {
      document.querySelector(item.href)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
  return (
    <header className={`relative bg-gradient-to-br from-navy via-[#16294d] to-[#3b1d3a] px-4 py-5 text-white shadow-card print:hidden sm:px-6 ${rounded ? "mb-4 overflow-hidden rounded-3xl border border-line" : ""}`}>
      <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-amber-400/10" />
      <div aria-hidden className="pointer-events-none absolute -bottom-14 right-24 h-32 w-32 rounded-full bg-white/5" />
      <div className="relative">
        <div className="flex items-start gap-3">
          {showMenu && (
            <button type="button" onClick={() => setMenuOpen(true)} aria-label="Open dashboard menu" aria-expanded={menuOpen} aria-controls="scanned-dashboard-menu"
              className="mt-0.5 flex h-11 w-11 shrink-0 flex-col items-center justify-center gap-[5px] rounded-xl border border-white/25 bg-white/10 shadow-sm transition hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
              <span aria-hidden className="block h-[3px] w-5 rounded-full bg-white" />
              <span aria-hidden className="block h-[3px] w-5 rounded-full bg-amber-300" />
              <span aria-hidden className="block h-[3px] w-5 rounded-full bg-white" />
            </button>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">{eyebrow} · {schoolName || "MUKUYU JUNIOR SECONDARY SCHOOL"}</p>
            <Heading className="mt-1 font-serif text-2xl font-bold sm:text-3xl">👨‍👩‍👧 Welcome, parent of {learnerName}{hol.today && <span className="font-bold text-red-400"> — Today: {hol.today.occasion.emoji} {hol.today.occasion.name}</span>}{!hol.today && hol.tomorrow && <span className="font-bold text-red-400"> — Tomorrow: {hol.tomorrow.occasion.emoji} {hol.tomorrow.occasion.name}</span>}</Heading>
            <p className="mt-1 text-sm text-white/80">{subtitle}</p>
          </div>
        </div>
        <a href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer" className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-amber-400 px-4 py-3 text-center font-bold text-navy shadow hover:bg-amber-300">🌐 Access the school portal / website<br /><span className="underline">mukuyujs.schoolportal.eu.cc</span></a>
        <p className="mt-1 text-center text-xs text-white/70">Sign in as PARENTS with your parent account to see results, notices and more.</p>
        {showMenu && (
          <nav className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Scanned report quick links">
            {MENU.slice(0, 5).map((item) => (
              <button key={item.label} type="button" onClick={() => go(item)} className="shrink-0 rounded-full border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/20">{item.icon} {item.label}</button>
            ))}
          </nav>
        )}
      </div>
      {showMenu && menuOpen && (
        <div className="fixed inset-0 z-50 print:hidden" role="dialog" aria-modal="true" aria-label="Parent dashboard menu">
          <button type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)} className="absolute inset-0 h-full w-full bg-navy/60 backdrop-blur-[2px]" />
          <aside id="scanned-dashboard-menu" className="absolute left-0 top-0 flex h-full w-[min(20rem,88vw)] flex-col overflow-y-auto bg-gradient-to-b from-navy via-[#16294d] to-[#241239] p-4 text-white shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-300">Parent dashboard</p>
                <p className="mt-1 font-serif text-xl font-bold leading-tight">{schoolName || "MUKUYU JUNIOR SECONDARY SCHOOL"}</p>
                <p className="mt-0.5 text-sm text-white/75">Parent of {learnerName}</p>
              </div>
              <button type="button" onClick={() => setMenuOpen(false)} aria-label="Close dashboard menu" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/10 text-lg font-bold hover:bg-white/20">✕</button>
            </div>
            <nav className="mt-5 grid gap-1.5" aria-label="Dashboard">
              {MENU.map((item) => (
                <button key={item.label} type="button" onClick={() => go(item)} className="flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300">
                  <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-lg">{item.icon}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold leading-tight">{item.label}</span>
                    <span className="block text-xs text-white/65">{item.sub}</span>
                  </span>
                  <span aria-hidden className="ml-auto text-white/50">›</span>
                </button>
              ))}
              <a href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer" className="mt-2 flex items-center gap-3 rounded-2xl bg-amber-400 px-3 py-3 text-left text-navy shadow transition hover:bg-amber-300">
                <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy/10 text-lg">🌐</span>
                <span>
                  <span className="block text-sm font-extrabold leading-tight">Access the school portal</span>
                  <span className="block text-xs font-semibold underline">mukuyujs.schoolportal.eu.cc</span>
                </span>
              </a>
            </nav>
            <p className="mt-auto pt-5 text-center text-xs text-white/60">{schoolName || "MUKUYU JUNIOR SECONDARY SCHOOL"}<br />Sign in as PARENTS on the portal.</p>
          </aside>
        </div>
      )}
    </header>
  );
}
