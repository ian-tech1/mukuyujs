import assert from "node:assert/strict";
import test from "node:test";
import { reportProfileForDownload } from "./report-card-download.ts";

test("report-card download profiles omit requirements while the online profile remains unchanged", () => {
  const onlineProfile = { name: "Mukuyu Junior School", requirements: "Calculator and geometry set" };
  const downloadProfile = reportProfileForDownload(onlineProfile);

  assert.equal(onlineProfile.requirements, "Calculator and geometry set");
  assert.equal(downloadProfile.requirements, "");
  assert.equal(downloadProfile.name, onlineProfile.name);
  assert.notEqual(downloadProfile, onlineProfile);
});
