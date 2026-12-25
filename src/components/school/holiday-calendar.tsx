import { useMemo, useState } from "react";
import { occasionsForYear, todayTomorrowHoliday, upcomingOccasions, nairobiDateISO } from "@/lib/school/holiday-wishes";
export function HolidayCalendar(){
 const now=new Date(), today=nairobiDateISO(now), [ym,setYm]=useState(today.slice(0,7));
 const [y,m]=ym.split("-").map(Number);
 const occ=useMemo(()=>occasionsForYear(y),[y]);
 const byDay=new Map(occ.filter(o=>o.month===m).map(o=>[o.day,o]));
 const first=new Date(Date.UTC(y,m-1,1)).getUTCDay(), dim=new Date(Date.UTC(y,m,0)).getUTCDate();
 const tt=todayTomorrowHoliday(now), up=upcomingOccasions(now,90).slice(0,8);
 const move=(n:number)=>{const d=new Date(Date.UTC(y,m-1+n,1));setYm(d.toISOString().slice(0,7));};
 return <section className="rounded-2xl border border-line bg-card p-4 shadow-card" aria-label="Holiday and events calendar">
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-2xl text-navy">📅 Holidays &amp; events calendar</h2>
  <span className="text-sm font-bold text-red-700">{tt.today?`🔴 Today: ${tt.today.occasion.emoji} ${tt.today.occasion.name}`:tt.tomorrow?`Tomorrow: ${tt.tomorrow.occasion.emoji} ${tt.tomorrow.occasion.name}`:tt.next?`Next: ${tt.next.occasion.emoji} ${tt.next.occasion.name} — ${tt.next.label} (${tt.next.dateISO})`:""}</span></div>
  <p className="text-sm text-muted">Wishes are sent automatically twice on each holiday (05:30 &amp; 17:30) from SYSTEM AUTOMATIC NOTIFICATIONS. Muslim holidays (Ramadan, Eid al-Fitr, Eid al-Adha, Mawlid, Islamic New Year) are included; moon-sighting may shift a day.</p>
  <div className="mt-3 grid gap-4 lg:grid-cols-2"><div>
   <div className="flex items-center justify-between"><button className="rounded-full border px-3 py-1" onClick={()=>move(-1)}>‹</button><strong className="text-navy">{new Date(Date.UTC(y,m-1,1)).toLocaleDateString("en-KE",{month:"long",year:"numeric",timeZone:"UTC"})}</strong><button className="rounded-full border px-3 py-1" onClick={()=>move(1)}>›</button></div>
   <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs">{["Su","Mo","Tu","We","Th","Fr","Sa"].map(d=><b key={d}>{d}</b>)}
   {Array.from({length:first}).map((_,i)=><span key={"e"+i}/>)}
   {Array.from({length:dim},(_,i)=>i+1).map(d=>{const o=byDay.get(d),iso=`${ym}-${String(d).padStart(2,"0")}`;return <span key={d} title={o?.name} className={`rounded-lg px-1 py-2 ${iso===today?"bg-red-600 font-bold text-white":o?"bg-red-50 font-bold text-red-700 ring-1 ring-red-300":"bg-paper"}`}>{d}{o?<span className="block text-[10px] leading-tight">{o.emoji} {o.name}</span>:null}</span>;})}
   </div></div>
  <ul className="space-y-2">{up.map(u=><li key={u.dateISO+u.occasion.key} className={`flex justify-between rounded-xl px-3 py-2 ${u.inDays===0?"bg-red-600 font-bold text-white":u.inDays===1?"bg-amber-100 font-bold text-red-700":"bg-paper"}`}><span>{u.occasion.emoji} {u.occasion.name}</span><span>{u.label} · {u.dateISO}</span></li>)}</ul></div>
 </section>;
}
