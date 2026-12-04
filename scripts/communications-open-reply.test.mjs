import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const apiSource = await readFile(join(here, "..", "src", "lib", "school", "api.ts"), "utf8");
const viewSource = await readFile(join(here, "..", "src", "components", "school", "communications-view.tsx"), "utf8");
const readBlock = apiSource.slice(apiSource.indexOf("export const markPortalCommunicationsRead"), apiSource.indexOf("export const replyToCommunication"));
const replyBlock = apiSource.slice(apiSource.indexOf("export const replyToCommunication"), apiSource.indexOf("export const listCommunicationReceipts"));

test("opening the notification inbox marks only this recipient's visible notifications read", () => {
  assert.match(viewSource, /kind === "notification" \? nextMessages\.filter\(\(message\) => !message\.readAt\)/);
  assert.match(viewSource, /markPortalCommunicationsRead\(\{ data: \{ ids: unreadIds \} \}\)/);
  assert.match(readBlock, /nr\.user_id = \$\{me\.id\}/);
  assert.match(readBlock, /nr\.notification_id = any\(\$\{ids\}::text\[\]\)/);
  assert.match(readBlock, /n\.kind <> 'newsletter'/);
});

test("notification replies require participation and can be delivered in the portal with an optional email copy", () => {
  assert.match(replyBlock, /notification_recipients/);
  assert.match(replyBlock, /You cannot reply to a notification that was not sent to your account/);
  assert.match(replyBlock, /That person did not receive this notification/);
  assert.match(replyBlock, /saveCommunication\(sql, me, recipients/);
  assert.match(replyBlock, /optionallyEmailCommunication\(sql, recipients, title, body, Boolean\(data\.alsoEmail\)\)/);
  assert.match(viewSource, /Reply in portal/);
  assert.match(viewSource, /Reply by email/);
});
