import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { getSql, type Sql } from "@/lib/db";
import { requireActor } from "@/lib/school/api";
import { isTrueSuper } from "@/lib/school/actor";
import { greetingFor, holidaySlot, SYSTEM_SENDER_ID, SYSTEM_SENDER_NAME, nairobiDateISO, normalizeHolidaySettings, occasionOn, occasionsForYear, type HolidaySettings } from "@/lib/school/holiday-wishes";
import { bannerPng } from "@/lib/school/holiday-banner-png";
import { emailFooter, emailFooterHtml, emailFromHeader, resolveSchoolName, withEmailFooter } from "@/lib/school/email-footer";
import { captureRowAfterWrite, captureRowsAfterWrite, withSyncCapture } from "@/lib/school/domain/capture";

// School name/motto exactly as set in Settings (school_profile), e.g. MUKUYU JUNIOR SECONDARY SCHOOL.
async function loadSchoolIdentity(sql:Sql){try{const rows=await sql<{name:string;motto:string}>`select name,motto from school_profile where id=1`;
 return{name:resolveSchoolName(rows[0]?.name),motto:(rows[0]?.motto??"").trim()||"Hard Work Pays"};}catch{return{name:resolveSchoolName(null),motto:"Hard Work Pays"};}}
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
 return runHolidayWishes(await getSql(),new Date(),{forceEmail:true});});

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
   else{const r=await emailWish(target.email,title,body,bannerPng(occasion,school.name,school.motto),school.name);emailSent=r.sent;emailReason=r.sent?"":(r.reason??"failed");}}
  // Deliberately no holiday_wish_deliveries row: a test must not block the real occasion send.
  return{occasion:occasion.key,occasionName:occasion.name,to:target.email||target.full_name,name:target.full_name,portal,email:emailSent,emailReason};});

async function emailWish(to:string,title:string,body:string,png:Buffer,schoolName?:string){
 const key=process.env.RESEND_API_KEY, from=emailFromHeader(schoolName,process.env.EMAIL_FROM); // From display name = set school name, not SYSTEM AUTOMATIC NOTIFICATIONS (portal/body only)
 if(!key) return{sent:false,reason:"RESEND_API_KEY not configured"};
 // PNG via CID: Gmail/phones cannot open SVG attachments or data-URI SVG.
 const cid="mukuyu-holiday-greeting";
 const text=withEmailFooter(body,schoolName);
 const htmlBody=body.trimEnd().replace(/\n\n—\n[^\n]+\nhttps:\/\/mukuyujs\.schoolportal\.eu\.cc$/,"");
 const html=`<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto"><img alt="Holiday greeting card" width="640" style="width:100%;max-width:640px;height:auto;border-radius:16px" src="cid:${cid}"/><h1>${title}</h1><p style="white-space:pre-line;font-size:16px;line-height:1.6">${htmlBody.replace(/</g,"&lt;")}</p>${emailFooterHtml(schoolName)}</div>`;
 try{const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${key}`,"Content-Type":"application/json"},
  body:JSON.stringify({from,to:[to],subject:title,text,html,attachments:[{filename:"mukuyu-holiday-greeting.png",content:png.toString("base64"),content_type:"image/png",content_id:cid}]})});
  return r.ok?{sent:true}:{sent:false,reason:`HTTP ${r.status}`};}catch(e){return{sent:false,reason:e instanceof Error?e.message:"failed"};}}

export async function runHolidayWishes(sql:Sql,now=new Date(),opts:{forceEmail?:boolean}={}){
 const date=nairobiDateISO(now), year=Number(date.slice(0,4)), slot=holidaySlot(now);
 const settings=await loadSettings(sql);
 if(!settings.enabled) return{date,occasion:null,skipped:"disabled",portal:0,email:0,failed:0};
 const occasion=occasionOn(date,settings.custom);
 if(!occasion) return{date,occasion:null,skipped:"no occasion today",portal:0,email:0,failed:0};
 const roles=[...(settings.includeTeachers?["teacher"]:[]),...(settings.includeAdmins?["admin","super_admin"]:[]),...(settings.includeParents?["parent"]:[])];
 if(!roles.length) return{date,occasion:occasion.key,skipped:"no audiences enabled",portal:0,email:0,failed:0};
 // Parents only where account successfully created/active (users row role=parent, active).
 const users=await sql<{id:string;email:string;full_name:string;role:string}>`
  select id,email,full_name,role from users where active=true and role=any(${roles}::text[]) order by role,full_name`;
 const school=await loadSchoolIdentity(sql);const png=bannerPng(occasion,school.name,school.motto); let portal=0,email=0,failed=0;
 for(const u of users){const g0=greetingFor(occasion,u.full_name,u.role,school.name,school.motto);const g={...g0,body:g0.body+`\n\n— ${SYSTEM_SENDER_NAME}\n\n${emailFooter(school.name)}`};
  if(settings.portalEnabled){
   const claim=await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,slot)
    values(${occasion.key},${year},${u.id},'portal',${slot}) on conflict do nothing returning user_id`;
   if(claim.length){const id=`ntf_${randomBytes(9).toString("hex")}`;
    await withSyncCapture(sql,async(tx,capture)=>{
     await tx`insert into notifications(id,from_user,to_user,title,body,kind,scope_label)
      values(${id},${SYSTEM_SENDER_ID},${u.id},${g.title},${g.body},'notification',${SYSTEM_SENDER_NAME+" · Holiday wishes · "+occasion.name})`;
     const inserted=await tx<{user_id:string}>`insert into notification_recipients(notification_id,user_id) values(${id},${u.id}) on conflict do nothing returning user_id`;
     await captureRowAfterWrite(tx,capture,"notifications",[id],{actorId:u.id,origin:"web"});
     await captureRowsAfterWrite(tx,capture,"notification_recipients",inserted.map(r=>[id,r.user_id]),{actorId:u.id,origin:"web"});});
    portal++;}}
  if(settings.emailEnabled&&u.email?.includes("@")){
   const claim=opts.forceEmail
    ? await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,status,slot)
       values(${occasion.key},${year},${u.id},'email','pending',${slot})
       on conflict(occasion_key,occasion_year,user_id,channel,slot) do update set status='pending',detail=''
       returning user_id`
    : await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,status,slot)
       values(${occasion.key},${year},${u.id},'email','pending',${slot}) on conflict do nothing returning user_id`;
   if(claim.length){const r=await emailWish(u.email,g.title,g.body,png,school.name);
    await sql`update holiday_wish_deliveries set status=${r.sent?"sent":"failed"},detail=${r.sent?"":(r.reason??"")}
     where occasion_key=${occasion.key} and occasion_year=${year} and user_id=${u.id} and channel='email' and slot=${slot}`;
    if(r.sent)email++;else failed++;}}}
 return{date,occasion:occasion.key,slot,sender:SYSTEM_SENDER_NAME,recipients:users.length,portal,email,failed};}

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
