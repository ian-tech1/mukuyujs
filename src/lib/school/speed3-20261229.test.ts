import test from "node:test"; import assert from "node:assert/strict"; import {readFileSync} from "node:fs";
import {trimKeepAlive,isEditableView} from "./keep-alive.ts";
const portal=readFileSync(new URL("../../routes/portal.tsx",import.meta.url),"utf8");
const settings=readFileSync(new URL("../../components/school/settings-view.tsx",import.meta.url),"utf8");
const draft=readFileSync(new URL("./draft.ts",import.meta.url),"utf8");
test("hard cap: touring many dirty views never exceeds 4 mounted",()=>{
  let views:string[]=[]; const dirty=new Set<string>();
  for(const v of ["home","learners","marks","analysis","settings","staff","reports","timetable","services","mail"]){dirty.add(v);views=trimKeepAlive(views,v,dirty,4,2);assert.ok(views.length<=4,v);}
  assert.ok(views.includes("mail"));
});
test("search-only views do not pin",()=>{assert.equal(isEditableView("analysis"),false);assert.equal(isEditableView("marks"),true);assert.equal(isEditableView("settings"),true);assert.match(portal,/if \(!isEditableView\(name\)\) return/);});
test("stable gate identity so memo tabs skip re-render",()=>{assert.match(portal,/gateRef\.current\.ws !== ws/);assert.doesNotMatch(portal,/const gate = \{ ws, refresh/);});
test("draft protection marks/settings, no passwords stored",()=>{
  assert.match(portal,/scheduleDraftCapture/);assert.match(portal,/restoreDraft\(el, uid/);assert.match(portal,/captureDraft\(viewContainersRef/);
  assert.match(draft,/t !== "password"/);assert.match(draft,/sessionStorage/);assert.match(draft,/800/);
});
test("settings mount closer, mounted sections content-visibility, open default",()=>{
  assert.match(settings,/rootMargin: "300px 0px"/);assert.match(settings,/contentVisibility: "auto", containIntrinsicSize: "auto 500px"/);assert.match(settings,/open=\{open\}/);
});
test("prefetch trimmed, splash untouched",()=>{
  assert.match(portal,/\["marks","learners","analysis"\]\.forEach/);
  assert.doesNotMatch(portal,/visibleViews\(ws\.me, ws\.roleAccess\)\.map\(\(item, i\) => window\.setTimeout\(\(\) => prefetchView/);
});
