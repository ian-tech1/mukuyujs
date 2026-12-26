import { emailFooter, resolveSchoolName, DEFAULT_SCHOOL_MOTTO } from "./email-footer.ts";
import { termEventsForYear, termEventsOn, termPeriodsForYear, termYear, formatTermDate, TERM_LEVEL_LABEL, type TermDateOverrides } from "./term-dates.ts";
export const SYSTEM_SENDER_ID="system-automatic-notifications";
export const SYSTEM_SENDER_NAME="SYSTEM AUTOMATIC NOTIFICATIONS";
export type HolidayOccasion={key:string;name:string;month:number;day:number;emoji:string;headline:string;message:string;colors:[string,string]};
const F=(key:string,name:string,month:number,day:number,emoji:string,headline:string,message:string,colors:[string,string]):HolidayOccasion=>({key,name,month,day,emoji,headline,message,colors});
export const KENYA_HOLIDAYS:HolidayOccasion[]=[
F("new-year","New Year's Day",1,1,"🎆","Happy New Year!","May this new year bring good health, wisdom, success and many reasons to smile. Thank you for being part of the Mukuyu Junior School family.",["#0b2a5b","#c9a227"]),
F("labour-day","Labour Day",5,1,"🛠️","Happy Labour Day!","Today we celebrate hard work and dedication. Thank you for everything you do for our learners and our school.",["#14532d","#c9a227"]),
F("madaraka","Madaraka Day",6,1,"🇰🇪","Happy Madaraka Day!","As Kenya celebrates self-governance, we celebrate freedom, responsibility and the bright future we are building together.",["#7f1d1d","#14532d"]),
F("mashujaa","Mashujaa Day",10,20,"🏅","Happy Mashujaa Day!","Today we honour our heroes. Thank you for being a hero in the lives of our learners every single day.",["#7f1d1d","#0b2a5b"]),
F("jamhuri","Jamhuri Day",12,12,"🇰🇪","Happy Jamhuri Day!","Celebrating Kenya's independence and unity. May our school family keep growing in knowledge, character and patriotism.",["#14532d","#7f1d1d"]),
F("christmas","Christmas Day",12,25,"🎄","Merry Christmas!","Wishing you and your family a joyful Christmas filled with love, peace, laughter and beautiful moments together. Heri ya Krismasi!",["#14532d","#b91c1c"]),
F("boxing-day","Boxing Day",12,26,"🎁","Happy Boxing Day!","May your day be restful and full of kindness, gratitude and time with the people you love.",["#b91c1c","#c9a227"]),
F("valentines","Valentine's Day",2,14,"❤️","Happy Valentine's Day!","Thank you for the love and care you show our learners. Wishing you a day full of appreciation.",["#9d174d","#f59e0b"]),
F("teachers-day","World Teachers' Day",10,5,"🍎","Happy Teachers' Day!","Thank you, teachers, for shaping minds and futures. We appreciate you today and every day.",["#0b2a5b","#f59e0b"]),
F("womens-day","International Women's Day",3,8,"🌸","Happy International Women's Day!","Today we celebrate the strength, wisdom and achievements of women in our school family and beyond.",["#9d174d","#7c3aed"]),
F("african-child","Day of the African Child",6,16,"🧒","Happy Day of the African Child!","Today we celebrate every child — their rights, dreams, talents and bright future.",["#14532d","#f59e0b"]),
F("mazingira","Mazingira Day",10,10,"🌍","Happy Mazingira Day!","Today we celebrate and protect our environment. Let us keep our school and Kenya clean and green.",["#14532d","#0b2a5b"]),
F("christmas-eve","Christmas Eve",12,24,"🎄","Merry Christmas Eve!","Wishing you a peaceful Christmas Eve with your family as we prepare to celebrate Christmas. Heri ya Krismasi!",["#14532d","#b91c1c"]),
F("new-years-eve","New Year's Eve",12,31,"🎆","Happy New Year's Eve!","Thank you for a wonderful year. Wishing you a joyful evening and a blessed new year ahead.",["#0b2a5b","#c9a227"]),
];
export function easterSunday(year:number){const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;return{month,day};}
export function occasionsForYear(year:number,custom:HolidayOccasion[]=[]):HolidayOccasion[]{const e=easterSunday(year);const gf=new Date(Date.UTC(year,e.month-1,e.day-2)),em=new Date(Date.UTC(year,e.month-1,e.day+1));
const nthSunday=(month:number,n:number)=>{const first=new Date(Date.UTC(year,month-1,1));return 1+((7-first.getUTCDay())%7)+(n-1)*7;};
 const islamic=(im:number,id:number)=>{const fmt=new Intl.DateTimeFormat("en-u-ca-islamic",{timeZone:"UTC",month:"numeric",day:"numeric"});for(let d=new Date(Date.UTC(year,0,1));d.getUTCFullYear()===year;d.setUTCDate(d.getUTCDate()+1)){if(fmt.format(d)===`${im}/${id}`)return{month:d.getUTCMonth()+1,day:d.getUTCDate()};}return null;};
 const fitr=islamic(10,1),adha=islamic(12,10),ramadan=islamic(9,1),mawlid=islamic(3,12),hijri=islamic(1,1);
 return [...KENYA_HOLIDAYS,
F("mothers-day","Mother's Day",5,nthSunday(5,2),"💐","Happy Mother's Day!","To all our wonderful mothers and guardians — thank you for your love, sacrifice and support.",["#9d174d","#c9a227"]),
F("fathers-day","Father's Day",6,nthSunday(6,3),"👔","Happy Father's Day!","To all our wonderful fathers and guardians — thank you for your guidance, strength and support.",["#0b2a5b","#14532d"]),
...(fitr?[F("eid-al-fitr","Eid al-Fitr",fitr.month,fitr.day,"🌙","Eid Mubarak!","Wishing you and your family peace, joy and blessings on Eid al-Fitr.",["#14532d","#c9a227"])]:[]),
...(adha?[F("eid-al-adha","Eid al-Adha",adha.month,adha.day,"🌙","Eid Mubarak!","Wishing you and your family peace, joy and blessings on Eid al-Adha.",["#0b2a5b","#c9a227"])]:[]),
...(ramadan?[F("ramadan","Ramadan Begins",ramadan.month,ramadan.day,"🌙","Ramadan Mubarak!","Wishing our Muslim families a blessed Ramadan of peace, reflection and kindness.",["#14532d","#c9a227"])]:[]),
...(mawlid?[F("mawlid","Mawlid al-Nabi",mawlid.month,mawlid.day,"🌙","Blessed Mawlid!","Wishing our Muslim families peace and blessings on Mawlid al-Nabi.",["#0b2a5b","#c9a227"])]:[]),
...(hijri?[F("islamic-new-year","Islamic New Year",hijri.month,hijri.day,"🌙","Happy Islamic New Year!","Wishing our Muslim families a blessed new year of peace and success.",["#14532d","#0b2a5b"])]:[]),
F("good-friday","Good Friday",gf.getUTCMonth()+1,gf.getUTCDate(),"✝️","Blessed Good Friday","Wishing you a peaceful and reflective Good Friday with your family.",["#312e81","#c9a227"]),
F("easter-monday","Easter Monday",em.getUTCMonth()+1,em.getUTCDate(),"🐣","Happy Easter!","Wishing you and your family a joyful Easter filled with hope, renewal and happiness.",["#7c3aed","#f59e0b"]),
...custom];}
export function occasionOn(dateISO:string,custom:HolidayOccasion[]=[]){const[y,m,d]=dateISO.split("-").map(Number);return occasionsForYear(y,custom).find(o=>o.month===m&&o.day===d)??null;}
export function nairobiDateISO(now=new Date()){return new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);}
export function greetingFor(o:HolidayOccasion,name:string,role:string,school?:string|null,motto?:string|null){const who=role==="parent"?"dear parent/guardian":role==="teacher"?"dear teacher":role==="super_admin"?"dear Super Admin":"dear admin";const schoolName=resolveSchoolName(school);const message=o.message.replaceAll("Mukuyu Junior School",schoolName);
return{title:`${o.emoji} ${o.headline}`,body:`Hello ${name||who},\n\n${message}\n\nWith warm wishes from ${schoolName}. ${(motto??"").trim()||DEFAULT_SCHOOL_MOTTO}.`};}
export type HolidaySendTimes={slot1:string;slot2:string}; // "HH:MM" East African Time (Africa/Nairobi, Kenya)
export const DEFAULT_SEND_TIMES:HolidaySendTimes={slot1:"05:30",slot2:"17:30"};
/** Parse "HH:MM" to minutes since midnight, or null when invalid. */
export function parseSendTime(v:unknown):number|null{const m=/^(\d{1,2}):(\d{2})$/.exec(String(v??"").trim());if(!m)return null;const h=Number(m[1]),mi=Number(m[2]);return h<=23&&mi<=59?h*60+mi:null;}
export function formatSendTime(mins:number){return `${String(Math.floor(mins/60)).padStart(2,"0")}:${String(mins%60).padStart(2,"0")}`;}
/** Super-admin adjustable send times (EAT); invalid or reversed times fall back to 05:30/17:30. */
export function normalizeSendTimes(v:unknown):HolidaySendTimes{const o=(v&&typeof v==="object"?v:{}) as Partial<HolidaySendTimes>;
 const a=parseSendTime(o.slot1),b=parseSendTime(o.slot2);
 if(a===null||b===null||a>=b)return{...DEFAULT_SEND_TIMES};
 return{slot1:formatSendTime(a),slot2:formatSendTime(b)};}
export type HolidaySettings={enabled:boolean;portalEnabled:boolean;emailEnabled:boolean;includeParents:boolean;includeTeachers:boolean;includeAdmins:boolean;backgroundEnabled:boolean;termDateNotices:boolean;sendTimes:HolidaySendTimes;custom:HolidayOccasion[]};
export const DEFAULT_HOLIDAY_SETTINGS:HolidaySettings={enabled:true,portalEnabled:true,emailEnabled:true,includeParents:true,includeTeachers:true,includeAdmins:true,backgroundEnabled:true,termDateNotices:true,sendTimes:{...DEFAULT_SEND_TIMES},custom:[]};
export function normalizeHolidaySettings(v:unknown):HolidaySettings{const o=(v&&typeof v==="object"?v:{}) as Partial<HolidaySettings>;return{...DEFAULT_HOLIDAY_SETTINGS,...o,sendTimes:normalizeSendTimes(o.sendTimes),custom:Array.isArray(o.custom)?o.custom.filter(c=>c&&c.key&&c.name&&c.month>=1&&c.month<=12&&c.day>=1&&c.day<=31).slice(0,50):[]};}
/** Minutes since midnight in Africa/Nairobi. */
export function nairobiMinutes(now=new Date()){const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Nairobi",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);const h=Number(parts.find(x=>x.type==="hour")?.value??0),m=Number(parts.find(x=>x.type==="minute")?.value??0);return h*60+m;}
/**
 * Slots that are DUE by now (Africa/Nairobi) and must be sent / caught up:
 * slot 1 from 05:30, slot 2 from 17:30. A run at 18:00 therefore returns
 * [1,2], so a missed/late morning cron is caught up in the evening instead
 * of being lost. `earlyWindow` (cron source only) widens each slot to the
 * start of its scheduled hour (05:00 / 17:00) because Vercel Hobby cron
 * fires anywhere within the scheduled hour, possibly before 05:30/17:30.
 * Dedupe is by holiday_wish_deliveries PK, so catching up never resends a
 * slot that already went out.
 */
export function dueHolidaySlots(now=new Date(),opts:{earlyWindow?:boolean;times?:HolidaySendTimes}={}):(1|2)[]{const times=normalizeSendTimes(opts.times);const mins=nairobiMinutes(now);const lead=opts.earlyWindow?30:0;const due:(1|2)[]=[];if(mins>=parseSendTime(times.slot1)!-lead)due.push(1);if(mins>=parseSendTime(times.slot2)!-lead)due.push(2);return due;}
export function holidaySlot(now=new Date(),times?:HolidaySendTimes):1|2{const t=normalizeSendTimes(times);return nairobiMinutes(now)<parseSendTime(t.slot2)!?1:2;}
/** Current East African Time (Kenya) label, e.g. "Sat, 26 Dec 2026, 06:48 EAT". */
export function nairobiTimeLabel(now=new Date()){return new Intl.DateTimeFormat("en-KE",{timeZone:"Africa/Nairobi",weekday:"short",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(now)+" EAT";}

export function upcomingOccasions(now=new Date(),days=60,custom:HolidayOccasion[]=[]){const today=nairobiDateISO(now);const out:{occasion:HolidayOccasion;dateISO:string;inDays:number;label:string}[]=[];for(let i=0;i<=days;i++){const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+i);const iso=d.toISOString().slice(0,10);const o=occasionOn(iso,custom);if(o)out.push({occasion:o,dateISO:iso,inDays:i,label:i===0?"Today":i===1?"Tomorrow":`In ${i} days`});}return out;}
export function todayTomorrowHoliday(now=new Date(),custom:HolidayOccasion[]=[]){const u=upcomingOccasions(now,1,custom);return{today:u.find(x=>x.inDays===0)??null,tomorrow:u.find(x=>x.inDays===1)??null,next:upcomingOccasions(now,366,custom)[0]??null};}

// --- Countdown, next auto-send slot, preview & delivery-log helpers ---
export const HOLIDAY_SEND_TIMES=["05:30","17:30"] as const; // default send times, East African Time (Africa/Nairobi, UTC+3, no DST); super admin can adjust in Settings
const nairobiMidnightUTC=(dateISO:string)=>{const[y,m,d]=dateISO.split("-").map(Number);return Date.UTC(y,m-1,d)-3*3600_000;};
export function formatCountdown(ms:number){if(ms<=0)return"now";const s=Math.floor(ms/1000),d=Math.floor(s/86400),h=Math.floor(s%86400/3600),mi=Math.floor(s%3600/60),se=s%60;
 return d>0?`${d}d ${h}h ${mi}m`:h>0?`${h}h ${String(mi).padStart(2,"0")}m ${String(se).padStart(2,"0")}s`:`${mi}m ${String(se).padStart(2,"0")}s`;}
export function nextSendSlot(now=new Date(),times?:HolidaySendTimes){const t=normalizeSendTimes(times);const today=nairobiDateISO(now);
 for(const[slot,time]of[[1,t.slot1],[2,t.slot2]]as const){const at=nairobiMidnightUTC(today)+parseSendTime(time)!*60_000;
  if(at>now.getTime())return{slot:slot as 1|2,time,dateISO:today,atISO:new Date(at).toISOString(),inMs:at-now.getTime(),label:`Today ${time} EAT`};}
 const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+1);const iso=d.toISOString().slice(0,10);
 const at=nairobiMidnightUTC(iso)+parseSendTime(t.slot1)!*60_000;
 return{slot:1 as 1|2,time:t.slot1,dateISO:iso,atISO:new Date(at).toISOString(),inMs:at-now.getTime(),label:`Tomorrow ${t.slot1} EAT`};}
export function holidayCountdown(now=new Date(),custom:HolidayOccasion[]=[],times?:HolidaySendTimes){
 const up=upcomingOccasions(now,366,custom);const today=up.find(x=>x.inDays===0)??null;
 const target=today??up[0]??null;if(!target)return{today:null,next:null,send:nextSendSlot(now,times)};
 const at=today?nairobiMidnightUTC(target.dateISO)+86400_000:nairobiMidnightUTC(target.dateISO);
 return{today,next:{...target,atISO:new Date(at).toISOString(),inMs:Math.max(0,at-now.getTime()),countdown:formatCountdown(at-now.getTime())},send:nextSendSlot(now,times)};}
/** Every occasion has a photo banner in the approved format (full-bleed
 * school + learners photo, coloured wishes ON the photo, school name/motto
 * and mukuyujs.schoolportal.eu.cc link on the photo). Custom occasions use
 * the generic banner. Files live in public/holiday-banners/. */
export const HOLIDAY_BANNER_KEYS=["new-year","new-years-eve","christmas","christmas-eve","boxing-day","jamhuri","madaraka","mashujaa","labour-day","valentines","womens-day","mothers-day","fathers-day","teachers-day","african-child","mazingira","eid-al-fitr","eid-al-adha","ramadan","mawlid","islamic-new-year","good-friday","easter-monday","generic","term"] as const;
export function holidayBannerPath(occasionKey:string){const key=(HOLIDAY_BANNER_KEYS as readonly string[]).includes(occasionKey)?occasionKey:"generic";return `/holiday-banners/${key}.jpg`;}
export function previewHolidayGreeting(occasion:HolidayOccasion,name="Ian Muhandichi",role="super_admin",school?:string|null,motto?:string|null,times?:HolidaySendTimes){
 const g=greetingFor(occasion,name,role,school,motto);const schoolName=resolveSchoolName(school);const t=normalizeSendTimes(times);
 return{subject:g.title,title:g.title,school:schoolName,motto:(motto??"").trim()||DEFAULT_SCHOOL_MOTTO,body:`${g.body}\n\n— ${SYSTEM_SENDER_NAME}\n\n${emailFooter(schoolName)}`,from:`${schoolName} <no-reply@…>`,
  portalScope:`${SYSTEM_SENDER_NAME} · Holiday wishes · ${occasion.name}`,emoji:occasion.emoji,headline:occasion.headline,colors:occasion.colors,
  bannerPath:holidayBannerPath(occasion.key),sendTimes:t,sendTimesLabel:`${t.slot1} & ${t.slot2} EAT (Africa/Nairobi)`};}
/** School term-date notices: ONE email + ONE portal notice per term
 * opening/closing per recipient — never twice daily. Junior/senior events
 * on the same date merge into a single notice; the dedupe key carries the
 * exact date so a different closing date per level still gets its one. */
export type TermNotice={key:string;dateISO:string;title:string;headline:string;body:string};
export function termNoticesOn(dateISO:string,school?:string|null,motto?:string|null,overrides?:TermDateOverrides|null):TermNotice[]{
 const schoolName=resolveSchoolName(school);const mottoText=(motto??"").trim()||DEFAULT_SCHOOL_MOTTO;
 const groups=new Map<string,{label:string;periods:string[]}>();
 for(const e of termEventsOn(dateISO,overrides)){if(e.period.kind!=="term")continue;
  const key=`term-${e.period.key}-${e.edge}-${dateISO}`;
  const g=groups.get(key)??{label:`${e.period.label} ${e.edge}`,periods:[]};
  g.periods.push(`${TERM_LEVEL_LABEL[e.period.level]}: ${formatTermDate(e.period.start)} to ${formatTermDate(e.period.end)} (${e.period.duration})`);
  groups.set(key,g);}
 return[...groups.entries()].map(([key,g])=>({key,dateISO,
  title:`🏫 ${g.label} today — ${schoolName}`,headline:`${g.label} today`,
  body:`Hello,\n\n${g.label} today, ${formatTermDate(dateISO)}.\n\n${[...new Set(g.periods)].join("\n")}\n\nPlease check the school calendar on the portal for full term dates.\n\nWith warm wishes from ${schoolName}. ${mottoText}.`}));
}
export type HolidayDeliveryRow={occasion_key:string;occasion_year:number;channel:string;status:string;slot:number;detail?:string;created_at?:string;full_name?:string;email?:string;role?:string};
export function summarizeDeliveries(rows:HolidayDeliveryRow[]){
 const by=(f:(r:HolidayDeliveryRow)=>string)=>rows.reduce<Record<string,number>>((a,r)=>{const k=f(r);a[k]=(a[k]??0)+1;return a;},{});
 return{total:rows.length,portal:rows.filter(r=>r.channel==="portal").length,email:rows.filter(r=>r.channel==="email").length,
  sent:rows.filter(r=>r.status==="sent").length,failed:rows.filter(r=>r.status==="failed").length,pending:rows.filter(r=>r.status==="pending").length,
  byOccasion:by(r=>`${r.occasion_key} ${r.occasion_year}`),bySlot:by(r=>`slot ${r.slot}`)};}

// ---- Calendar navigation + downloads (2026-12-25) ----
// Pure helpers so the colourful calendar UI, its month/year shifting and the
// downloadable calendar files are unit-tested without a browser.
export const CALENDAR_MONTH_NAMES=["January","February","March","April","May","June","July","August","September","October","November","December"] as const;
/** Shift a "YYYY-MM" month by n months (negative = backwards), crossing years. */
export function shiftCalendarMonth(ym:string,n:number){const[y,m]=ym.split("-").map(Number);const d=new Date(Date.UTC(y,(m-1)+n,1));return d.toISOString().slice(0,7);}
/** Shift a "YYYY-MM" month by whole years, keeping the month. */
export function shiftCalendarYear(ym:string,n:number){return shiftCalendarMonth(ym,n*12);}
export function calendarMonthLabel(ym:string){const[y,m]=ym.split("-").map(Number);return `${CALENDAR_MONTH_NAMES[m-1]} ${y}`;}
/** Holidays of one month, sorted by day — fills the space under the grid. */
export function occasionsInMonth(year:number,month:number,custom:HolidayOccasion[]=[]){
 return occasionsForYear(year,custom).filter(o=>o.month===month).sort((a,b)=>a.day-b.day)
  .map(o=>({occasion:o,dateISO:`${year}-${String(month).padStart(2,"0")}-${String(o.day).padStart(2,"0")}`}));}
/** Holiday count per month of a year — powers the clickable year strip. */
export function holidayCountsByMonth(year:number,custom:HolidayOccasion[]=[]){
 const counts=Array.from({length:12},()=>0);
 for(const o of occasionsForYear(year,custom))counts[o.month-1]++;
 return counts;}
const icsEscape=(v:string)=>v.replace(/\\/g,"\\\\").replace(/;/g,"\\;").replace(/,/g,"\\,").replace(/\r?\n/g,"\\n");
const icsDate=(iso:string)=>iso.replaceAll("-","");
function icsNextDay(iso:string){const d=new Date(iso+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+1);return icsDate(d.toISOString().slice(0,10));}
/** Downloadable .ics for a whole year — imports into Google/Apple/Outlook/phone calendars. */
export function buildHolidayCalendarIcs(year:number,school?:string|null,custom:HolidayOccasion[]=[],times?:HolidaySendTimes,overrides?:TermDateOverrides|null){const t=normalizeSendTimes(times);
 const schoolName=resolveSchoolName(school);
 const lines=["BEGIN:VCALENDAR","VERSION:2.0",`PRODID:-//${icsEscape(schoolName)}//Holidays//EN`,"CALSCALE:GREGORIAN","METHOD:PUBLISH",`X-WR-CALNAME:${icsEscape(schoolName)} Holidays ${year}`,"X-WR-TIMEZONE:Africa/Nairobi"];
 for(const o of occasionsForYear(year,custom).slice().sort((a,b)=>a.month-b.month||a.day-b.day)){
  const iso=`${year}-${String(o.month).padStart(2,"0")}-${String(o.day).padStart(2,"0")}`;
  lines.push("BEGIN:VEVENT",`UID:${o.key}-${year}@mukuyujs.schoolportal.eu.cc`,`DTSTAMP:${year}0101T000000Z`,
   `DTSTART;VALUE=DATE:${icsDate(iso)}`,`DTEND;VALUE=DATE:${icsNextDay(iso)}`,
   `SUMMARY:${icsEscape(`${o.emoji} ${o.name} — ${schoolName}`)}`,
   `DESCRIPTION:${icsEscape(`${o.headline} ${o.message} Wishes are sent automatically at ${t.slot1} and ${t.slot2} East African Time (Africa/Nairobi) from ${SYSTEM_SENDER_NAME}. https://mukuyujs.schoolportal.eu.cc`)}`,
   "TRANSP:TRANSPARENT","END:VEVENT");}
 for(const e of termEventsForYear(year,overrides)){
  lines.push("BEGIN:VEVENT",`UID:term-${e.period.level}-${e.period.key}-${e.edge}-${year}@mukuyujs.schoolportal.eu.cc`,`DTSTAMP:${year}0101T000000Z`,
   `DTSTART;VALUE=DATE:${icsDate(e.dateISO)}`,`DTEND;VALUE=DATE:${icsNextDay(e.dateISO)}`,
   `SUMMARY:${icsEscape(`${e.label} — ${schoolName}`)}`,
   `DESCRIPTION:${icsEscape(`${TERM_LEVEL_LABEL[e.period.level]}: ${e.period.label} ${e.period.start} to ${e.period.end} (${e.period.duration}). Kenya Ministry of Education term dates. https://mukuyujs.schoolportal.eu.cc`)}`,
   "TRANSP:TRANSPARENT","END:VEVENT");}
 lines.push("END:VCALENDAR");
 return lines.join("\r\n")+"\r\n";}
/** Downloadable CSV (opens in Excel/Sheets) with EVERY date of the year. */
export function buildHolidayCalendarCsv(year:number,school?:string|null,custom:HolidayOccasion[]=[],overrides?:TermDateOverrides|null){
 const schoolName=resolveSchoolName(school);
 const cell=(v:string)=>`"${v.replaceAll('"','""')}"`;
 const rows=[["Date","Day","Holiday","Greeting","School term dates","School","Portal"].map(cell).join(",")];
 const termByIso=new Map<string,string[]>();for(const e of termEventsForYear(year,overrides))termByIso.set(e.dateISO,[...(termByIso.get(e.dateISO)??[]),e.label]);
 const byIso=new Map(occasionsForYear(year,custom).map(o=>[`${year}-${String(o.month).padStart(2,"0")}-${String(o.day).padStart(2,"0")}`,o]));
 for(let t=Date.UTC(year,0,1);t<Date.UTC(year+1,0,1);t+=86400000){
  const iso=new Date(t).toISOString().slice(0,10);const o=byIso.get(iso);
  const weekday=new Date(t).toLocaleDateString("en-KE",{weekday:"long",timeZone:"UTC"});
  rows.push([iso,weekday,o?`${o.emoji} ${o.name}`:"",o?o.headline:"",(termByIso.get(iso)??[]).join("; "),schoolName,"https://mukuyujs.schoolportal.eu.cc"].map(cell).join(","));}
 return rows.join("\r\n")+"\r\n";}
const htmlEscape=(v:string)=>v.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
/** Kenya term-dates tables (junior + senior) for the print page. */
function termSection(year:number,overrides?:TermDateOverrides|null){
 const ty=termYear(year,overrides);if(!ty)return "";
 const table=(level:"junior"|"senior"|"all")=>{const rows=(level==="all"?termPeriodsForYear(year,undefined,overrides):termPeriodsForYear(year,level,overrides)).map(p=>`<tr><td>${p.emoji} <strong>${htmlEscape(p.label)}</strong></td><td>${p.start}</td><td>${p.end}</td><td>${htmlEscape(p.duration)}</td></tr>`).join("");
  return `<section><h2>${htmlEscape(TERM_LEVEL_LABEL[level])}</h2><table class="terms"><thead><tr><th>Period</th><th>Opens / starts</th><th>Closes / ends</th><th>Duration</th></tr></thead><tbody>${rows}</tbody></table></section>`;};
 const unified=ty.periods.every(p=>p.level==="all"||p.kind==="assessment"||p.kind==="exam");
 return `<h2 style="text-align:center;color:#7f1d1d;margin:22px 0 4px">🏫 Kenya school term dates ${year}</h2><p style="text-align:center;color:#555;margin:0 0 12px">${htmlEscape(ty.source)}</p><div class="grid">${unified?table("all"):table("junior")+table("senior")}</div>`;}
/** Compressed calendar layout: 2 or 4 months per page (Ian 2026-12-25). */
export type CalendarMonthsPerPage=2|4;
export function calendarPageLayout(monthsPerPage:CalendarMonthsPerPage){return monthsPerPage===4?{monthsPerPage,columns:2,rows:2,pages:3,orientation:"landscape" as const}:{monthsPerPage,columns:1,rows:2,pages:6,orientation:"portrait" as const};}
/** Colourful printable calendar with EVERY date (Print tab / PDF source), compressed to 2 or 4 months per page. */
export function buildHolidayCalendarPrintHtml(year:number,school?:string|null,motto?:string|null,custom:HolidayOccasion[]=[],monthsPerPage:CalendarMonthsPerPage=4,times?:HolidaySendTimes,overrides?:TermDateOverrides|null){const t=normalizeSendTimes(times);
 const schoolName=resolveSchoolName(school);const mottoText=(motto??"").trim()||DEFAULT_SCHOOL_MOTTO;
 const monthSections=CALENDAR_MONTH_NAMES.map((name,i)=>{
  const items=occasionsInMonth(year,i+1,custom);const byDay=new Map(items.map(({occasion:o})=>[o.day,o]));
  const termItems=termEventsForYear(year,overrides).filter(e=>e.dateISO.startsWith(`${year}-${String(i+1).padStart(2,"0")}-`));
  const termByDay=new Map<number,string[]>();for(const e of termItems){const d=Number(e.dateISO.slice(8));termByDay.set(d,[...(termByDay.get(d)??[]),e.label]);}
  const first=new Date(Date.UTC(year,i,1)).getUTCDay();const dim=new Date(Date.UTC(year,i+1,0)).getUTCDate();
  const cells=[...Array.from({length:first},()=>`<td class="empty"></td>`),
   ...Array.from({length:dim},(_,k)=>{const d=k+1,o=byDay.get(d),wd=new Date(Date.UTC(year,i,d)).getUTCDay(),te=termByDay.get(d);
    const title=[o?.name,...(te??[])].filter(Boolean).join(" · ");
    return `<td class="${o?"hol":wd===0||wd===6?"wknd":""}${te?" term":""}"${o?` style="background:linear-gradient(135deg,${o.colors[0]},${o.colors[1]});color:#fff" title="${htmlEscape(title)}"`:` title="${htmlEscape(title)}"`}>${d}${o?`<span>${o.emoji} ${htmlEscape(o.name)}</span>`:""}${te?`<span class="tl">🏫 ${htmlEscape(te.join("; "))}</span>`:""}</td>`;})].join("");
  const rows=[...items.map(({occasion:o,dateISO})=>`<li><span class="d" style="background:linear-gradient(135deg,${o.colors[0]},${o.colors[1]})">${o.day}</span> ${o.emoji} <strong>${o.day} ${name} ${year}: ${htmlEscape(o.name)}</strong> <small>${dateISO}</small></li>`),
   ...termItems.map(e=>`<li><span class="d" style="background:#0b2a5b">${Number(e.dateISO.slice(8))}</span> <strong>${htmlEscape(e.label)}</strong> <small>${e.dateISO} · ${e.period.start} → ${e.period.end} (${htmlEscape(e.period.duration)})</small></li>`)].join("")||`<li class="none">No holiday this month</li>`;
  return `<section class="month"><h2>${name} ${year}</h2><table><thead><tr>${["Su","Mo","Tu","We","Th","Fr","Sa"].map(d=>`<th>${d}</th>`).join("")}</tr></thead><tbody>${cells.replace(/(<td[^>]*>.*?<\/td>){7}/g,"<tr>$&</tr>")}</tbody></table><ul>${rows}</ul></section>`;});
 const layout=calendarPageLayout(monthsPerPage);
 const months=Array.from({length:layout.pages},(_,pg)=>`<div class="page" style="grid-template-columns:repeat(${layout.columns},1fr)">${monthSections.slice(pg*monthsPerPage,(pg+1)*monthsPerPage).join("")}</div>`).join("");
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${htmlEscape(schoolName)} — Calendar ${year}</title>
<style>body{font-family:Georgia,serif;margin:32px;color:#172554}header{text-align:center;background:linear-gradient(135deg,#0b2a5b,#14532d 55%,#b91c1c);color:#fff;border-radius:16px;padding:24px}h1{margin:0;font-size:28px}header p{margin:6px 0 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin-top:20px}.page{display:grid;gap:12px;margin-top:14px;page-break-after:always;break-after:page}.page:last-child{page-break-after:auto;break-after:auto}section{border:2px solid #e5e0d5;border-radius:14px;padding:14px;break-inside:avoid}h2{margin:0 0 10px;color:#7f1d1d}table{width:100%;border-collapse:collapse;text-align:center}th{background:#0b2a5b;color:#fff;padding:4px;border-radius:4px}td{padding:5px 2px;font-weight:bold;border:1px solid #f0ead8}td span{display:block;font-size:11px}td.wknd{background:#fef2f2;color:#b91c1c}td.term{outline:3px solid #c9a227;outline-offset:-3px}td .tl{font-size:9px;color:#7f1d1d;font-weight:bold}td.empty{background:#faf8f2}table.terms td{text-align:left;font-weight:normal}table.terms th{text-align:left}ul{list-style:none;margin:10px 0 0;padding:0}li{padding:6px 0;border-bottom:1px dashed #e5e0d5}.d{display:inline-block;min-width:26px;text-align:center;color:#fff;font-weight:bold;border-radius:8px;padding:2px 4px;margin-right:6px}small{color:#666}.none{color:#888}footer{text-align:center;margin-top:24px;color:#444}@media print{body{margin:8px}header{padding:12px}h1{font-size:20px}section.month{padding:8px}td{padding:2px 1px;font-size:12px}li{padding:2px 0;font-size:11px}}@page{size:A4 ${layout.orientation};margin:8mm}</style></head>
<body><header><h1>📅 ${htmlEscape(schoolName)}</h1><p><strong>Holidays &amp; Events Calendar ${year}</strong> · ${htmlEscape(mottoText)}</p><p>All dates shown · holidays highlighted · wishes sent automatically twice on each holiday — ${t.slot1} &amp; ${t.slot2} East African Time (Africa/Nairobi)</p></header>
${termSection(year,overrides)}${months}
<footer>—<br><strong>${htmlEscape(schoolName)}</strong><br>https://mukuyujs.schoolportal.eu.cc</footer>
<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),300))</script></body></html>`;}

