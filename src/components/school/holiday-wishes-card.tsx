import { useEffect, useState } from "react";
import { btnClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { getHolidayWishesSettings, saveHolidayWishesSettings, sendHolidayWishesNow } from "@/lib/school/holiday-wishes-server";
import { DEFAULT_HOLIDAY_SETTINGS, KENYA_HOLIDAYS, type HolidaySettings } from "@/lib/school/holiday-wishes";
export function HolidayWishesCard({flash}:{flash:(m:string)=>void}){
 const[s,setS]=useState<HolidaySettings>(DEFAULT_HOLIDAY_SETTINGS);const[busy,setBusy]=useState(false);
 useEffect(()=>{getHolidayWishesSettings().then(setS).catch(e=>flash(errText(e)));},[]);
 const T=({k,label}:{k:keyof HolidaySettings;label:string})=>(<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(s[k])} onChange={e=>setS({...s,[k]:e.target.checked})}/>{label}</label>);
 return(<section className="rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-amber-50 p-4">
  <h2 className="font-serif text-xl text-navy">🎄 Holiday & special-day wishes</h2>
  <p className="mt-1 text-sm text-muted">Automatically sends a beautiful greeting card to the portal Notifications and by email on Christmas, New Year, Easter and Kenyan public holidays — to teachers, admins, the super admin and parents with active accounts. Each person receives each occasion once per year.</p>
  <div className="mt-3 grid gap-2 sm:grid-cols-2">
   <T k="enabled" label="Automatic holiday wishes on"/><T k="portalEnabled" label="Send to portal notifications"/>
   <T k="emailEnabled" label="Send by email with greeting photo"/><T k="includeTeachers" label="Teachers"/>
   <T k="includeAdmins" label="Admins & super admin"/><T k="includeParents" label="Parents with created accounts"/>
  </div>
  <p className="mt-3 text-xs text-muted">{KENYA_HOLIDAYS.map(h=>`${h.emoji} ${h.name}`).join(" · ")} · ✝️ Good Friday · 🐣 Easter Monday</p>
  <div className="mt-3 flex gap-2">
   <button className={btnClass} disabled={busy} onClick={async()=>{setBusy(true);try{setS(await saveHolidayWishesSettings({data:s}));flash("Holiday wishes settings saved.");}catch(e){flash(errText(e));}finally{setBusy(false);}}}>Save settings</button>
   <button className={btnClass} disabled={busy} onClick={async()=>{setBusy(true);try{const r=await sendHolidayWishesNow();flash(r.occasion?`Sent ${r.occasion}: ${r.portal} portal, ${r.email} email.`:"No holiday occasion today — nothing sent.");}catch(e){flash(errText(e));}finally{setBusy(false);}}}>Send today's wishes now</button>
  </div></section>);}
