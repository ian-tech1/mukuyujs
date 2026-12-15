import assert from "node:assert/strict";
import test from "node:test";
import { reportProfileForDownload } from "./report-card-download.ts";

test("report-card download profiles omit online-only requirements and greetings", () => {
  const onlineProfile = {
    name: "Mukuyu Junior School",
    requirements: "Calculator and geometry set",
    greeting: "JS Teachers wish you a Merry Christmas and a Happy New Year!",
  };
  const downloadProfile = reportProfileForDownload(onlineProfile);

  assert.equal(onlineProfile.requirements, "Calculator and geometry set");
  assert.equal(onlineProfile.greeting, "JS Teachers wish you a Merry Christmas and a Happy New Year!");
  assert.equal(downloadProfile.requirements, "");
  assert.equal(downloadProfile.greeting, "");
  assert.equal(downloadProfile.name, onlineProfile.name);
  assert.notEqual(downloadProfile, onlineProfile);
});
