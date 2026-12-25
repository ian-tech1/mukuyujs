import test from "node:test";import assert from "node:assert/strict";
import{occasionOn,easterSunday,holidaySlot,todayTomorrowHoliday,upcomingOccasions,occasionsForYear,SYSTEM_SENDER_NAME,greetingFor,normalizeHolidaySettings,holidayCountdown,nextSendSlot,formatCountdown,previewHolidayGreeting,summarizeDeliveries}from"./holiday-wishes.ts";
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
 assert.equal(normalizeHolidaySettings({}).backgroundEnabled,true);});
test("today tomorrow + muslim",()=>{const tt=todayTomorrowHoliday(new Date("2026-12-25T01:00:00Z"));assert.equal(tt.today?.occasion.key,"christmas");assert.equal(tt.tomorrow?.occasion.key,"boxing-day");assert.ok(occasionsForYear(2026).some(o=>o.key==="ramadan"));assert.ok(occasionsForYear(2026).some(o=>o.key==="mawlid"));assert.ok(upcomingOccasions(new Date("2026-12-25T01:00:00Z"),10).length>=2);});

test("countdown + next send + preview + delivery log summary",()=>{
 const cd=holidayCountdown(new Date("2026-12-25T01:00:00Z")); // 04:00 Nairobi, Christmas
 assert.equal(cd.today?.occasion.key,"christmas");assert.equal(cd.send.time,"05:30");assert.equal(cd.send.slot,1);
 const cd2=holidayCountdown(new Date("2026-12-25T15:00:00Z")); // 18:00 Nairobi
 assert.equal(cd2.send.label,"Tomorrow 05:30");assert.equal(nextSendSlot(new Date("2026-12-25T03:00:00Z")).time,"17:30");
 assert.equal(formatCountdown(90061000),"1d 1h 1m");assert.match(formatCountdown(3661000),/1h 01m/);
 const pv=previewHolidayGreeting(occasionOn("2026-12-25")!,"Mary","parent");
 assert.match(pv.subject,/Merry Christmas/);assert.match(pv.body,/SYSTEM AUTOMATIC NOTIFICATIONS/);assert.match(pv.portalScope,/Holiday wishes/);
 const sum=summarizeDeliveries([{occasion_key:"christmas",occasion_year:2026,channel:"portal",status:"sent",slot:1},{occasion_key:"christmas",occasion_year:2026,channel:"email",status:"failed",slot:1},{occasion_key:"christmas",occasion_year:2026,channel:"email",status:"sent",slot:2}]);
 assert.deepEqual([sum.total,sum.portal,sum.email,sum.sent,sum.failed],[3,1,2,2,1]);});
