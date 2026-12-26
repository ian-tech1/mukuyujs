import test from "node:test";import assert from "node:assert/strict";
import{occasionOn,easterSunday,holidaySlot,dueHolidaySlots,nairobiMinutes,todayTomorrowHoliday,upcomingOccasions,occasionsForYear,SYSTEM_SENDER_NAME,greetingFor,normalizeHolidaySettings,holidayCountdown,nextSendSlot,formatCountdown,previewHolidayGreeting,summarizeDeliveries,shiftCalendarMonth,shiftCalendarYear,calendarMonthLabel,occasionsInMonth,holidayCountsByMonth,buildHolidayCalendarIcs,buildHolidayCalendarCsv,buildHolidayCalendarPrintHtml,calendarPageLayout,normalizeSendTimes,parseSendTime,termNoticesOn,holidayBannerPath,HOLIDAY_BANNER_KEYS,nairobiTimeLabel}from"./holiday-wishes.ts";
import{bannerPng}from"./holiday-banner-png.ts";
test("christmas and new year",()=>{assert.equal(occasionOn("2026-12-25")?.key,"christmas");assert.equal(occasionOn("2027-01-01")?.key,"new-year");assert.equal(occasionOn("2026-12-24")?.key,"christmas-eve");});
test("easter computus 2026",()=>{assert.deepEqual(easterSunday(2026),{month:4,day:5});assert.equal(occasionOn("2026-04-03")?.key,"good-friday");});
test("greeting/banner/settings",()=>{const o=occasionOn("2026-12-25")!;assert.match(greetingFor(o,"Mary","parent").body,/Mary/);const png=bannerPng(o);assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);assert.equal(png.readUInt32BE(16),1200);assert.equal(png.readUInt32BE(20),630);assert.ok(png.length>10000&&png.length<500000);assert.equal(normalizeHolidaySettings({custom:[{key:"x"}]}).custom.length,0);});

test("all holidays + twice daily + system sender",()=>{assert.equal(occasionOn("2026-10-10")?.key,"mazingira");assert.equal(occasionOn("2026-03-20")?.key,"eid-al-fitr");assert.equal(occasionOn("2026-05-26")?.key,"eid-al-adha");assert.equal(occasionOn("2026-05-10")?.key,"mothers-day");assert.equal(occasionOn("2026-06-21")?.key,"fathers-day");assert.equal(holidaySlot(new Date("2026-12-25T02:30:00Z")),1);assert.equal(holidaySlot(new Date("2026-12-25T14:30:00Z")),2);assert.equal(SYSTEM_SENDER_NAME,"SYSTEM AUTOMATIC NOTIFICATIONS");});
import{holidayThemeFor}from"./holiday-theme.ts";
test("automatic holiday background theme",()=>{
 assert.equal(holidayThemeFor("2026-12-25")?.key,"christmas-season");
 assert.match(holidayThemeFor("2026-12-28")!.greeting,/Merry Christmas & Happy New Year 2027/);
 assert.equal(holidayThemeFor("2027-01-01")?.key,"new-year-season");
 assert.equal(holidayThemeFor("2027-01-03"),null);
 assert.equal(holidayThemeFor("2026-12-12")?.key,"jamhuri");
 assert.equal(holidayThemeFor("2026-02-12")?.key,"valentines");
 assert.equal(holidayThemeFor("2026-07-15"),null);
 assert.equal(normalizeHolidaySettings({}).backgroundEnabled,true);
 assert.deepEqual(holidayThemeFor("2026-12-28")!.flow,["Merry Christmas","Happy New Year 2027"]);
 assert.deepEqual(holidayThemeFor("2026-12-25")!.flow,["Merry Christmas","Heri ya Krismasi"]);
 assert.ok(holidayThemeFor("2026-12-12")!.flow.join(" ").match(/Jamhuri/));});
test("today tomorrow + muslim",()=>{const tt=todayTomorrowHoliday(new Date("2026-12-25T01:00:00Z"));assert.equal(tt.today?.occasion.key,"christmas");assert.equal(tt.tomorrow?.occasion.key,"boxing-day");assert.ok(occasionsForYear(2026).some(o=>o.key==="ramadan"));assert.ok(occasionsForYear(2026).some(o=>o.key==="mawlid"));assert.ok(upcomingOccasions(new Date("2026-12-25T01:00:00Z"),10).length>=2);});

test("countdown + next send + preview + delivery log summary",()=>{
 const cd=holidayCountdown(new Date("2026-12-25T01:00:00Z")); // 04:00 Nairobi, Christmas
 assert.equal(cd.today?.occasion.key,"christmas");assert.equal(cd.send.time,"05:30");assert.equal(cd.send.slot,1);
 const cd2=holidayCountdown(new Date("2026-12-25T15:00:00Z")); // 18:00 Nairobi
 assert.equal(cd2.send.label,"Tomorrow 05:30 EAT");assert.equal(nextSendSlot(new Date("2026-12-25T03:00:00Z")).time,"17:30");
 assert.equal(formatCountdown(90061000),"1d 1h 1m");assert.match(formatCountdown(3661000),/1h 01m/);
 const pv=previewHolidayGreeting(occasionOn("2026-12-25")!,"Mary","parent");
 assert.match(pv.subject,/Merry Christmas/);assert.match(pv.body,/SYSTEM AUTOMATIC NOTIFICATIONS/);assert.match(pv.portalScope,/Holiday wishes/);
 const sum=summarizeDeliveries([{occasion_key:"christmas",occasion_year:2026,channel:"portal",status:"sent",slot:1},{occasion_key:"christmas",occasion_year:2026,channel:"email",status:"failed",slot:1},{occasion_key:"christmas",occasion_year:2026,channel:"email",status:"sent",slot:2}]);
 assert.deepEqual([sum.total,sum.portal,sum.email,sum.sent,sum.failed],[3,1,2,2,1]);});

test("greeting/preview use set school name and email domain footer",()=>{
 const o=occasionOn("2026-12-25")!;
 const g=greetingFor(o,"Ian","super_admin","MUKUYU JUNIOR SECONDARY SCHOOL","Hard Work Pays");
 assert.match(g.body,/With warm wishes from MUKUYU JUNIOR SECONDARY SCHOOL\. Hard Work Pays\./);
 const pv=previewHolidayGreeting(o,"Ian","super_admin","MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.equal(pv.school,"MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.ok(pv.body.endsWith("https://mukuyujs.schoolportal.eu.cc"));
 const ny=greetingFor(occasionOn("2027-01-01")!,"Ian","super_admin","MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.doesNotMatch(ny.body,/Mukuyu Junior School family/);});

test("calendar month/year shifting + downloads",()=>{
 assert.equal(shiftCalendarMonth("2026-12",1),"2027-01");
 assert.equal(shiftCalendarMonth("2027-01",-1),"2026-12");
 assert.equal(shiftCalendarMonth("2026-03",12),"2027-03");
 assert.equal(shiftCalendarYear("2026-12",1),"2027-12");
 assert.equal(shiftCalendarYear("2026-12",-2),"2024-12");
 assert.equal(calendarMonthLabel("2027-03"),"March 2027");
 assert.deepEqual(occasionsInMonth(2026,12).map(x=>x.occasion.key),["jamhuri","christmas-eve","christmas","boxing-day","new-years-eve"]);
 const counts=holidayCountsByMonth(2026);assert.equal(counts.length,12);assert.equal(counts[11],5);assert.ok(counts.reduce((a,b)=>a+b,0)>=20);
 const ics=buildHolidayCalendarIcs(2027,"MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.match(ics,/BEGIN:VCALENDAR/);assert.match(ics,/X-WR-CALNAME:MUKUYU JUNIOR SECONDARY SCHOOL Holidays 2027/);
 assert.match(ics,/DTSTART;VALUE=DATE:20271225/);assert.match(ics,/SUMMARY:🎄 Christmas Day — MUKUYU JUNIOR SECONDARY SCHOOL/);
 assert.match(ics,/UID:christmas-2027@mukuyujs\.schoolportal\.eu\.cc/);assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
 const csv=buildHolidayCalendarCsv(2027,"MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.match(csv,/"2027-12-25","Saturday","🎄 Christmas Day"/);assert.match(csv,/mukuyujs\.schoolportal\.eu\.cc/);
 const html=buildHolidayCalendarPrintHtml(2027,"MUKUYU JUNIOR SECONDARY SCHOOL","Hard Work Pays");
 assert.match(html,/MUKUYU JUNIOR SECONDARY SCHOOL/);assert.match(html,/December 2027/);assert.match(html,/Christmas Day/);
 assert.match(html,/https:\/\/mukuyujs\.schoolportal\.eu\.cc/);
 assert.equal(csv.trim().split("\r\n").length,366);assert.match(csv,/"2027-01-02","Saturday","",""/);
 assert.match(html,/<td[^>]*>31</);assert.match(html,/<th>Su<\/th>/);
 assert.deepEqual(calendarPageLayout(4),{monthsPerPage:4,columns:2,rows:2,pages:3,orientation:"landscape"});
 assert.deepEqual(calendarPageLayout(2),{monthsPerPage:2,columns:1,rows:2,pages:6,orientation:"portrait"});
 assert.equal((html.match(/class="page"/g)??[]).length,3);
 const html2=buildHolidayCalendarPrintHtml(2027,"MUKUYU JUNIOR SECONDARY SCHOOL","Hard Work Pays",[],2);
 assert.equal((html2.match(/class="page"/g)??[]).length,6);assert.match(html2,/Term 1 \(junior\) opens/);});

test("due slots catch-up (Boxing Day 2026-12-26 regression)",()=>{
 // Nairobi = UTC+3. 06:20 EAT Boxing Day: slot 1 due (missed 05:30 cron caught up).
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T03:20:00Z")),[1]);
 assert.equal(nairobiMinutes(new Date("2026-12-26T03:20:00Z")),380);
 // Before 05:30 EAT nothing due; cron early window (Hobby within-hour) from 05:00.
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T02:10:00Z")),[]); // 05:10 EAT
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T02:10:00Z"),{earlyWindow:true}),[1]);
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T01:59:00Z"),{earlyWindow:true}),[]); // 04:59 EAT
 // Evening run catches up BOTH slots; dedupe prevents resending slot 1.
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-25T15:02:00Z")),[1,2]); // 18:02 EAT Christmas
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T14:10:00Z")),[1]); // 17:10 EAT, slot 2 not yet
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T14:10:00Z"),{earlyWindow:true}),[1,2]);
});

test("super-admin send times (East African Time) + automatic preview data",()=>{
 assert.deepEqual(normalizeSendTimes({slot1:"6:00",slot2:"18:45"}),{slot1:"06:00",slot2:"18:45"});
 assert.deepEqual(normalizeSendTimes({slot1:"18:00",slot2:"06:00"}),{slot1:"05:30",slot2:"17:30"}); // reversed -> defaults
 assert.deepEqual(normalizeSendTimes({slot1:"25:00",slot2:"17:30"}),{slot1:"05:30",slot2:"17:30"});
 assert.deepEqual(normalizeHolidaySettings({sendTimes:{slot1:"07:15",slot2:"19:00"}}).sendTimes,{slot1:"07:15",slot2:"19:00"});
 assert.equal(normalizeHolidaySettings({}).termDateNotices,true);
 // Custom times drive due slots: 06:20 EAT is before a 07:15 first send.
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T03:20:00Z"),{times:{slot1:"07:15",slot2:"19:00"}}),[]);
 assert.deepEqual(dueHolidaySlots(new Date("2026-12-26T16:05:00Z"),{times:{slot1:"07:15",slot2:"19:00"}}),[1,2]); // 19:05 EAT catch-up
 assert.equal(nextSendSlot(new Date("2026-12-26T03:20:00Z"),{slot1:"07:15",slot2:"19:00"}).label,"Today 07:15 EAT");
 assert.equal(holidayCountdown(new Date("2026-12-26T03:20:00Z"),[],{slot1:"07:15",slot2:"19:00"}).send.time,"07:15");
 assert.match(nairobiTimeLabel(new Date("2026-12-26T03:48:00Z")),/06:48 EAT/);
 const pv=previewHolidayGreeting(occasionOn("2026-12-26")!,"Ian","super_admin",undefined,undefined,{slot1:"07:15",slot2:"19:00"});
 assert.equal(pv.bannerPath,"/holiday-banners/boxing-day.jpg");assert.match(pv.sendTimesLabel,/07:15 & 19:00 EAT/);});
test("every occasion has an approved-format photo banner; custom uses generic",()=>{
 for(const o of occasionsForYear(2026))assert.ok((HOLIDAY_BANNER_KEYS as readonly string[]).includes(o.key),o.key);
 assert.equal(holidayBannerPath("new-year"),"/holiday-banners/new-year.jpg");
 assert.equal(holidayBannerPath("my-custom-day"),"/holiday-banners/generic.jpg");});
test("term dates: one notice per opening/closing, junior+senior merged",()=>{
 const open=termNoticesOn("2027-01-04","MUKUYU JUNIOR SECONDARY SCHOOL"); // junior+senior Term 1 opens same day
 assert.equal(open.length,1);assert.equal(open[0].key,"term-t1-opens-2027-01-04");
 assert.match(open[0].title,/Term 1 opens today/);assert.match(open[0].body,/junior/i);assert.match(open[0].body,/senior/i);
 assert.equal(termNoticesOn("2027-04-09").length,1); // junior Term 1 closes
 assert.equal(termNoticesOn("2027-04-02").length,1); // senior Term 1 closes (different date, its own one)
 assert.deepEqual(termNoticesOn("2026-12-26"),[]); // Boxing Day: no term notice
 assert.deepEqual(termNoticesOn("2027-02-19"),[]); // half-term start is not a term opening/closing email
});
