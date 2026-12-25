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
F("mothers-day-note","Mother's Day",5,11,"💐","Happy Mother's Day!","To all our wonderful mothers and guardians — thank you for your love, sacrifice and support.",["#9d174d","#c9a227"]),
F("fathers-day-note","Father's Day",6,15,"👔","Happy Father's Day!","To all our wonderful fathers and guardians — thank you for your guidance, strength and support.",["#0b2a5b","#14532d"]),
];
export function easterSunday(year:number){const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;return{month,day};}
export function occasionsForYear(year:number,custom:HolidayOccasion[]=[]):HolidayOccasion[]{const e=easterSunday(year);const gf=new Date(Date.UTC(year,e.month-1,e.day-2)),em=new Date(Date.UTC(year,e.month-1,e.day+1));
return [...KENYA_HOLIDAYS,
F("good-friday","Good Friday",gf.getUTCMonth()+1,gf.getUTCDate(),"✝️","Blessed Good Friday","Wishing you a peaceful and reflective Good Friday with your family.",["#312e81","#c9a227"]),
F("easter-monday","Easter Monday",em.getUTCMonth()+1,em.getUTCDate(),"🐣","Happy Easter!","Wishing you and your family a joyful Easter filled with hope, renewal and happiness.",["#7c3aed","#f59e0b"]),
...custom];}
export function occasionOn(dateISO:string,custom:HolidayOccasion[]=[]){const[y,m,d]=dateISO.split("-").map(Number);return occasionsForYear(y,custom).find(o=>o.month===m&&o.day===d)??null;}
export function nairobiDateISO(now=new Date()){return new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);}
export function greetingFor(o:HolidayOccasion,name:string,role:string,school="Mukuyu Junior School"){const who=role==="parent"?"dear parent/guardian":role==="teacher"?"dear teacher":role==="super_admin"?"dear Super Admin":"dear admin";
return{title:`${o.emoji} ${o.headline}`,body:`Hello ${name||who},\n\n${o.message}\n\nWith warm wishes from ${school}. Hard Work Pays.`};}
export function bannerSvg(o:HolidayOccasion,school="Mukuyu Junior School"){const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;");
return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${o.colors[0]}"/><stop offset="1" stop-color="${o.colors[1]}"/></linearGradient></defs><rect width="1200" height="630" fill="url(#g)"/><circle cx="1050" cy="90" r="160" fill="#ffffff" opacity="0.14"/><circle cx="120" cy="560" r="190" fill="#ffffff" opacity="0.12"/><text x="600" y="215" font-size="120" text-anchor="middle">${o.emoji}</text><text x="600" y="345" font-family="Georgia,serif" font-size="72" font-weight="bold" fill="#ffffff" text-anchor="middle">${esc(o.headline)}</text><text x="600" y="425" font-family="Arial" font-size="34" fill="#fff7d6" text-anchor="middle">${esc(school)}</text><text x="600" y="485" font-family="Arial" font-size="26" fill="#ffffff" text-anchor="middle">Hard Work Pays</text></svg>`;}
export type HolidaySettings={enabled:boolean;portalEnabled:boolean;emailEnabled:boolean;includeParents:boolean;includeTeachers:boolean;includeAdmins:boolean;custom:HolidayOccasion[]};
export const DEFAULT_HOLIDAY_SETTINGS:HolidaySettings={enabled:true,portalEnabled:true,emailEnabled:true,includeParents:true,includeTeachers:true,includeAdmins:true,custom:[]};
export function normalizeHolidaySettings(v:unknown):HolidaySettings{const o=(v&&typeof v==="object"?v:{}) as Partial<HolidaySettings>;return{...DEFAULT_HOLIDAY_SETTINGS,...o,custom:Array.isArray(o.custom)?o.custom.filter(c=>c&&c.key&&c.name&&c.month>=1&&c.month<=12&&c.day>=1&&c.day<=31).slice(0,50):[]};}
