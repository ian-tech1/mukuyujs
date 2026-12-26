import test from "node:test";
import assert from "node:assert/strict";
import { holidayThemeFor } from "./holiday-theme.ts";

// Ian 2026-12-26: background must match the related holiday — Boxing Day
// shows HAPPY BOXING DAY (large horizontal rows flowing downwards), not the
// surrounding Christmas season.
test("exact holiday wins over season", () => {
  const boxing = holidayThemeFor("2026-12-26")!;
  assert.equal(boxing.key, "boxing-day");
  assert.equal(boxing.emoji, "🎁");
  assert.equal(boxing.motif, "gifts");
  assert.deepEqual(boxing.flow, ["Happy Boxing Day", "Boxing Day"]);
  assert.match(boxing.greeting, /Happy Boxing Day/);

  assert.equal(holidayThemeFor("2026-12-24")?.key, "christmas-eve");
  assert.equal(holidayThemeFor("2026-12-25")?.key, "christmas-season");
  assert.deepEqual(holidayThemeFor("2026-12-25")!.flow, ["Merry Christmas", "Heri ya Krismasi"]);
  assert.equal(holidayThemeFor("2026-12-20")?.key, "christmas-season");
  assert.match(holidayThemeFor("2026-12-28")!.greeting, /Merry Christmas & Happy New Year 2027/);
  assert.deepEqual(holidayThemeFor("2026-12-28")!.flow, ["Merry Christmas", "Happy New Year 2027"]);
  assert.equal(holidayThemeFor("2026-12-31")?.key, "new-years-eve");
  assert.equal(holidayThemeFor("2027-01-01")?.key, "new-year-season");
  assert.deepEqual(holidayThemeFor("2027-01-01")!.flow, ["Happy New Year 2027", "Hard Work Pays"]);
  assert.equal(holidayThemeFor("2027-01-02")?.key, "new-year-season");
  assert.equal(holidayThemeFor("2027-01-03"), null);
});

test("motif and colours match each holiday", () => {
  assert.equal(holidayThemeFor("2026-12-12")?.motif, "flag"); // Jamhuri
  assert.equal(holidayThemeFor("2026-06-01")?.motif, "flag"); // Madaraka
  assert.equal(holidayThemeFor("2026-02-14")?.motif, "hearts"); // Valentine's
  assert.equal(holidayThemeFor("2026-05-10")?.motif, "flowers"); // Mother's Day
  assert.equal(holidayThemeFor("2026-10-05")?.motif, "book"); // Teachers' Day
  assert.equal(holidayThemeFor("2026-10-10")?.motif, "leaves"); // Mazingira
  assert.equal(holidayThemeFor("2026-03-20")?.motif, "crescent"); // Eid al-Fitr
  assert.ok(holidayThemeFor("2026-12-12")!.flow.join(" ").match(/Jamhuri/));
  assert.equal(holidayThemeFor("2026-07-15"), null);
});
