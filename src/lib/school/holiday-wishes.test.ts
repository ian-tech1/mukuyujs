import test from "node:test";import assert from "node:assert/strict";
import{occasionOn,easterSunday,holidaySlot,SYSTEM_SENDER_NAME,greetingFor,normalizeHolidaySettings}from"./holiday-wishes.ts";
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
