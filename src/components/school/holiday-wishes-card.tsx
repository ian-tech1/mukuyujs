import { useEffect, useState } from "react";
import { btnClass } from "@/components/school/gate";
import { errText } from "@/components/school/error-text";
import { getHolidayWishesSettings, saveHolidayWishesSettings, sendHolidayWishesNow, listHolidayTestRecipients, sendHolidayWishTest, getHolidayDeliveryLog, type HolidayTestRecipient, type HolidayDeliveryLogRow } from "@/lib/school/holiday-wishes-server";
import { DEFAULT_HOLIDAY_SETTINGS, occasionsForYear, todayTomorrowHoliday, holidayCountdown, formatCountdown, previewHolidayGreeting, nairobiDateISO, nairobiTimeLabel, parseSendTime, upcomingOccasions, type HolidaySettings } from "@/lib/school/holiday-wishes";
export function HolidayWishesCard({flash,schoolName,motto}:{flash:(m:string)=>void;schoolName?:string;motto?:string}){
 const[s,setS]=useState<HolidaySettings>(DEFAULT_HOLIDAY_SETTINGS);const[busy,setBusy]=useState(false);
 const[people,setPeople]=useState<HolidayTestRecipient[]>([]);const[testUser,setTestUser]=useState("");const[testEmail,setTestEmail]=useState("");
 const[testOccasion,setTestOccasion]=useState("christmas");const[manualOccasion,setManualOccasion]=useState(false);const[now,setNow]=useState(()=>new Date());
 const[log,setLog]=useState<{rows:HolidayDeliveryLogRow[];summary:{occasion_key:string;occasion_year:number;channel:string;status:string;slot:number;n:number}[];audiences:{role:string;n:number}[];note:string}|null>(null);
 const[logShown,setLogShown]=useState(20);const[previewRole,setPreviewRole]=useState("super_admin");const[testPortal,setTestPortal]=useState(true);const[testMail,setTestMail]=useState(true);
 const[loaded,setLoaded]=useState(false);const[loadError,setLoadError]=useState(false);
 const[previewOpen,setPreviewOpen]=useState(false);const[logOpen,setLogOpen]=useState(false);const[testOpen,setTestOpen]=useState(false);
 const loadSettings=()=>{setLoaded(false);setLoadError(false);getHolidayWishesSettings().then(v=>{setS(v);setLoaded(true);}).catch(e=>{setLoadError(true);flash(errText(e));});};
 // Settings + recipient counts load with the card; the heavy preview image,
 // delivery-log table and test-recipient list mount only when opened below.
 useEffect(()=>{loadSettings();getHolidayDeliveryLog().then(setLog).catch(()=>{});
  const t=setInterval(()=>{if(!document.hidden)setNow(new Date())},30000);
  return()=>clearInterval(t);},[]);
 useEffect(()=>{if(!logOpen)return;const logT=setInterval(()=>{if(!document.hidden)getHolidayDeliveryLog().then(setLog).catch(()=>{});},60000);return()=>clearInterval(logT);},[logOpen]);
 // Preview is automatic: it follows today's occasion, else the next one,
 // and changes by itself when the East African date or settings change.
 // Picking an occasion in the test box overrides it until reload.
 const nairobiYear=Number(nairobiDateISO(now).slice(0,4));
 useEffect(()=>{if(manualOccasion)return;const next=upcomingOccasions(now,366,s.custom)[0];if(next)setTestOccasion(next.occasion.key);},[manualOccasion,nairobiDateISO(now),s.custom]);
 const T=({k,label}:{k:keyof HolidaySettings;label:string})=>(<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(s[k])} onChange={e=>setS({...s,[k]:e.target.checked})}/>{label}</label>);
 const slot1=parseSendTime(s.sendTimes.slot1),slot2=parseSendTime(s.sendTimes.slot2);
 const sendTimesInvalid=slot1===null||slot2===null||slot1>=slot2;
 const testEmailInvalid=Boolean(testEmail.trim())&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testEmail.trim());
 return(<section className="rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-amber-50 p-4">
  <h2 className="font-serif text-xl text-navy">🎄 Holiday & special-day wishes</h2>
  {loadError?<p role="alert" className="mt-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-900">Holiday wishes settings could not be loaded, so saving is disabled to avoid replacing them with defaults. <button className={btnClass} type="button" onClick={loadSettings}>Retry loading settings</button></p>:null}
  <p className="mt-1 text-sm text-muted">Automatically sends a beautiful greeting card to the portal Notifications and by email on Christmas, New Year, Easter and Kenyan public holidays — to teachers, admins, the super admin and parents with active accounts. Sent automatically twice on the holiday at the send times below — East African Time, Kenya (Africa/Nairobi) — from SYSTEM AUTOMATIC NOTIFICATIONS in the portal; the email From header shows the school name as set in Settings. Now: <b>{nairobiTimeLabel(now)}</b>.</p>
  <div className="mt-3 grid gap-2 sm:grid-cols-2">
   <T k="enabled" label="Automatic holiday wishes on"/><T k="portalEnabled" label="Send to portal notifications"/>
   <T k="emailEnabled" label="Send by email with greeting photo"/><T k="includeTeachers" label="Teachers"/>
   <T k="includeAdmins" label="Admins & super admin"/><T k="includeParents" label="Parents with created accounts"/><T k="backgroundEnabled" label="Automatic holiday background theme"/><T k="termDateNotices" label="School term dates: one email + portal notice per term opening/closing"/>
  </div>
  <div className="mt-3 grid gap-2 sm:grid-cols-2">
   <label className="text-sm">First send time (East African Time)<input type="time" className="mt-1 w-full rounded border p-2" aria-invalid={sendTimesInvalid} value={s.sendTimes.slot1} onChange={e=>setS({...s,sendTimes:{...s.sendTimes,slot1:e.target.value}})}/></label>
   <label className="text-sm">Second send time (East African Time)<input type="time" className="mt-1 w-full rounded border p-2" aria-invalid={sendTimesInvalid} value={s.sendTimes.slot2} onChange={e=>setS({...s,sendTimes:{...s.sendTimes,slot2:e.target.value}})}/></label>
  </div>
  {sendTimesInvalid?<p role="alert" className="mt-1 text-sm font-semibold text-rose-700">Send times must be valid East African times, with the first earlier than the second, before you can save.</p>:null}
  <p className="mt-1 text-xs text-muted">Kenya time (Africa/Nairobi). Wishes send automatically at these times; a late or missed run is caught up automatically — already-sent wishes are never resent. Term-date notices send once, at the first send time.</p>
  <p className="mt-3 text-xs text-muted">{(()=>{const tt=todayTomorrowHoliday(now,s.custom);return <><b className="text-red-700">{tt.today?`🔴 Today: ${tt.today.occasion.emoji} ${tt.today.occasion.name} — wishes auto-send ${s.sendTimes.slot1} & ${s.sendTimes.slot2} EAT`:tt.tomorrow?`Tomorrow: ${tt.tomorrow.occasion.emoji} ${tt.tomorrow.occasion.name}`:tt.next?`Next holiday: ${tt.next.occasion.emoji} ${tt.next.occasion.name} (${tt.next.dateISO})`:""}</b><br/>{occasionsForYear(nairobiYear,s.custom).map(h=>`${h.emoji} ${h.name}`).join(" · ")}</>;})()}</p>
  <div className="mt-3 flex flex-wrap gap-2">
   <button className={btnClass} disabled={busy||!loaded||sendTimesInvalid} title={!loaded?"Settings are still loading":sendTimesInvalid?"Fix the send times first":undefined} onClick={async()=>{if(sendTimesInvalid){flash("Send times must be valid East African times, first earlier than second.");return;}setBusy(true);try{setS(await saveHolidayWishesSettings({data:s}));flash(`Holiday wishes settings saved — auto-send ${s.sendTimes.slot1} & ${s.sendTimes.slot2} EAT.`);}catch(e){flash(errText(e));}finally{setBusy(false);}}}>Save settings</button>
   <button className={btnClass} disabled={busy} onClick={async()=>{setBusy(true);try{const r=await sendHolidayWishesNow();flash(r.occasion?`Sent ${r.occasion}: ${r.portal} portal, ${r.email} email.`:"No holiday occasion today — nothing sent.");}catch(e){flash(errText(e));}finally{setBusy(false);}}}>Send today's wishes now</button>
  </div>
  {(()=>{const cd=holidayCountdown(now,s.custom,s.sendTimes);const occ=occasionsForYear(nairobiYear,s.custom).find(o=>o.key===testOccasion)??occasionsForYear(nairobiYear,s.custom)[0];const pv=occ?previewHolidayGreeting(occ,"Ian Muhandichi",previewRole,schoolName,motto,s.sendTimes):null;return(<>
  <div className="mt-3 grid gap-2 sm:grid-cols-2">
   <div className="rounded-lg border border-red-200 bg-white/70 p-3 text-sm"><b className="text-red-700">⏳ Countdown</b><br/>{cd.today?<>Today is <b>{cd.today.occasion.emoji} {cd.today.occasion.name}</b> — wishes auto-send {s.sendTimes.slot1} &amp; {s.sendTimes.slot2} EAT.</>:cd.next?<>Next: <b>{cd.next.occasion.emoji} {cd.next.occasion.name}</b> ({cd.next.dateISO}) in <b className="text-red-700">{cd.next.countdown}</b></>:"No upcoming holiday found."}<br/><span className="text-xs text-muted">Next automatic send check: {cd.send.label} (East African Time) — in {formatCountdown(cd.send.inMs)} · slot {cd.send.slot}</span></div>
   <div className="rounded-lg border border-emerald-200 bg-white/70 p-3 text-sm"><b className="text-navy">👥 Who will receive wishes</b><br/>{log?.audiences?.length?log.audiences.map(a=>`${a.role.replace("_"," ")}: ${a.n}`).join(" · "):"Loading recipient counts…"}<br/><span className="text-xs text-muted">Active accounts only; parents must have successfully created accounts. Toggles above filter audiences.</span></div>
  </div>
  {pv&&occ&&<details className="mt-3 rounded-lg border border-amber-300 bg-white/70 p-3" onToggle={e=>setPreviewOpen(e.currentTarget.open)}>
   <summary className="cursor-pointer font-serif text-base text-navy">👀 Preview greeting (no send) — tap to {previewOpen?"close":"open"}</summary>
   {previewOpen?<><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><h3 className="font-serif text-base text-navy">Preview greeting</h3>
   <label className="text-sm">Preview as <select className="ml-1 rounded border p-1" value={previewRole} onChange={e=>setPreviewRole(e.target.value)}><option value="super_admin">Super admin</option><option value="admin">Admin</option><option value="teacher">Teacher</option><option value="parent">Parent</option></select></label></div>
   <p className="mt-1 text-xs text-muted">Automatic preview — follows today/next occasion and your settings by itself (pick an occasion in the test box to override). Auto-send: <b>{pv.sendTimesLabel}</b> · Email subject: <b>{pv.subject}</b> · From: {pv.from}<br/>Portal: {pv.portalScope}</p>
   <img src={pv.bannerPath} alt={`${occ.name} greeting photo`} className="mt-2 w-full rounded-xl" loading="lazy"/>
   <div className="mt-2 overflow-hidden rounded-xl text-white" style={{background:`linear-gradient(120deg,${pv.colors[0]},${pv.colors[1]})`}}><div className="p-4 text-center"><div className="text-4xl">{pv.emoji}</div><div className="font-serif text-2xl font-bold">{pv.headline}</div><div className="text-sm">{pv.school} · {pv.motto}</div></div></div>
   <pre className="mt-2 whitespace-pre-wrap rounded bg-paper p-3 font-sans text-sm">{pv.body}</pre>
  </>:null}</details>}
  <details className="mt-3 rounded-lg border border-slate-300 bg-white/70 p-3" onToggle={e=>{const open=e.currentTarget.open;setLogOpen(open);if(open)getHolidayDeliveryLog().then(setLog).catch(()=>{});}}>
   <summary className="cursor-pointer font-serif text-base text-navy">📜 Delivery log — tap to {logOpen?"close":"open"}</summary>
   {logOpen?<><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><h3 className="font-serif text-base text-navy">Delivery log</h3>
   <button className={btnClass} disabled={busy} onClick={async()=>{setBusy(true);try{setLog(await getHolidayDeliveryLog());setLogShown(20);flash("Delivery log refreshed.");}catch(e){flash(errText(e));}finally{setBusy(false);}}}>Refresh log</button></div>
   {log?.note?<p className="mt-1 text-xs text-red-700">{log.note}</p>:null}
   {log?.summary?.length?<p className="mt-1 text-xs text-muted">{log.summary.map(x=>`${x.occasion_key} ${x.occasion_year} · ${x.channel} · slot ${x.slot} · ${x.status}: ${x.n}`).join("  |  ")}</p>:<p className="mt-1 text-xs text-muted">No deliveries recorded yet — they appear here after the first automatic or manual send.</p>}
   {log?.rows?.length?<div className="mt-2 max-h-64 overflow-auto"><table className="w-full text-left text-xs"><thead><tr><th className="p-1">When (EAT)</th><th className="p-1">Occasion</th><th className="p-1">Person</th><th className="p-1">Channel</th><th className="p-1">Slot</th><th className="p-1">Status</th></tr></thead>
   <tbody>{log.rows.slice(0,logShown).map((r,i)=><tr key={`${r.created_at}-${r.email}-${r.channel}-${r.slot}-${i}`} className="border-t"><td className="p-1">{r.created_at}</td><td className="p-1">{r.occasion_key} {r.occasion_year}</td><td className="p-1">{r.full_name||r.email} <span className="text-muted">({r.role.replace("_"," ")})</span></td><td className="p-1">{r.channel}</td><td className="p-1">{r.occasion_key.startsWith("term-")?"once":r.slot===1?s.sendTimes.slot1:s.sendTimes.slot2}</td><td className={`p-1 font-bold ${r.status==="failed"?"text-red-700":"text-emerald-700"}`}>{r.status}{r.detail?` — ${r.detail}`:""}</td></tr>)}</tbody></table></div>:null}
   {log?.rows?.length?<div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span>Showing {Math.min(logShown,log.rows.length)} of {log.rows.length} deliveries (latest 100)</span>{log.rows.length>logShown?<button className={btnClass} type="button" onClick={()=>setLogShown(n=>Math.min(log.rows.length,n+20))}>Show more deliveries</button>:null}{logShown>20?<button className={btnClass} type="button" onClick={()=>setLogShown(20)}>Show less</button>:null}</div>:null}
   <p className="mt-1 text-xs text-muted">Failed emails: fix the cause, then “Send today's wishes now” force-resends email for today's occasion (portal is never duplicated). Tests are not logged here.</p>
  </>:null}</details></>);})()}
  <details className="mt-4 rounded-lg border border-amber-300 bg-white/70 p-3" onToggle={e=>{const open=e.currentTarget.open;setTestOpen(open);if(open&&!people.length)listHolidayTestRecipients().then(setPeople).catch(()=>{});}}>
   <summary className="cursor-pointer font-serif text-base text-navy">🧪 Test send to one person — tap to {testOpen?"close":"open"}</summary>
   {testOpen?<><h3 className="mt-2 font-serif text-base text-navy">Test send to one person</h3>
   <p className="mt-1 text-xs text-muted">Send a [TEST] wish to just one person to confirm portal + email + greeting photo work. A test does not use up their real holiday wish.</p>
   <div className="mt-2 grid gap-2 sm:grid-cols-2">
    <label className="text-sm">Person
     <select className="mt-1 w-full rounded border p-2" value={testUser} onChange={e=>setTestUser(e.target.value)}>
      <option value="">— Me / typed email below —</option>
      {people.map(p=><option key={p.id} value={p.id}>{p.full_name} ({p.role.replace("_"," ")}){p.email?` · ${p.email}`:""}</option>)}
     </select></label>
    <label className="text-sm">Occasion
     <select className="mt-1 w-full rounded border p-2" value={testOccasion} onChange={e=>{setManualOccasion(true);setTestOccasion(e.target.value);}}>
      {occasionsForYear(nairobiYear,s.custom).map(o=><option key={o.key} value={o.key}>{o.emoji} {o.name}</option>)}
     </select></label>
    <label className="text-sm">Or test email address
     <input className="mt-1 w-full rounded border p-2" type="email" placeholder="Leave blank to send to me" value={testEmail} aria-invalid={testEmailInvalid} disabled={Boolean(testUser)} onChange={e=>setTestEmail(e.target.value)}/></label>
    <div className="flex items-end gap-4 pb-2">
     <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={testPortal} onChange={e=>setTestPortal(e.target.checked)}/>Portal</label>
     <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={testMail} onChange={e=>setTestMail(e.target.checked)}/>Email</label>
    </div>
   </div>
   {testEmailInvalid?<p role="alert" className="mt-2 text-sm font-semibold text-rose-700">Enter a valid test email address, or clear the field to send the test to yourself.</p>:null}
   <button className={`${btnClass} mt-2`} disabled={busy||(!testPortal&&!testMail)||testEmailInvalid||!testOccasion} onClick={async()=>{setBusy(true);try{
     const r=await sendHolidayWishTest({data:{userId:testUser||undefined,email:testUser?undefined:(testEmail||undefined),occasionKey:testOccasion,portal:testPortal,emailChannel:testMail}});
     flash(`Test ${r.occasionName} sent to ${r.name} (${r.to}): portal ${r.portal?"✓":"—"}, email ${r.email?"✓":`✗ ${r.emailReason||"not sent"}`}.`);
    }catch(e){flash(errText(e));}finally{setBusy(false);}}}>Send test wish to one person</button>
  </>:null}</details></section>);}
