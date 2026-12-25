import { createServerFn } from "@tanstack/react-start";
import { randomBytes } from "node:crypto";
import { getSql, type Sql } from "@/lib/db";
import { requireActor } from "@/lib/school/api";
import { isTrueSuper } from "@/lib/school/actor";
import { greetingFor, nairobiDateISO, normalizeHolidaySettings, occasionOn, type HolidaySettings } from "@/lib/school/holiday-wishes";
import { bannerPng } from "@/lib/school/holiday-banner-png";
import { captureRowAfterWrite, captureRowsAfterWrite, withSyncCapture } from "@/lib/school/domain/capture";

async function loadSettings(sql:Sql):Promise<HolidaySettings>{
 const rows=await sql<{settings:unknown}>`select settings from holiday_wishes_settings where id=1`;
 return normalizeHolidaySettings(rows[0]?.settings);}
export const getHolidayWishesSettings=createServerFn({method:"GET"}).handler(async()=>{
 const me=await requireActor(); if(!isTrueSuper(me)) throw new Error("Only the super admin can view holiday-wishes settings.");
 return loadSettings(await getSql());});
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

async function emailWish(to:string,title:string,body:string,png:Buffer){
 const key=process.env.RESEND_API_KEY, from=process.env.EMAIL_FROM||"Mukuyu School Portal <no-reply@mukuyujss.lovie.me>";
 if(!key) return{sent:false,reason:"RESEND_API_KEY not configured"};
 // PNG via CID: Gmail/phones cannot open SVG attachments or data-URI SVG.
 const cid="mukuyu-holiday-greeting";
 const html=`<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto"><img alt="Holiday greeting card" width="640" style="width:100%;max-width:640px;height:auto;border-radius:16px" src="cid:${cid}"/><h1>${title}</h1><p style="white-space:pre-line;font-size:16px;line-height:1.6">${body.replace(/</g,"&lt;")}</p></div>`;
 try{const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${key}`,"Content-Type":"application/json"},
  body:JSON.stringify({from,to:[to],subject:title,text:body,html,attachments:[{filename:"mukuyu-holiday-greeting.png",content:png.toString("base64"),content_type:"image/png",content_id:cid}]})});
  return r.ok?{sent:true}:{sent:false,reason:`HTTP ${r.status}`};}catch(e){return{sent:false,reason:e instanceof Error?e.message:"failed"};}}

export async function runHolidayWishes(sql:Sql,now=new Date(),opts:{forceEmail?:boolean}={}){
 const date=nairobiDateISO(now), year=Number(date.slice(0,4));
 const settings=await loadSettings(sql);
 if(!settings.enabled) return{date,occasion:null,skipped:"disabled",portal:0,email:0,failed:0};
 const occasion=occasionOn(date,settings.custom);
 if(!occasion) return{date,occasion:null,skipped:"no occasion today",portal:0,email:0,failed:0};
 const roles=[...(settings.includeTeachers?["teacher"]:[]),...(settings.includeAdmins?["admin","super_admin"]:[]),...(settings.includeParents?["parent"]:[])];
 if(!roles.length) return{date,occasion:occasion.key,skipped:"no audiences enabled",portal:0,email:0,failed:0};
 // Parents only where account successfully created/active (users row role=parent, active).
 const users=await sql<{id:string;email:string;full_name:string;role:string}>`
  select id,email,full_name,role from users where active=true and role=any(${roles}::text[]) order by role,full_name`;
 const png=bannerPng(occasion); let portal=0,email=0,failed=0;
 for(const u of users){const g=greetingFor(occasion,u.full_name,u.role);
  if(settings.portalEnabled){
   const claim=await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel)
    values(${occasion.key},${year},${u.id},'portal') on conflict do nothing returning user_id`;
   if(claim.length){const id=`ntf_${randomBytes(9).toString("hex")}`;
    await withSyncCapture(sql,async(tx,capture)=>{
     await tx`insert into notifications(id,from_user,to_user,title,body,kind,scope_label)
      values(${id},${u.id},${u.id},${g.title},${g.body},'notification',${"Holiday wishes · "+occasion.name})`;
     const inserted=await tx<{user_id:string}>`insert into notification_recipients(notification_id,user_id) values(${id},${u.id}) on conflict do nothing returning user_id`;
     await captureRowAfterWrite(tx,capture,"notifications",[id],{actorId:u.id,origin:"web"});
     await captureRowsAfterWrite(tx,capture,"notification_recipients",inserted.map(r=>[id,r.user_id]),{actorId:u.id,origin:"web"});});
    portal++;}}
  if(settings.emailEnabled&&u.email?.includes("@")){
   const claim=opts.forceEmail
    ? await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,status)
       values(${occasion.key},${year},${u.id},'email','pending')
       on conflict(occasion_key,occasion_year,user_id,channel) do update set status='pending',detail=''
       returning user_id`
    : await sql<{user_id:string}>`insert into holiday_wish_deliveries(occasion_key,occasion_year,user_id,channel,status)
       values(${occasion.key},${year},${u.id},'email','pending') on conflict do nothing returning user_id`;
   if(claim.length){const r=await emailWish(u.email,g.title,g.body,png);
    await sql`update holiday_wish_deliveries set status=${r.sent?"sent":"failed"},detail=${r.sent?"":(r.reason??"")}
     where occasion_key=${occasion.key} and occasion_year=${year} and user_id=${u.id} and channel='email'`;
    if(r.sent)email++;else failed++;}}}
 return{date,occasion:occasion.key,recipients:users.length,portal,email,failed};}
