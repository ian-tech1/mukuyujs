import { useEffect, useState } from "react";
import { HolidayCalendar } from "@/components/school/holiday-calendar";
import { getPublicParentDashboard, requestParentLoginCode, submitParentContactUpdate, verifyParentLoginCode } from "@/lib/school/api";
import { todayTomorrowHoliday } from "@/lib/school/holiday-wishes";
import { btnClass, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
type Notice={id:string;title:string;body:string;kind:string;scopeLabel:string;createdAt:string};
type Tab="calendar"|"account"|"notices"|"contact";
// Dashboard style (same as the main portal Overview): navy header band,
// summary/quick-action cards, pill section tabs and card panels.
export function ScannedParentDashboard({code,learnerName,schoolName,motto}:{code:string;learnerName:string;schoolName?:string;motto?:string}){
 const [tab,setTab]=useState<Tab>("calendar");
 const [notices,setNotices]=useState<Notice[]|null>(null);
 const [name,setName]=useState(""),[phone,setPhone]=useState(""),[email,setEmail]=useState(""),[otp,setOtp]=useState(""),[sent,setSent]=useState(false),[busy,setBusy]=useState(false),[msg,setMsg]=useState(""),[err,setErr]=useState("");
 const [rel,setRel]=useState("Parent"),[note,setNote]=useState("");
 useEffect(()=>{if(tab==="notices"&&notices===null)getPublicParentDashboard({data:{code}}).then(r=>setNotices(r.notices)).catch(()=>setNotices([]))},[tab,code,notices]);
 const hol=todayTomorrowHoliday();
 const cards:{key:Tab;icon:string;title:string;sub:string;accent:string}[]=[
  {key:"calendar",icon:"📅",title:"Calendar & term dates",sub:hol.today?`Today: ${hol.today.occasion.emoji} ${hol.today.occasion.name}`:hol.next?`Next: ${hol.next.occasion.emoji} ${hol.next.occasion.name} · ${hol.next.label.toLowerCase()}`:"Holidays & school terms",accent:"from-emerald-600 to-teal-700"},
  {key:"account",icon:"👨‍👩‍👧",title:"Create parent account",sub:"Phone number required",accent:"from-navy to-blue-800"},
  {key:"notices",icon:"🔔",title:"Notifications & newsletters",sub:notices?`${notices.length} notice${notices.length===1?"":"s"} for parents`:"School notices for parents",accent:"from-amber-500 to-orange-600"},
  {key:"contact",icon:"📞",title:"Update contact details",sub:"Add / change phone & email",accent:"from-rose-600 to-red-700"}];
 const headings:Record<Tab,{eyebrow:string;title:string;sub:string}>={
  calendar:{eyebrow:"School calendar",title:"Holidays & term dates",sub:"Kenya public holidays, Muslim holidays and Ministry of Education term dates — download or print the year you want."},
  account:{eyebrow:"Parent account",title:"Create your parent account",sub:"Use the phone number the school has for you — it is required, not optional. A verification code is sent to your email."},
  notices:{eyebrow:"School notices",title:"Notifications & newsletters",sub:"Latest notices for parents. Create a parent account to also receive them in your portal and email."},
  contact:{eyebrow:"Contact details",title:"Request contact update",sub:"Sent to the school office for verification before your records change."}};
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
 return <section className="mt-5 overflow-hidden rounded-3xl border border-line bg-[#f7f1e3] shadow-card print:hidden" aria-label="Parent dashboard">
  {/* Navy dashboard header band, like the portal Overview */}
  <header className="bg-gradient-to-br from-navy via-[#16294d] to-[#3b1d3a] px-4 py-5 text-white sm:px-6">
   <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">Parent dashboard · {schoolName||"MUKUYU JUNIOR SECONDARY SCHOOL"}</p>
   <h2 className="mt-1 font-serif text-2xl font-bold sm:text-3xl">👨‍👩‍👧 Welcome, parent of {learnerName}{hol.today&&<span className="font-bold text-red-400"> — Today: {hol.today.occasion.emoji} {hol.today.occasion.name}</span>}</h2>
   <p className="mt-1 text-sm text-white/80">Calendar & term dates, parent account, school notices and contact updates{motto?` · ${motto}`:""}.</p>
   <a href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer" className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-amber-400 px-4 py-3 text-center font-bold text-navy shadow hover:bg-amber-300">🌐 Access the school portal / website<br/><span className="underline">mukuyujs.schoolportal.eu.cc</span></a>
   <p className="mt-1 text-center text-xs text-white/70">Sign in as PARENTS with your parent account to see results, notices and more.</p>
  </header>
  <div className="space-y-4 p-4 sm:p-5">
   {/* Summary / quick-action cards, like dashboard stat cards */}
   <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
    {cards.map(c=><button key={c.key} type="button" onClick={()=>setTab(c.key)} aria-current={tab===c.key?"page":undefined} className={`rounded-2xl border bg-card p-3 text-left shadow-card transition hover:-translate-y-0.5 ${tab===c.key?"border-navy ring-2 ring-navy/30":"border-line"}`}>
      <span className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${c.accent} text-xl shadow`} aria-hidden>{c.icon}</span>
      <span className="mt-2 block font-serif text-base font-bold leading-tight text-navy">{c.title}</span>
      <span className="mt-0.5 block text-xs text-muted">{c.sub}</span>
      {tab===c.key&&<span className="mt-1 block text-xs font-bold text-red-700">● Open now</span>}
    </button>)}
   </div>
   {/* Pill section tabs, like Overview / Performance / Data quality */}
   <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Parent dashboard sections">
    {cards.map(c=><button key={c.key} type="button" onClick={()=>setTab(c.key)} aria-current={tab===c.key?"location":undefined} className={`shrink-0 rounded-full px-4 py-2.5 text-sm font-semibold ${tab===c.key?"bg-navy text-paper shadow-sm":"bg-paper text-navy hover:bg-info/10"}`}>{c.icon} {c.title}</button>)}
   </nav>
   {msg&&<p className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900" role="status">✅ {msg}</p>}
   {err&&<p className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-semibold text-bad" role="alert">⚠️ {err}</p>}
   {/* Active section panel */}
   <section className="rounded-2xl border border-info/20 bg-gradient-to-br from-card via-card to-info/5 p-4 shadow-card">
    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brass">{h.eyebrow}</p>
    <h3 className="mt-1 font-serif text-2xl text-navy">{h.title}</h3>
    <p className="mb-4 mt-1 max-w-2xl text-sm text-muted">{h.sub}</p>
  {tab==="calendar"&&<HolidayCalendar schoolName={schoolName} motto={motto}/>}
  {tab==="account"&&<form className="grid gap-3 sm:grid-cols-2" onSubmit={account}>
    <label className="text-sm font-semibold text-navy">Your full name<input required className={inputClass+" mt-1 block w-full"} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Phone number <span className="text-red-700">(required — not optional)</span><input required type="tel" autoComplete="tel" placeholder="07XX XXX XXX" className={inputClass+" mt-1 block w-full"} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Email address<input required type="email" className={inputClass+" mt-1 block w-full"} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Learner<input disabled className={inputClass+" mt-1 block w-full bg-slate-50"} value={learnerName}/></label>
    {sent&&<label className="text-sm font-semibold text-navy sm:col-span-2">Verification code from email<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} className={inputClass+" mt-1 block w-full tracking-[0.3em]"} value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g,"").slice(0,6))}/></label>}
    <div className="sm:col-span-2"><button className={btnClass} disabled={busy}>{busy?"Please wait…":sent?"Verify & create account":"Send verification code"}</button>
    <p className="mt-2 text-xs text-muted">Phone is recorded for school contact and must match school records. Already have an account? <a className="font-bold underline" href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer">Sign in as PARENTS at mukuyujs.schoolportal.eu.cc</a>.</p></div></form>}
  {tab==="notices"&&<div className="grid gap-3">{notices===null?<p className="text-sm text-muted">Loading notices…</p>:notices.length?notices.map(n=><article key={n.id} className={`rounded-2xl border border-line border-l-4 bg-white p-4 shadow-card ${n.kind==="newsletter"?"border-l-amber-500":"border-l-navy"}`}><p className="text-xs font-bold uppercase tracking-wide text-muted">{n.kind==="newsletter"?"📰 Newsletter":"🔔 Notification"} · {n.scopeLabel} · {new Date(n.createdAt).toLocaleDateString()}</p><h4 className="mt-1 font-serif text-lg font-bold text-navy">{n.title}</h4><p className="whitespace-pre-wrap text-sm">{n.body}</p></article>):<p className="rounded-xl bg-paper p-4 text-sm text-muted">No parent notifications or newsletters yet. Create a parent account to receive them in your portal and email.</p>}</div>}
  {tab==="contact"&&<form className="grid gap-3 sm:grid-cols-2" onSubmit={contact}>
    <label className="text-sm font-semibold text-navy">Your full name<input required className={inputClass+" mt-1 block w-full"} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Phone number <span className="text-red-700">(required)</span><input required type="tel" className={inputClass+" mt-1 block w-full"} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Email (optional)<input type="email" className={inputClass+" mt-1 block w-full"} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Relationship<select className={inputClass+" mt-1 block w-full"} value={rel} onChange={e=>setRel(e.target.value)}><option>Parent</option><option>Mother</option><option>Father</option><option>Guardian</option><option>Other</option></select></label>
    <label className="text-sm font-semibold text-navy sm:col-span-2">What should the school add/update?<textarea maxLength={800} className={inputClass+" mt-1 block min-h-24 w-full"} value={note} onChange={e=>setNote(e.target.value)} placeholder="e.g. Add this as my WhatsApp number / change my old number"/></label>
    <div className="sm:col-span-2"><button className={btnClass} disabled={busy}>{busy?"Sending…":"Request contact update"}</button><p className="mt-2 text-xs text-muted">Sent to the school office (Parents Feedback inbox) for verification before records change.</p></div></form>}
   </section>
   <p className="border-t border-line pt-3 text-center text-sm font-semibold text-navy">{schoolName||"MUKUYU JUNIOR SECONDARY SCHOOL"}<br/><a className="font-bold text-blue-700 underline" href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer">https://mukuyujs.schoolportal.eu.cc</a></p>
  </div>
 </section>;
}
