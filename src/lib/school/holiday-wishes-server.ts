import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { getSql, type Sql } from "@/lib/db";
import { requireActor } from "@/lib/school/api";
import { isTrueSuper } from "@/lib/school/actor";
import { greetingFor, holidaySlot, dueHolidaySlots, holidayBannerPath, termNoticesOn, SYSTEM_SENDER_ID, SYSTEM_SENDER_NAME, nairobiDateISO, normalizeHolidaySettings, occasionOn, occasionsForYear, type HolidayOccasion, type HolidaySettings } from "@/lib/school/holiday-wishes";
import { bannerPng } from "@/lib/school/holiday-banner-png";
import { holidayGreetingImage, type HolidayGreetingImage } from "@/lib/school/holiday-greeting-images";
import { emailFooter, emailFooterHtml, emailFromHeader, resolveSchoolName, withEmailFooter } from "@/lib/school/email-footer";
import { captureRowAfterWrite, captureRowsAfterWrite, withSyncCapture } from "@/lib/school/domain/capture";
import { normalizeTermDateOverrides, type TermDateOverrides } from "@/lib/school/term-dates";
async function loadTermOverrides(sql:Sql):Promise<TermDateOverrides>{try{const rows=await sql<{overrides:unknown}>`select overrides from term_date_overrides where id=1`;const v=rows[0]?.overrides;return normalizeTermDateOverrides(typeof v==="string"?JSON.parse(v):v);}catch{return[];}}

// School name/motto exactly as set in Settings (school_profile), e.g. MUKUYU JUNIOR SECONDARY SCHOOL.
async function loadSchoolIdentity(sql:Sql){try{const rows=await sql<{name:string;motto:string}>`select name,motto from school_profile where id=1`;
 return{name:resolveSchoolName(rows[0]?.name),motto:(rows[0]?.motto??"").trim()||"Hard Work Pays"};}catch{return{name:resolveSchoolName(null),motto:"Hard Work Pays"};}}
// ALL occasions use the approved photo format (Ian 2026-12-26, final4):
// full-bleed school + learners photo, coloured wishes ON the photo, school
// name/motto and mukuyujs.schoolportal.eu.cc link on the photo, occasion
// motif. Christmas/Boxing Day bytes are bundled server-only (approved
// final4); every other occasion banner is a public asset fetched once and
// cached in-module, with the generic banner then the generated PNG as
// fallbacks so an email never goes out without a photo.
const bannerCache=new Map<string,Buffer>();
async function fetchBanner(path:string):Promise<Buffer|null>{
 const hit=bannerCache.get(path);if(hit)return hit;
 try{const r=await fetch(`https://mukuyujs.schoolportal.eu.cc${path}`);if(!r.ok)return null;
  const buf=Buffer.from(await r.arrayBuffer());
  if(buf.length<10_000||buf.length>400_000||buf[0]!==0xff||buf[1]!==0xd8)return null;
  bannerCache.set(path,buf);return buf;}catch{return null;}}
async function greetingImage(occasion:HolidayOccasion,school:{name:string;motto:string}):Promise<HolidayGreetingImage>{
 const bundled=holidayGreetingImage(occasion.key);if(bundled)return bundled;
 const path=holidayBannerPath(occasion.key);
 const buf=await fetchBanner(path)??await fetchBanner("/holiday-banners/generic.jpg");
 if(buf)return{content:buf,filename:`mukuyu-${occasion.key}.jpg`,contentType:"image/jpeg"};
 return{content:bannerPng(occasion,school.name,school.motto),filename:"mukuyu-holiday-greeting.png",contentType:"image/png"};}
async function termImage(school:{name:string;motto:string}):Promise<HolidayGreetingImage>{
 const buf=await fetchBanner("/holiday-banners/term.jpg")??await fetchBanner("/holiday-banners/generic.jpg");
 if(buf)return{content:buf,filename:"mukuyu-term-dates.jpg",contentType:"image/jpeg"};
 return greetingImage({key:"generic",name:"School Term Dates",month:1,day:1,emoji:"🏫",headline:"School Term Dates",message:"",colors:["#0b2a5b","#c9a227"]},school);}
async function loadSettings(sql:Sql):Promise<HolidaySettings>{
 const rows=await sql<{settings:unknown}>`select settings from holiday_wishes_settings where id=1`;
 return normalizeHolidaySettings(rows[0]?.settings);}
export const getHolidayWishesSettings=createServerFn({method:"GET"}).handler(async()=>{
 const me=await requireActor(); if(!isTrueSuper(me)) throw new Error("Only the super admin can view holiday-wishes settings.");
 return loadSettings(await getSql());});
export const getHolidayBackgroundSetting=createServerFn({method:"GET"}).handler(async()=>{
 try{const s=await loadSettings(await getSql());return{backgroundEnabled:s.enabled&&s.backgroundEnabled};}catch{return{backgroundEnabled:true};}});
export const saveHolidayWishesSettings=createServerFn({method:"POST"})
 .validator((i:HolidaySettings)=>normalizeHolidaySettings(i))
 .handler(async({data})=>{const me=await requireActor(); if(!isTrueSuper(me)) throw new Error("Only the super admin can change holiday-wishes settings.");
  const sql=await getSql();
  await sql`insert into holiday_wishes_settings(id,settings,updated_by,updated_at) values(1,${JSON.stringify(data)}::jsonb,${me.id},now())
   on conflict(id) do update set settings=excluded.settings,updated_by=excluded.updated_by,updated_at=now()`;
  return data;});
export const sendHolidayWishesNow=createServerFn({method:"POST"}).handler(async()=>{
 const me=await requireActor(); if(!isTrueSuper(me)) throw new Error("Only the super admin can send holiday wishes now.");
 return runHolidayWishes(await getSql(),new Date(),{forceEmail:true,source:"manual"});});

export type HolidayTestRecipient={id:string;email:string;full_name:string;role:string};
export const listHolidayTestRecipients=createServerFn({method:"GET"}).handler(async()=>{
 const me=await requireActor(); if(!isTrueSuper(me)) throw new Error("Only the super admin can test holiday wishes.");
 const sql=await getSql();
 return sql<HolidayTestRecipient>`select id,email,full_name,role from users where active=true and role in ('teacher','admin','super_admin','parent') order by role,full_name limit 1000`;});
export const sendHolidayWishTest=createServerFn({method:"POST"})
 .validator((i:{userId?:string;email?:string;occasionKey?:string;portal?:boolean;emailChannel?:boolean})=>i??{})
 .handler(async({data})=>{const me=await requireActor(); if(!isTrueSuper(me)) throw new Error("Only the super admin can test holiday wishes.");
  const sql=await getSql(); const settings=await loadSettings(sql);
  const year=Number(nairobiDateISO().slice(0,4));
  const occasion=occasionsForYear(year,settings.custom).find(o=>o.key===data.occasionKey)??occasionOn(nairobiDateISO(),settings.custom)??occasionsForYear(year,settings.custom).find(o=>o.key==="christmas")!;
  let target:HolidayTestRecipient|undefined;
  if(data.userId){const rows=await sql<HolidayTestRecipient>`select id,email,full_name,role from users where id=${data.userId} and active=true`;target=rows[0];if(!target)throw new Error("Selected person was not found or is not active.");}
  else{const email=(data.email||me.email||"").trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error("Enter a valid test email address.");
   const rows=await sql<HolidayTestRecipient>`select id,email,full_name,role from users where lower(email)=${email} and active=true limit 1`;
   target=rows[0]??{id:"",email,full_name:me.fullName||"Friend",role:me.role};}
  const school=await loadSchoolIdentity(sql);const g=greetingFor(occasion,target.full_name,target.role,school.name,school.motto);
  const title=`[TEST] ${g.title}`, body=`This is a test holiday wish from ${school.name} — please ignore.\n\n${g.body}\n\n— ${SYSTEM_SENDER_NAME}\n\n${emailFooter(school.name)}`;
  let portal=false,emailSent=false,emailReason="";
  if(data.portal!==false&&target.id){const id=`ntf_${randomBytes(9).toString("hex")}`;
   await withSyncCapture(sql,async(tx,capture)=>{
    await tx`insert into notifications(id,from_user,to_user,title,body,kind,scope_label) values(${id},${SYSTEM_SENDER_ID},${target!.id},${title},${body},'notification',${SYSTEM_SENDER_NAME+" · Holiday wishes test · "+occasion.name})`;
    const inserted=await tx<{user_id:string}>`insert into notification_recipients(notification_id,user_id) values(${id},${target!.id}) on conflict do nothing returning user_id`;
    await captureRowAfterWrite(tx,capture,"notifications",[id],{actorId:me.id,origin:"web"});
    await captureRowsAfterWrite(tx,capture,"notification_recipients",inserted.map(r=>[id,r.user_id]),{actorId:me.id,origin:"web"});});
   portal=true;}
  if(data.emailChannel!==false){if(!target.email?.includes("@"))emailReason="No email address for this person.";
   else{const r=await emailWish(target.email,title,body,await greetingImage(occasion,school),school.name);emailSent=r.sent;emailReason=r.sent?"":(r.reason??"failed");}}
  // Deliberately no holiday_wish_deliveries row: a test must not block the real occasion send.
  return{occasion:occasion.key,occasionName:occasion.name,to:target.email||target.full_name,name:target.full_name,portal,email:emailSent,emailReason};});

async function emailWish(to:string,title:string,body:string,image:HolidayGreetingImage,schoolName?:string){
 const key=process.env.RESEND_API_KEY, from=emailFromHeader(schoolName,process.env.EMAIL_FROM); // From display name = set school name, not SYSTEM AUTOMATIC NOTIFICATIONS (portal/body only)
 if(!key) return{sent:false,reason:"RESEND_API_KEY not configured"};
 // Photo/PNG via CID: Gmail/phones cannot open SVG attachments or data-URI SVG.
 const cid="mukuyu-holiday-greeting";
 const text=withEmailFooter(body,schoolName);
 const htmlBody=body.trimEnd().replace(/\n\n—\n[^\n]+\nhttps:\/\/mukuyujs\.schoolportal\.eu\.cc$/,"");
 const html=`<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto"><img alt="Holiday greeting card" width="640" style="width:100%;max-width:640px;height:auto;border-radius:16px" src="cid:${cid}"/><h1>${title}</h1><p style="white-space:pre-line;font-size:16px;line-height:1.6">${htmlBody.replace(/</g,"&lt;")}</p>${emailFooterHtml(schoolName)}</div>`;
 try{const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${key}`,"Content-Type":"application/json"},
  body:JSON.stringify({from,to:[to],subject:title,text,html,attachments:[{filename:image.filename,content:image.content.toString("base64"),content_type:image.contentType,content_id:cid}]})});
  return r.ok?{sent:true}:{sent:false,reason:`HTTP ${r.status}`};}catch(e){return{sent:false,reason:e instanceof Error?e.message:"failed"};}}

/**
 * Send every DUE slot for today's occasion (catch-up), at the super-admin
 * adjustable send times in East African Time (Africa/Nairobi; default
 * 05:30 & 17:30). A late/missed cron therefore no longer loses a slot — the
 * next cron, backup cron or opportunistic portal trigger sends whatever is
 * due, and the holiday_wish_deliveries primary key (occasion, year, user,
 * channel, slot) makes every rerun a no-op for slots already sent, so
 * already-sent wishes are never resent. Failed emails are retried on the
 * next run. Manual "send now" (forceEmail) force-resends only the CURRENT
 * slot's holiday email; an earlier due slot caught up in the same run is
 * deduped, never force-resent.
 *
 * School term dates: exactly ONE email + ONE portal notice per term
 * opening/closing per recipient (slot 1 dedupe key, sent once slot 1 is
 * due) — never twice daily, never force-resent by "send now".
 */
type WishUser={id:string;email:string;full_name:string;role:string};
async function deliver(sql:Sql,users:WishUser[],args:{key:string;year:number;slots:(1|2)[];forceSlot?:1|2|null;
 title:string;bodyFor:(u:WishUser)=>string;scope:string;image:HolidayGreetingImage;schoolName:string;
 portalEnabled:boolean;emailEnabled:boolean}){
 let portal=0,email=0,failed=0;
 for(const slot of args.slots)for(const u of users){const body=args.bodyFor(u);
  if(args.portalEnabled){
   const claim=await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,slot)
    values(${args.key},${args.year},${u.id},'portal',${slot}) on conflict do nothing returning user_id`;
   if(claim.length){const id=`ntf_${randomBytes(9).toString("hex")}`;
    await withSyncCapture(sql,async(tx,capture)=>{
     await tx`insert into notifications(id,from_user,to_user,title,body,kind,scope_label)
      values(${id},${SYSTEM_SENDER_ID},${u.id},${args.title},${body},'notification',${args.scope})`;
     const inserted=await tx<{user_id:string}>`insert into notification_recipients(notification_id,user_id) values(${id},${u.id}) on conflict do nothing returning user_id`;
     await captureRowAfterWrite(tx,capture,"notifications",[id],{actorId:u.id,origin:"web"});
     await captureRowsAfterWrite(tx,capture,"notification_recipients",inserted.map(r=>[id,r.user_id]),{actorId:u.id,origin:"web"});});
    portal++;}}
  if(args.emailEnabled&&u.email?.includes("@")){
   const force=args.forceSlot===slot;
   const claim=force
    ? await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,status,slot)
       values(${args.key},${args.year},${u.id},'email','pending',${slot})
       on conflict(occasion_key,occasion_year,user_id,channel,slot) do update set status='pending',detail='',created_at=now()
       returning user_id`
    : await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,status,slot)
       values(${args.key},${args.year},${u.id},'email','pending',${slot})
       on conflict(occasion_key,occasion_year,user_id,channel,slot) do update set status='pending',detail='',created_at=now()
         where holiday_wish_deliveries.status='failed'
            or (holiday_wish_deliveries.status='pending' and holiday_wish_deliveries.created_at<now()-interval '30 minutes')
       returning user_id`;
   if(claim.length){const r=await emailWish(u.email,args.title,body,args.image,args.schoolName);
    await sql`update holiday_wish_deliveries set status=${r.sent?"sent":"failed"},detail=${r.sent?"":(r.reason??"")}
     where occasion_key=${args.key} and occasion_year=${args.year} and user_id=${u.id} and channel='email' and slot=${slot}`;
    if(r.sent)email++;else failed++;}}}
 return{portal,email,failed};}
export async function runHolidayWishes(sql:Sql,now=new Date(),opts:{forceEmail?:boolean;source?:"cron"|"manual"|"opportunistic"}={}){
 const date=nairobiDateISO(now), year=Number(date.slice(0,4));
 const settings=await loadSettings(sql);
 const base={date,slots:[] as number[],portal:0,email:0,failed:0,termPortal:0,termEmail:0};
 if(!settings.enabled) return{...base,occasion:null,skipped:"disabled"};
 const occasion=occasionOn(date,settings.custom);
 const school=await loadSchoolIdentity(sql);
 const termNotices=settings.termDateNotices?termNoticesOn(date,school.name,school.motto,await loadTermOverrides(sql)):[];
 if(!occasion&&!termNotices.length) return{...base,occasion:null,skipped:"no occasion today"};
 const current=holidaySlot(now,settings.sendTimes);
 let slots=dueHolidaySlots(now,{earlyWindow:opts.source==="cron",times:settings.sendTimes});
 if(opts.forceEmail&&occasion&&!slots.includes(current))slots=[...slots,current].sort() as (1|2)[];
 if(!slots.length) return{...base,occasion:occasion?.key??null,skipped:"no slot due yet"};
 const roles=[...(settings.includeTeachers?["teacher"]:[]),...(settings.includeAdmins?["admin","super_admin"]:[]),...(settings.includeParents?["parent"]:[])];
 if(!roles.length) return{...base,occasion:occasion?.key??null,skipped:"no audiences enabled",slots};
 const users=await sql<WishUser>`
  select id,email,full_name,role from users where active=true and role=any(${roles}::text[]) order by role,full_name`;
 let portal=0,email=0,failed=0,termPortal=0,termEmail=0;
 if(occasion){
  const image=await greetingImage(occasion,school);
  const r=await deliver(sql,users,{key:occasion.key,year,slots,forceSlot:opts.forceEmail?current:null,
   title:greetingFor(occasion,"", "admin",school.name,school.motto).title,
   bodyFor:u=>`${greetingFor(occasion,u.full_name,u.role,school.name,school.motto).body}\n\n— ${SYSTEM_SENDER_NAME}\n\n${emailFooter(school.name)}`,
   scope:`${SYSTEM_SENDER_NAME} · Holiday wishes · ${occasion.name}`,image,schoolName:school.name,
   portalEnabled:settings.portalEnabled,emailEnabled:settings.emailEnabled});
  portal=r.portal;email=r.email;failed+=r.failed;}
 // Term dates: ONE notice per opening/closing, once slot 1 is due.
 if(termNotices.length&&slots.includes(1)){
  const image=await termImage(school);
  for(const notice of termNotices){
   const r=await deliver(sql,users,{key:notice.key,year,slots:[1],forceSlot:null,
    title:notice.title,
    bodyFor:()=>`${notice.body}\n\n— ${SYSTEM_SENDER_NAME}\n\n${emailFooter(school.name)}`,
    scope:`${SYSTEM_SENDER_NAME} · School term dates`,image,schoolName:school.name,
    portalEnabled:settings.portalEnabled,emailEnabled:settings.emailEnabled});
   termPortal+=r.portal;termEmail+=r.email;failed+=r.failed;}}
 return{date,occasion:occasion?.key??null,slot:current,slots,sendTimes:settings.sendTimes,sender:SYSTEM_SENDER_NAME,
  recipients:users.length,portal,email,failed,termPortal,termEmail,termNotices:termNotices.map(n=>n.key)};}

/**
 * Opportunistic catch-up trigger, called fire-and-forget by the portal shell
 * (idle, once per browser session) so wishes still go out automatically even
 * if a Vercel cron run is late, fails, or CRON_SECRET is misconfigured.
 * Deliberately unauthenticated but tightly bounded: it can only send slots
 * that are already due for today's occasion (no choice of occasion,
 * recipients or content), and a DB claim (migration 0070, 30-minute reclaim)
 * throttles it across instances; per-recipient dedupe makes repeats no-ops.
 * If the claim table is missing it falls back to an in-memory throttle.
 */
let lastOpportunisticCheck=0;
export const maybeSendDueHolidayWishes=createServerFn({method:"POST"}).handler(async()=>{
 try{
  const now=new Date();
  const sql=await getSql();
  const settings=await loadSettings(sql);
  const due=dueHolidaySlots(now,{times:settings.sendTimes});
  if(!due.length)return{checked:false,reason:"no slot due"};
  if(!settings.enabled||(!occasionOn(nairobiDateISO(now),settings.custom)&&!(settings.termDateNotices&&termNoticesOn(nairobiDateISO(now),null,null,await loadTermOverrides(sql)).length)))return{checked:false,reason:"no occasion today"};
  const key=`${nairobiDateISO(now)}:${due.join(",")}`;
  try{
   const claim=await sql<{run_key:string}>`insert into holiday_wish_runs(run_key) values(${key})
    on conflict(run_key) do update set claimed_at=now() where holiday_wish_runs.claimed_at<now()-interval '30 minutes'
    returning run_key`;
   if(!claim.length)return{checked:false,reason:"already checked recently"};
  }catch{
   if(Date.now()-lastOpportunisticCheck<30*60_000)return{checked:false,reason:"already checked recently"};
   lastOpportunisticCheck=Date.now();
  }
  const r=await runHolidayWishes(sql,now,{source:"opportunistic"});
  return{checked:true,...r};
 }catch(e){return{checked:false,reason:e instanceof Error?e.message:"failed"};}
});

export type HolidayDeliveryLogRow={occasion_key:string;occasion_year:number;channel:string;status:string;slot:number;detail:string;created_at:string;full_name:string;email:string;role:string};
export const getHolidayDeliveryLog=createServerFn({method:"GET"}).handler(async()=>{
 const me=await requireActor(); if(!isTrueSuper(me)) throw new Error("Only the super admin can view the holiday delivery log.");
 const sql=await getSql();
 try{
  const rows=await sql<HolidayDeliveryLogRow>`select d.occasion_key,d.occasion_year,d.channel,d.status,d.slot,d.detail,
   to_char(d.created_at at time zone 'Africa/Nairobi','YYYY-MM-DD HH24:MI') as created_at,
   coalesce(u.full_name,'') as full_name,coalesce(u.email,'') as email,coalesce(u.role,'') as role
   from holiday_wish_deliveries d left join users u on u.id=d.user_id
   order by d.created_at desc limit 100`;
  const summary=await sql<{occasion_key:string;occasion_year:number;channel:string;status:string;slot:number;n:number}>`
   select occasion_key,occasion_year,channel,status,slot,count(*)::int as n from holiday_wish_deliveries
   where created_at>now()-interval '120 days' group by 1,2,3,4,5 order by occasion_year desc,occasion_key,channel,slot`;
  const audiences=await sql<{role:string;n:number}>`select role,count(*)::int as n from users
   where active=true and role in ('teacher','admin','super_admin','parent') group by role order by role`;
  return{rows,summary,audiences,note:""};
 }catch(e){return{rows:[] as HolidayDeliveryLogRow[],summary:[],audiences:[],note:e instanceof Error?e.message:"Delivery log unavailable (migration 0067/0068 may not have run yet)."};}});
