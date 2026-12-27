import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScannedReportHeader } from "@/components/school/scanned-report-header";
import { getPublicParentDashboard, requestParentLoginCode, submitParentContactUpdate, verifyParentLoginCode } from "@/lib/school/api";
import { todayTomorrowHoliday } from "@/lib/school/holiday-wishes";
import { btnClass, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
type Notice={id:string;title:string;body:string;kind:string;scopeLabel:string;createdAt:string};
type Tab="calendar"|"account"|"notices"|"contact"|"media";
// The calendar is the heaviest panel (month grid, year strip, term tables,
// downloads). Load it as its own chunk and memoise it so switching between
// the other tabs never re-renders it — that re-render was the main tab lag
// on low-end phones, together with the animated holiday overlay repainting
// over the page. Prefetched when the browser is idle (see effect below).
const MediaPanel = lazy(() => import("@/components/school/media-panel").then((m) => ({ default: m.MediaPanel })));
const HolidayCalendar = lazy(() => import("@/components/school/holiday-calendar").then((m) => ({ default: m.HolidayCalendar })));
const CalendarPanel = memo(function CalendarPanel({ schoolName, motto }: { schoolName?: string; motto?: string }) {
  return <Suspense fallback={<p className="p-4 text-sm text-muted">Loading calendar &amp; term dates…</p>}><HolidayCalendar schoolName={schoolName} motto={motto} /></Suspense>;
});
// Dashboard style (same as the main portal Overview): navy header band,
// summary/quick-action cards, pill section tabs and card panels.
export function ScannedParentDashboard({code,learnerName,schoolName,motto}:{code:string;learnerName:string;schoolName?:string;motto?:string}){
 const [tab,setTab]=useState<Tab>("calendar");
 const [visited,setVisited]=useState<ReadonlySet<Tab>>(()=>new Set<Tab>()); const dashRef=useRef<HTMLElement|null>(null);
 // Tap feedback (button colour) is urgent; mounting the heavy panel is a
 // transition so Chrome paints the tap first instead of freezing on it.
 const openTab=useCallback((t:Tab)=>{setTab(t);setVisited(v=>v.has(t)?v:new Set(v).add(t))},[]);
 // Mount the default Calendar panel only when the dashboard nears the
 // viewport — mounting it on page load blocked taps on phone Chrome.
 useEffect(()=>{const mount=()=>setVisited(v=>v.has("calendar")?v:new Set(v).add("calendar"));
  const el=dashRef.current;if(!el||typeof IntersectionObserver==="undefined"){mount();return}
  const io=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){mount();io.disconnect()}},{rootMargin:"600px"});
  io.observe(el);const fallback=window.setTimeout(mount,2500);return()=>{io.disconnect();clearTimeout(fallback)}},[]);
 const [notices,setNotices]=useState<Notice[]|null>(null);
 const [name,setName]=useState(""),[phone,setPhone]=useState(""),[email,setEmail]=useState(""),[otp,setOtp]=useState(""),[sent,setSent]=useState(false),[busy,setBusy]=useState(false),[msg,setMsg]=useState(""),[err,setErr]=useState("");
 const [rel,setRel]=useState("Parent"),[note,setNote]=useState("");
 useEffect(()=>{const f=(e:Event)=>{const t=(e as CustomEvent).detail as Tab;if(["calendar","account","notices","contact","media"].includes(t))openTab(t)};window.addEventListener("mukuyu-parent-tab",f);return()=>window.removeEventListener("mukuyu-parent-tab",f)},[openTab]);
 const noticesReq=useRef<Promise<void>|null>(null);
 const loadNotices=useCallback(()=>{if(notices!==null||noticesReq.current)return;noticesReq.current=getPublicParentDashboard({data:{code}}).then(r=>setNotices(r.notices)).catch(()=>setNotices([])).finally(()=>{noticesReq.current=null})},[code,notices]);
 useEffect(()=>{const conn=(navigator as unknown as {connection?:{saveData?:boolean;effectiveType?:string}}).connection;
 if(conn?.saveData||(conn?.effectiveType&&conn.effectiveType!=="4g"))return; // slow phone data: prefetch steals bandwidth + main thread from taps
 let id=0;const run=()=>{loadNotices();void import("@/components/school/holiday-calendar").catch(()=>{})};
 const ric=(window as unknown as {requestIdleCallback?:(cb:()=>void,o?:{timeout:number})=>number}).requestIdleCallback;
 if(ric)id=ric(run,{timeout:8000});else id=window.setTimeout(run,6000);
 return()=>{const cic=(window as unknown as {cancelIdleCallback?:(n:number)=>void}).cancelIdleCallback;if(cic&&ric)cic(id);else clearTimeout(id)}},[loadNotices]);
 useEffect(()=>{if(tab==="notices")loadNotices()},[tab,loadNotices]);
 const hol=useMemo(()=>todayTomorrowHoliday(),[]);
 const cards:{key:Tab;icon:string;title:string;sub:string;accent:string}[]=[
  {key:"calendar",icon:"📅",title:"Calendar & term dates",sub:hol.today?`Today: ${hol.today.occasion.emoji} ${hol.today.occasion.name}`:hol.next?`Next: ${hol.next.occasion.emoji} ${hol.next.occasion.name} · ${hol.next.label.toLowerCase()}`:"Holidays & school terms",accent:"from-emerald-600 to-teal-700"},
  {key:"account",icon:"👨‍👩‍👧",title:"Create parent account",sub:"Phone number required",accent:"from-navy to-blue-800"},
  {key:"notices",icon:"🔔",title:"Notifications & newsletters",sub:notices?`${notices.length} notice${notices.length===1?"":"s"} for parents`:"School notices for parents",accent:"from-amber-500 to-orange-600"},
  {key:"contact",icon:"📞",title:"Update contact details",sub:"Add / change phone & email",accent:"from-rose-600 to-red-700"},
  {key:"media",icon:"🎵",title:"Music, Videos & TV",sub:"Full songs · videos · free live TV",accent:"from-fuchsia-600 to-purple-700"}];
 const headings:Record<Tab,{eyebrow:string;title:string;sub:string}>={
  calendar:{eyebrow:"School calendar",title:"Holidays & term dates",sub:"Kenya public holidays, Muslim holidays and Ministry of Education term dates — download or print the year you want."},
  account:{eyebrow:"Parent account",title:"Create your parent account",sub:"Use the phone number the school has for you — it is required, not optional. A verification code is sent to your email."},
  notices:{eyebrow:"School notices",title:"Notifications & newsletters",sub:"Latest notices for parents. Create a parent account to also receive them in your portal and email."},
  contact:{eyebrow:"Contact details",title:"Request contact update",sub:"Sent to the school office for verification before your records change."},
  media:{eyebrow:"Entertainment",title:"Music, Videos & TV",sub:"Full songs (not 30-second previews), music videos and free live TV — all inside this page."}};
 async function account(e:React.FormEvent){e.preventDefault();setBusy(true);setErr("");try{
   if(!phone.trim())throw new Error("Phone number is required — it cannot be left blank.");
   if(!sent){const r=await requestParentLoginCode({data:{email,learnerName,parentName:name,phoneNumber:phone}});if(!r.matched)throw new Error("We could not verify these details against school contact records. Use the Contact tab to request an update, or contact the office.");setSent(true);setMsg("Verification code sent to your email (10 minutes).");}
   else{await verifyParentLoginCode({data:{email,code:otp}});setMsg("Account ready! Open mukuyujs.schoolportal.eu.cc and sign in as PARENTS.");}
 }catch(x){setErr(errText(x))}finally{setBusy(false)}}
 async function contact(e:React.FormEvent){e.preventDefault();setBusy(true);setErr("");try{
   if(!phone.trim())throw new Error("Phone number is required — it cannot be left blank.");
   await submitParentContactUpdate({data:{code,parentName:name,phone,email,relationship:rel,note}});setMsg("Request sent to the school office. They will add/update your contact details.");
 }catch(x){setErr(errText(x))}finally{setBusy(false)}}
 const h=headings[tab];
 return <section ref={dashRef} id="parent-dashboard" className="mt-5 scroll-mt-4 overflow-hidden rounded-3xl border border-line bg-[#f7f1e3] shadow-card print:hidden" aria-label="Parent dashboard">
  {/* Same navy dashboard header band as the top of the scanned report page */}
  <ScannedReportHeader rounded={false} headingLevel={2} eyebrow="Parent dashboard" learnerName={learnerName} schoolName={schoolName} subtitle={`Calendar & term dates, parent account, school notices and contact updates${motto?` · ${motto}`:""}.`} />
  <div className="space-y-4 p-4 sm:p-5">
   {/* Summary / quick-action cards, like dashboard stat cards */}
   <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
    {cards.map(c=><button key={c.key} type="button" onClick={()=>openTab(c.key)} data-tab-bg={c.key==="notices"?"notifications":c.key} aria-current={tab===c.key?"page":undefined} className={`touch-manipulation select-none rounded-2xl border bg-card p-3 text-left shadow-card active:scale-[0.98] ${tab===c.key?"border-navy ring-2 ring-navy/30":"border-line"}`}>
      <span className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${c.accent} text-xl shadow`} aria-hidden>{c.icon}</span>
      <span className="mt-2 block font-serif text-base font-bold leading-tight text-navy">{c.title}</span>
      <span className="mt-0.5 block text-xs text-muted">{c.sub}</span>
      {tab===c.key&&<span className="mt-1 block text-xs font-bold text-red-700">● Open now</span>}
    </button>)}
   </div>
   {/* Pill section tabs, like Overview / Performance / Data quality */}
   <nav className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="Parent dashboard sections">
    {cards.map(c=><button key={c.key} type="button" onClick={()=>openTab(c.key)} aria-current={tab===c.key?"location":undefined} className={`flex min-h-16 touch-manipulation select-none items-center justify-center gap-2 rounded-xl border-4 border-red-600 px-3 py-3 text-center text-base font-extrabold leading-tight shadow-md active:scale-[0.98] focus:outline-none focus:ring-4 focus:ring-red-300 sm:text-lg ${tab===c.key?"bg-navy text-paper ring-2 ring-red-600/40":"bg-white text-navy hover:bg-red-50"}`}><span aria-hidden className="text-xl">{c.icon}</span><span>{c.title}</span></button>)}
   </nav>
   {msg&&<p className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900" role="status">✅ {msg}</p>}
   {err&&<p className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-semibold text-bad" role="alert">⚠️ {err}</p>}
   {/* Active section panel */}
   <section className="rounded-2xl border border-info/20 bg-gradient-to-br from-card via-card to-info/5 p-4 shadow-card">
    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brass">{h.eyebrow}</p>
    <h3 className="mt-1 font-serif text-2xl text-navy">{h.title}</h3>
    <p className="mb-4 mt-1 max-w-2xl text-sm text-muted">{h.sub}</p>
  {tab==="calendar"&&!visited.has("calendar")&&<p className="p-4 text-sm text-muted">Loading calendar &amp; term dates…</p>}{visited.has("calendar")&&<div hidden={tab!=="calendar"}><CalendarPanel schoolName={schoolName} motto={motto}/></div>}
  {visited.has("account")&&<div hidden={tab!=="account"}><form className="grid gap-3 sm:grid-cols-2" onSubmit={account}>
    <label className="text-sm font-semibold text-navy">Your full name<input required className={inputClass+" mt-1 block w-full"} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Phone number <span className="text-red-700">(required — not optional)</span><input required type="tel" autoComplete="tel" placeholder="07XX XXX XXX" className={inputClass+" mt-1 block w-full"} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Email address<input required type="email" className={inputClass+" mt-1 block w-full"} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Learner<input disabled className={inputClass+" mt-1 block w-full bg-slate-50"} value={learnerName}/></label>
    {sent&&<label className="text-sm font-semibold text-navy sm:col-span-2">Verification code from email<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} className={inputClass+" mt-1 block w-full tracking-[0.3em]"} value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g,"").slice(0,6))}/></label>}
    <div className="sm:col-span-2"><button className={btnClass} disabled={busy}>{busy?"Please wait…":sent?"Verify & create account":"Send verification code"}</button>
    <p className="mt-2 text-xs text-muted">Phone is recorded for school contact and must match school records. Already have an account? <a className="font-bold underline" href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer">Sign in as PARENTS at mukuyujs.schoolportal.eu.cc</a>.</p></div></form></div>}
  {visited.has("notices")&&<div className={`${tab!=="notices"?"hidden":"grid"} gap-3`}>{notices===null?<p className="text-sm text-muted">Loading notices…</p>:notices.length?notices.map(n=><article key={n.id} className={`rounded-2xl border border-line border-l-4 bg-white p-4 shadow-card ${n.kind==="newsletter"?"border-l-amber-500":"border-l-navy"}`}><p className="text-xs font-bold uppercase tracking-wide text-muted">{n.kind==="newsletter"?"📰 Newsletter":"🔔 Notification"} · {n.scopeLabel} · {new Date(n.createdAt).toLocaleDateString()}</p><h4 className="mt-1 font-serif text-lg font-bold text-navy">{n.title}</h4><p className="whitespace-pre-wrap text-sm">{n.body}</p></article>):<p className="rounded-xl bg-paper p-4 text-sm text-muted">No parent notifications or newsletters yet. Create a parent account to receive them in your portal and email.</p>}</div>}
  {visited.has("contact")&&<div hidden={tab!=="contact"}><form className="grid gap-3 sm:grid-cols-2" onSubmit={contact}>
    <label className="text-sm font-semibold text-navy">Your full name<input required className={inputClass+" mt-1 block w-full"} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Phone number <span className="text-red-700">(required)</span><input required type="tel" className={inputClass+" mt-1 block w-full"} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Email (optional)<input type="email" className={inputClass+" mt-1 block w-full"} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Relationship<select className={inputClass+" mt-1 block w-full"} value={rel} onChange={e=>setRel(e.target.value)}><option>Parent</option><option>Mother</option><option>Father</option><option>Guardian</option><option>Other</option></select></label>
    <label className="text-sm font-semibold text-navy sm:col-span-2">What should the school add/update?<textarea maxLength={800} className={inputClass+" mt-1 block min-h-24 w-full"} value={note} onChange={e=>setNote(e.target.value)} placeholder="e.g. Add this as my WhatsApp number / change my old number"/></label>
    <div className="sm:col-span-2"><button className={btnClass} disabled={busy}>{busy?"Sending…":"Request contact update"}</button><p className="mt-2 text-xs text-muted">Sent to the school office (Parents Feedback inbox) for verification before records change.</p></div></form></div>}
  {visited.has("media")&&<div hidden={tab!=="media"}><Suspense fallback={<p className="p-4 text-sm text-muted">Loading music, videos &amp; TV…</p>}><MediaPanel /></Suspense></div>}
   </section>
   <p className="border-t border-line pt-3 text-center text-sm font-semibold text-navy">{schoolName||"MUKUYU JUNIOR SECONDARY SCHOOL"}<br/><a className="font-bold text-blue-700 underline" href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer">https://mukuyujs.schoolportal.eu.cc</a></p>
  </div>
 </section>;
}
