import { useEffect, useState } from "react";
import { btnClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { getHolidayWishesSettings, saveHolidayWishesSettings, sendHolidayWishesNow, listHolidayTestRecipients, sendHolidayWishTest, type HolidayTestRecipient } from "@/lib/school/holiday-wishes-server";
import { DEFAULT_HOLIDAY_SETTINGS, KENYA_HOLIDAYS, occasionsForYear, type HolidaySettings } from "@/lib/school/holiday-wishes";
export function HolidayWishesCard({flash}:{flash:(m:string)=>void}){
 const[s,setS]=useState<HolidaySettings>(DEFAULT_HOLIDAY_SETTINGS);const[busy,setBusy]=useState(false);
 const[people,setPeople]=useState<HolidayTestRecipient[]>([]);const[testUser,setTestUser]=useState("");const[testEmail,setTestEmail]=useState("");
 const[testOccasion,setTestOccasion]=useState("christmas");const[testPortal,setTestPortal]=useState(true);const[testMail,setTestMail]=useState(true);
 useEffect(()=>{getHolidayWishesSettings().then(setS).catch(e=>flash(errText(e)));
  listHolidayTestRecipients().then(setPeople).catch(()=>{});},[]);
 const T=({k,label}:{k:keyof HolidaySettings;label:string})=>(<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(s[k])} onChange={e=>setS({...s,[k]:e.target.checked})}/>{label}</label>);
 return(<section className="rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-amber-50 p-4">
  <h2 className="font-serif text-xl text-navy">🎄 Holiday & special-day wishes</h2>
  <p className="mt-1 text-sm text-muted">Automatically sends a beautiful greeting card to the portal Notifications and by email on Christmas, New Year, Easter and Kenyan public holidays — to teachers, admins, the super admin and parents with active accounts. Sent automatically twice on the holiday — 05:30 and 17:30 (Africa/Nairobi) — from SYSTEM AUTOMATIC NOTIFICATIONS.</p>
  <div className="mt-3 grid gap-2 sm:grid-cols-2">
   <T k="enabled" label="Automatic holiday wishes on"/><T k="portalEnabled" label="Send to portal notifications"/>
   <T k="emailEnabled" label="Send by email with greeting photo"/><T k="includeTeachers" label="Teachers"/>
   <T k="includeAdmins" label="Admins & super admin"/><T k="includeParents" label="Parents with created accounts"/><T k="backgroundEnabled" label="Automatic holiday background theme"/>
  </div>
  <p className="mt-3 text-xs text-muted">{KENYA_HOLIDAYS.map(h=>`${h.emoji} ${h.name}`).join(" · ")} · ✝️ Good Friday · 🐣 Easter Monday</p>
  <div className="mt-3 flex flex-wrap gap-2">
   <button className={btnClass} disabled={busy} onClick={async()=>{setBusy(true);try{setS(await saveHolidayWishesSettings({data:s}));flash("Holiday wishes settings saved.");}catch(e){flash(errText(e));}finally{setBusy(false);}}}>Save settings</button>
   <button className={btnClass} disabled={busy} onClick={async()=>{setBusy(true);try{const r=await sendHolidayWishesNow();flash(r.occasion?`Sent ${r.occasion}: ${r.portal} portal, ${r.email} email.`:"No holiday occasion today — nothing sent.");}catch(e){flash(errText(e));}finally{setBusy(false);}}}>Send today's wishes now</button>
  </div>
  <div className="mt-4 rounded-lg border border-amber-300 bg-white/70 p-3">
   <h3 className="font-serif text-base text-navy">🧪 Test send to one person</h3>
   <p className="mt-1 text-xs text-muted">Send a [TEST] wish to just one person to confirm portal + email + greeting photo work. A test does not use up their real holiday wish.</p>
   <div className="mt-2 grid gap-2 sm:grid-cols-2">
    <label className="text-sm">Person
     <select className="mt-1 w-full rounded border p-2" value={testUser} onChange={e=>setTestUser(e.target.value)}>
      <option value="">— Me / typed email below —</option>
      {people.map(p=><option key={p.id} value={p.id}>{p.full_name} ({p.role.replace("_"," ")}){p.email?` · ${p.email}`:""}</option>)}
     </select></label>
    <label className="text-sm">Occasion
     <select className="mt-1 w-full rounded border p-2" value={testOccasion} onChange={e=>setTestOccasion(e.target.value)}>
      {occasionsForYear(new Date().getFullYear(),s.custom).map(o=><option key={o.key} value={o.key}>{o.emoji} {o.name}</option>)}
     </select></label>
    <label className="text-sm">Or test email address
     <input className="mt-1 w-full rounded border p-2" type="email" placeholder="Leave blank to send to me" value={testEmail} disabled={Boolean(testUser)} onChange={e=>setTestEmail(e.target.value)}/></label>
    <div className="flex items-end gap-4 pb-2">
     <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={testPortal} onChange={e=>setTestPortal(e.target.checked)}/>Portal</label>
     <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={testMail} onChange={e=>setTestMail(e.target.checked)}/>Email</label>
    </div>
   </div>
   <button className={`${btnClass} mt-2`} disabled={busy||(!testPortal&&!testMail)} onClick={async()=>{setBusy(true);try{
     const r=await sendHolidayWishTest({data:{userId:testUser||undefined,email:testUser?undefined:(testEmail||undefined),occasionKey:testOccasion,portal:testPortal,emailChannel:testMail}});
     flash(`Test ${r.occasionName} sent to ${r.name} (${r.to}): portal ${r.portal?"✓":"—"}, email ${r.email?"✓":`✗ ${r.emailReason||"not sent"}`}.`);
    }catch(e){flash(errText(e));}finally{setBusy(false);}}}>Send test wish to one person</button>
  </div></section>);}
