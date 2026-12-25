import { useEffect, useState } from "react";
import { HolidayCalendar } from "@/components/school/holiday-calendar";
import { getPublicParentDashboard, requestParentLoginCode, submitParentContactUpdate, verifyParentLoginCode } from "@/lib/school/api";
import { btnClass, inputClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
type Notice={id:string;title:string;body:string;kind:string;scopeLabel:string;createdAt:string};
export function ScannedParentDashboard({code,learnerName,schoolName,motto}:{code:string;learnerName:string;schoolName?:string;motto?:string}){
 const [tab,setTab]=useState<"calendar"|"account"|"notices"|"contact">("calendar");
 const [notices,setNotices]=useState<Notice[]|null>(null);
 const [name,setName]=useState(""),[phone,setPhone]=useState(""),[email,setEmail]=useState(""),[otp,setOtp]=useState(""),[sent,setSent]=useState(false),[busy,setBusy]=useState(false),[msg,setMsg]=useState(""),[err,setErr]=useState("");
 const [rel,setRel]=useState("Parent"),[note,setNote]=useState("");
 useEffect(()=>{if(tab==="notices"&&notices===null)getPublicParentDashboard({data:{code}}).then(r=>setNotices(r.notices)).catch(()=>setNotices([]))},[tab,code,notices]);
 const tabs=[["calendar","📅 Calendar & term dates"],["account","👨‍👩‍👧 Create parent account"],["notices","🔔 Notifications & newsletters"],["contact","📞 Update contact details"]] as const;
 async function account(e:React.FormEvent){e.preventDefault();setBusy(true);setErr("");try{
   if(!phone.trim())throw new Error("Phone number is required — it cannot be left blank.");
   if(!sent){const r=await requestParentLoginCode({data:{email,learnerName,parentName:name,phoneNumber:phone}});if(!r.matched)throw new Error("We could not verify these details against school contact records. Use the Contact tab to request an update, or contact the office.");setSent(true);setMsg("Verification code sent to your email (10 minutes).");}
   else{await verifyParentLoginCode({data:{email,code:otp}});setMsg("Account ready! Open mukuyujs.schoolportal.eu.cc and sign in as PARENTS.");}
 }catch(x){setErr(errText(x))}finally{setBusy(false)}}
 async function contact(e:React.FormEvent){e.preventDefault();setBusy(true);setErr("");try{
   if(!phone.trim())throw new Error("Phone number is required — it cannot be left blank.");
   await submitParentContactUpdate({data:{code,parentName:name,phone,email,relationship:rel,note}});setMsg("Request sent to the school office. They will add/update your contact details.");
 }catch(x){setErr(errText(x))}finally{setBusy(false)}}
 return <section className="mt-5 rounded-3xl border-2 border-amber-300 bg-card p-4 shadow-card print:hidden" aria-label="Parent dashboard">
  <h2 className="font-serif text-2xl font-bold text-navy">👨‍👩‍👧 Parent dashboard</h2>
  <p className="text-sm text-muted">For {learnerName} · calendar & term dates, parent account, school notices, and contact updates.</p>
  <a href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer" className="mt-3 flex items-center justify-center gap-2 rounded-2xl bg-navy px-4 py-3 text-center font-bold text-white shadow hover:opacity-90">🌐 Access the school portal / website<br/><span className="underline">mukuyujs.schoolportal.eu.cc</span></a>
  <p className="mt-1 text-center text-xs text-muted">Sign in as PARENTS with your parent account to see results, notices and more.</p>
  <div className="mt-3 flex flex-wrap gap-2">{tabs.map(([k,label])=><button key={k} type="button" onClick={()=>setTab(k)} className={`rounded-full px-3 py-2 text-sm font-bold ${tab===k?"bg-navy text-white":"bg-white text-navy border border-line"}`}>{label}</button>)}</div>
  {msg&&<p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-900" role="status">{msg}</p>}
  {err&&<p className="mt-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-bad" role="alert">{err}</p>}
  <div className="mt-4">
  {tab==="calendar"&&<HolidayCalendar schoolName={schoolName} motto={motto}/>}
  {tab==="account"&&<form className="grid gap-3 sm:grid-cols-2" onSubmit={account}>
    <label className="text-sm font-semibold text-navy">Your full name<input required className={inputClass+" mt-1 block w-full"} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Phone number <span className="text-red-700">(required — not optional)</span><input required type="tel" autoComplete="tel" placeholder="07XX XXX XXX" className={inputClass+" mt-1 block w-full"} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Email address<input required type="email" className={inputClass+" mt-1 block w-full"} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Learner<input disabled className={inputClass+" mt-1 block w-full bg-slate-50"} value={learnerName}/></label>
    {sent&&<label className="text-sm font-semibold text-navy sm:col-span-2">Verification code from email<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} className={inputClass+" mt-1 block w-full tracking-[0.3em]"} value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g,"").slice(0,6))}/></label>}
    <div className="sm:col-span-2"><button className={btnClass} disabled={busy}>{busy?"Please wait…":sent?"Verify & create account":"Send verification code"}</button>
    <p className="mt-2 text-xs text-muted">Phone is recorded for school contact and must match school records. Already have an account? <a className="font-bold underline" href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer">Sign in as PARENTS at mukuyujs.schoolportal.eu.cc</a>.</p></div></form>}
  {tab==="notices"&&<div className="grid gap-3">{notices===null?<p className="text-sm text-muted">Loading notices…</p>:notices.length?notices.map(n=><article key={n.id} className="rounded-xl border border-line bg-white p-4"><p className="text-xs font-bold uppercase text-muted">{n.kind==="newsletter"?"📰 Newsletter":"🔔 Notification"} · {n.scopeLabel} · {new Date(n.createdAt).toLocaleDateString()}</p><h3 className="font-serif text-lg font-bold text-navy">{n.title}</h3><p className="whitespace-pre-wrap text-sm">{n.body}</p></article>):<p className="text-sm text-muted">No parent notifications or newsletters yet. Create a parent account to receive them in your portal and email.</p>}</div>}
  {tab==="contact"&&<form className="grid gap-3 sm:grid-cols-2" onSubmit={contact}>
    <label className="text-sm font-semibold text-navy">Your full name<input required className={inputClass+" mt-1 block w-full"} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Phone number <span className="text-red-700">(required)</span><input required type="tel" className={inputClass+" mt-1 block w-full"} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Email (optional)<input type="email" className={inputClass+" mt-1 block w-full"} value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label className="text-sm font-semibold text-navy">Relationship<select className={inputClass+" mt-1 block w-full"} value={rel} onChange={e=>setRel(e.target.value)}><option>Parent</option><option>Mother</option><option>Father</option><option>Guardian</option><option>Other</option></select></label>
    <label className="text-sm font-semibold text-navy sm:col-span-2">What should the school add/update?<textarea maxLength={800} className={inputClass+" mt-1 block min-h-24 w-full"} value={note} onChange={e=>setNote(e.target.value)} placeholder="e.g. Add this as my WhatsApp number / change my old number"/></label>
    <div className="sm:col-span-2"><button className={btnClass} disabled={busy}>{busy?"Sending…":"Request contact update"}</button><p className="mt-2 text-xs text-muted">Sent to the school office (Parents Feedback inbox) for verification before records change.</p></div></form>}
  </div>
  <p className="mt-4 border-t border-line pt-3 text-center text-sm font-semibold text-navy">{schoolName||"MUKUYU JUNIOR SECONDARY SCHOOL"}<br/><a className="font-bold text-blue-700 underline" href="https://mukuyujs.schoolportal.eu.cc" target="_blank" rel="noopener noreferrer">https://mukuyujs.schoolportal.eu.cc</a></p></section>;
}
