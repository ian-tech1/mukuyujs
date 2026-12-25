import { emailFooter, resolveSchoolName, DEFAULT_SCHOOL_MOTTO } from "./email-footer.ts";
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
export type HolidaySettings={enabled:boolean;portalEnabled:boolean;emailEnabled:boolean;includeParents:boolean;includeTeachers:boolean;includeAdmins:boolean;backgroundEnabled:boolean;custom:HolidayOccasion[]};
export const DEFAULT_HOLIDAY_SETTINGS:HolidaySettings={enabled:true,portalEnabled:true,emailEnabled:true,includeParents:true,includeTeachers:true,includeAdmins:true,backgroundEnabled:true,custom:[]};
export function normalizeHolidaySettings(v:unknown):HolidaySettings{const o=(v&&typeof v==="object"?v:{}) as Partial<HolidaySettings>;return{...DEFAULT_HOLIDAY_SETTINGS,...o,custom:Array.isArray(o.custom)?o.custom.filter(c=>c&&c.key&&c.name&&c.month>=1&&c.month<=12&&c.day>=1&&c.day<=31).slice(0,50):[]};}
export function holidaySlot(now=new Date()):1|2{const h=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Nairobi",hour:"2-digit",hourCycle:"h23"}).format(now));return h<12?1:2;}

export function upcomingOccasions(now=new Date(),days=60,custom:HolidayOccasion[]=[]){const today=nairobiDateISO(now);const out:{occasion:HolidayOccasion;dateISO:string;inDays:number;label:string}[]=[];for(let i=0;i<=days;i++){const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+i);const iso=d.toISOString().slice(0,10);const o=occasionOn(iso,custom);if(o)out.push({occasion:o,dateISO:iso,inDays:i,label:i===0?"Today":i===1?"Tomorrow":`In ${i} days`});}return out;}
export function todayTomorrowHoliday(now=new Date(),custom:HolidayOccasion[]=[]){const u=upcomingOccasions(now,1,custom);return{today:u.find(x=>x.inDays===0)??null,tomorrow:u.find(x=>x.inDays===1)??null,next:upcomingOccasions(now,366,custom)[0]??null};}

// --- Countdown, next auto-send slot, preview & delivery-log helpers ---
export const HOLIDAY_SEND_TIMES=["05:30","17:30"] as const; // Africa/Nairobi (UTC+3, no DST)
const nairobiMidnightUTC=(dateISO:string)=>{const[y,m,d]=dateISO.split("-").map(Number);return Date.UTC(y,m-1,d)-3*3600_000;};
export function formatCountdown(ms:number){if(ms<=0)return"now";const s=Math.floor(ms/1000),d=Math.floor(s/86400),h=Math.floor(s%86400/3600),mi=Math.floor(s%3600/60),se=s%60;
 return d>0?`${d}d ${h}h ${mi}m`:h>0?`${h}h ${String(mi).padStart(2,"0")}m ${String(se).padStart(2,"0")}s`:`${mi}m ${String(se).padStart(2,"0")}s`;}
export function nextSendSlot(now=new Date()){const today=nairobiDateISO(now);
 for(const[slot,time]of[[1,"05:30"],[2,"17:30"]]as const){const[h,mi]=time.split(":").map(Number);const at=nairobiMidnightUTC(today)+(h*60+mi)*60_000;
  if(at>now.getTime())return{slot:slot as 1|2,time,dateISO:today,atISO:new Date(at).toISOString(),inMs:at-now.getTime(),label:`Today ${time}`};}
 const d=new Date(today+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+1);const iso=d.toISOString().slice(0,10);
 const at=nairobiMidnightUTC(iso)+(5*60+30)*60_000;
 return{slot:1 as 1|2,time:"05:30",dateISO:iso,atISO:new Date(at).toISOString(),inMs:at-now.getTime(),label:`Tomorrow 05:30`};}
export function holidayCountdown(now=new Date(),custom:HolidayOccasion[]=[]){
 const up=upcomingOccasions(now,366,custom);const today=up.find(x=>x.inDays===0)??null;
 const target=today??up[0]??null;if(!target)return{today:null,next:null,send:nextSendSlot(now)};
 const at=today?nairobiMidnightUTC(target.dateISO)+86400_000:nairobiMidnightUTC(target.dateISO);
 return{today,next:{...target,atISO:new Date(at).toISOString(),inMs:Math.max(0,at-now.getTime()),countdown:formatCountdown(at-now.getTime())},send:nextSendSlot(now)};}
export function previewHolidayGreeting(occasion:HolidayOccasion,name="Ian Muhandichi",role="super_admin",school?:string|null,motto?:string|null){
 const g=greetingFor(occasion,name,role,school,motto);const schoolName=resolveSchoolName(school);
 return{subject:g.title,title:g.title,school:schoolName,motto:(motto??"").trim()||DEFAULT_SCHOOL_MOTTO,body:`${g.body}\n\n— ${SYSTEM_SENDER_NAME}\n\n${emailFooter(schoolName)}`,from:`${SYSTEM_SENDER_NAME} <no-reply@…>`,
  portalScope:`${SYSTEM_SENDER_NAME} · Holiday wishes · ${occasion.name}`,emoji:occasion.emoji,headline:occasion.headline,colors:occasion.colors};}
export type HolidayDeliveryRow={occasion_key:string;occasion_year:number;channel:string;status:string;slot:number;detail?:string;created_at?:string;full_name?:string;email?:string;role?:string};
export function summarizeDeliveries(rows:HolidayDeliveryRow[]){
 const by=(f:(r:HolidayDeliveryRow)=>string)=>rows.reduce<Record<string,number>>((a,r)=>{const k=f(r);a[k]=(a[k]??0)+1;return a;},{});
 return{total:rows.length,portal:rows.filter(r=>r.channel==="portal").length,email:rows.filter(r=>r.channel==="email").length,
  sent:rows.filter(r=>r.status==="sent").length,failed:rows.filter(r=>r.status==="failed").length,pending:rows.filter(r=>r.status==="pending").length,
  byOccasion:by(r=>`${r.occasion_key} ${r.occasion_year}`),bySlot:by(r=>`slot ${r.slot}`)};}
