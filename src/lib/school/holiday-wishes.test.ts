import test from "node:test";import assert from "node:assert/strict";
import{occasionOn,easterSunday,greetingFor,bannerSvg,normalizeHolidaySettings}from"./holiday-wishes.ts";
test("christmas and new year",()=>{assert.equal(occasionOn("2026-12-25")?.key,"christmas");assert.equal(occasionOn("2027-01-01")?.key,"new-year");assert.equal(occasionOn("2026-12-24"),null);});
test("easter computus 2026",()=>{assert.deepEqual(easterSunday(2026),{month:4,day:5});assert.equal(occasionOn("2026-04-03")?.key,"good-friday");});
test("greeting/banner/settings",()=>{const o=occasionOn("2026-12-25")!;assert.match(greetingFor(o,"Mary","parent").body,/Mary/);assert.match(bannerSvg(o),/Merry Christmas/);assert.equal(normalizeHolidaySettings({custom:[{key:"x"}]}).custom.length,0);});
