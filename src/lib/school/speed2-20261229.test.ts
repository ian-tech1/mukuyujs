import test from "node:test"; import assert from "node:assert/strict"; import {readFileSync} from "node:fs";
const dock=readFileSync(new URL("../../components/school/music-dock.tsx",import.meta.url),"utf8");
const portal=readFileSync(new URL("../../routes/portal.tsx",import.meta.url),"utf8");
const hol=readFileSync(new URL("../../components/school/holiday-background.tsx",import.meta.url),"utf8");
test("music iframe deferred until dock opened",()=>{assert.match(dock,/dockOpened/);assert.match(dock,/\{dockOpened \? <div className=\{dockMinimized/);});
test("dashboard lazy+memo, splash untouched",()=>{assert.match(portal,/const DashboardView = lazy/);assert.match(portal,/MemoDashboardView/);assert.doesNotMatch(portal,/markTabContentReady/);});
test("holiday pauses on touchmove scroll",()=>{assert.match(hol,/touchmove/);assert.match(hol,/holiday-bg-paused/);});
import {trimKeepAlive} from "./keep-alive.ts";
test("dirty views pinned, oldest clean evicted, cap4 clean",()=>{
 assert.deepEqual(trimKeepAlive(["a","b","c","d"],"e",new Set()),["b","c","d","e"]);
 assert.deepEqual(trimKeepAlive(["a","b","c","d"],"e",new Set(["a"])),["a","c","d","e"]); // hard total cap 4
 assert.deepEqual(trimKeepAlive(["a","b","c","d","e"],"f",new Set(["a","c"])),["a","c","e","f"]); // pinned bounded, total capped
 assert.deepEqual(trimKeepAlive(["a","b","c","d","e"],"f",new Set(["a"])),["a","d","e","f"]);
});
test("portal wires dirty detection per view container",()=>{
 assert.match(portal,/trimKeepAlive\(prev, item, dirtyViewsRef\.current, 4, 2\)/);
 assert.equal((portal.match(/onInputCapture/g)||[]).length,19);
 assert.equal((portal.match(/onChangeCapture/g)||[]).length,19);
});
