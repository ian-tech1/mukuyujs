import test from "node:test";import assert from "node:assert/strict";
import{termYear,termYearsAvailable,termPeriodsForYear,termEventsOn,termEventsInMonth,termStatusOn,normalizeTermDateOverrides,reportTermDates}from"./term-dates.ts";
import{buildHolidayCalendarCsv,buildHolidayCalendarIcs,buildHolidayCalendarPrintHtml}from"./holiday-wishes.ts";

test("2027 junior vs senior term dates (MoE circular 19 Oct 2026)",()=>{
 assert.deepEqual(termYearsAvailable(),[2026,2027]);
 const junior=termPeriodsForYear(2027,"junior"),senior=termPeriodsForYear(2027,"senior");
 const find=(ps:typeof junior,k:string)=>ps.find(p=>p.key===k)!;
 assert.deepEqual([find(junior,"t1").start,find(junior,"t1").end,find(junior,"t1").duration],["2027-01-04","2027-04-09","14 weeks"]);
 assert.deepEqual([find(senior,"t1").start,find(senior,"t1").end,find(senior,"t1").duration],["2027-01-04","2027-04-02","13 weeks"]);
 assert.deepEqual([find(junior,"t2").start,find(junior,"t2").end],["2027-05-03","2027-07-30"]);
 assert.deepEqual([find(senior,"t3").start,find(senior,"t3").end],["2027-08-30","2027-11-05"]);
 assert.deepEqual([find(junior,"t1-half").start,find(junior,"t1-half").end],["2027-02-19","2027-02-28"]);
 assert.deepEqual([find(junior,"t2-half").start,find(junior,"t2-half").end],["2027-06-09","2027-06-20"]);
 assert.deepEqual([find(junior,"assessments").start,find(junior,"assessments").end],["2027-11-01","2027-11-05"]);
 assert.deepEqual([find(senior,"kcse").start,find(senior,"kcse").end],["2027-11-08","2027-11-26"]);
 assert.match(termYear(2027)!.source,/MOE\.HQS\/3\/13\/3\/ VOL III/);
 assert.equal(termYear(2028),null);assert.deepEqual(termPeriodsForYear(2028),[]);});

test("term events + status",()=>{
 assert.ok(termEventsOn("2027-01-04").some(e=>/Term 1 \(junior\) opens/.test(e.label)));
 assert.ok(termEventsOn("2027-04-02").some(e=>/Term 1 \(senior\) closes/.test(e.label)));
 assert.ok(termEventsOn("2027-04-09").some(e=>/Term 1 \(junior\) closes/.test(e.label)));
 assert.ok(termEventsInMonth(2027,11).some(e=>/KCSE/.test(e.label)));
 assert.equal(termStatusOn("2027-02-22","junior").current?.key,"t1-half"); // half-term beats term
 assert.equal(termStatusOn("2027-03-15","senior").current?.key,"t1");
 assert.equal(termStatusOn("2026-12-25","junior").current?.key,"december-holiday");
 assert.equal(termStatusOn("2026-12-25","junior").next?.start,"2027-01-04");});

test("calendar downloads include term dates",()=>{
 const ics=buildHolidayCalendarIcs(2027,"MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.match(ics,/Term 1 \(junior\) opens/);assert.match(ics,/DTSTART;VALUE=DATE:20270104/);
 assert.match(ics,/KCSE 2027 examinations \(senior\) starts/);
 const csv=buildHolidayCalendarCsv(2027,"MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.match(csv,/"2027-01-04"[^]*Term 1 \(junior\) opens/);
 assert.match(csv,/"2027-04-09"[^]*Term 1 \(junior\) closes/);
 const html=buildHolidayCalendarPrintHtml(2027,"MUKUYU JUNIOR SECONDARY SCHOOL");
 assert.match(html,/Kenya school term dates 2027/);assert.match(html,/Pre-primary, primary &amp; junior school/);
 assert.match(html,/Senior &amp; secondary school/);assert.match(html,/MOE\.HQS/);
 assert.doesNotMatch(buildHolidayCalendarPrintHtml(2028),/Kenya school term dates/);});

test("super-admin edited term dates override built-in + add new year",()=>{
 const overrides=normalizeTermDateOverrides([
  {year:2027,source:"Edited",periods:[{key:"t1",label:"Term 1",level:"junior",kind:"term",start:"2027-01-05",end:"2027-04-10",duration:"",emoji:"🏫"},{key:"t2",label:"Term 2",level:"junior",kind:"term",start:"2027-05-04",end:"2027-07-30",duration:"",emoji:"🏫"}]},
  {year:2028,source:"Edited",periods:[{key:"t1",label:"Term 1",level:"junior",kind:"term",start:"2028-01-10",end:"2028-04-07",duration:"",emoji:"🏫"}]},
  {year:2029,periods:[{key:"bad",label:"Bad",level:"junior",kind:"term",start:"2029-05-01",end:"2029-04-01"}]},
 ]);
 assert.deepEqual(termYearsAvailable(overrides),[2026,2027,2028]);
 assert.equal(termPeriodsForYear(2027,"junior",overrides)[0].start,"2027-01-05");
 assert.ok(termEventsOn("2028-01-10",overrides).some(e=>/Term 1 \(junior\) opens/.test(e.label)));
 assert.match(buildHolidayCalendarCsv(2028,"SCHOOL",[],overrides),/2028-01-10/);
});
test("report auto closing/opening from term dates",()=>{
 assert.deepEqual(reportTermDates(2026,3,"junior"),{closingISO:"2026-10-23",openingISO:"2027-01-04",closingDate:"23/10/2026",openingDate:"4/1/2027"});
 assert.equal(reportTermDates(2027,1,"junior").closingDate,"9/4/2027");
 assert.equal(reportTermDates(2027,1,"junior").openingDate,"3/5/2027");
 assert.equal(reportTermDates(2028,1).closingDate,"");
});
