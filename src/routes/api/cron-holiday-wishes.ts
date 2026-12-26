import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { runHolidayWishes } from "@/lib/school/holiday-wishes-server";
export const Route=createFileRoute("/api/cron-holiday-wishes")({server:{handlers:{GET:async({request})=>{
 const secret=process.env.CRON_SECRET;
 if(!secret) return Response.json({error:"CRON_SECRET is not configured."},{status:503});
 if(request.headers.get("authorization")!==`Bearer ${secret}`) return Response.json({error:"Unauthorized"},{status:401});
 return Response.json({ok:true,...await runHolidayWishes(await getSql(),new Date(),{source:"cron"})});}}}});
