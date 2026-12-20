import assert from "node:assert/strict";
import test from "node:test";
import { PORTAL_MAIN_TAB_VIEWS, shouldNavigateFromPortalNavEvent, shouldShowPortalTabOpeningBackground } from "./portal-navigation.ts";

test("portal navigation waits for the completed click event", () => {
  assert.equal(shouldNavigateFromPortalNavEvent("pointerdown"), false);
  assert.equal(shouldNavigateFromPortalNavEvent("pointerup"), false);
  assert.equal(shouldNavigateFromPortalNavEvent("click"), true);
});

test("all current main tabs are eligible for opening backgrounds when enabled", () => {
  const views = ["home", "learners", "marks", "timetable", "services", "parent-feedback", "analysis", "reports", "marklists", "students-progress", "staff", "mail", "notifications", "newsletters", "settings", "results", "textbooks", "documents"];
  for (const view of views) {
    assert.equal(PORTAL_MAIN_TAB_VIEWS.has(view), true, `${view} should be covered`);
    const currentView = view === "home" ? "learners" : "home";
    assert.equal(shouldShowPortalTabOpeningBackground({ view, currentView, enabled: true, settingsLoaded: true, reducedMotion: false }), true);
  }
});

test("tab opening background respects saved settings and reduced-motion preference", () => {
  const base = { view: "reports", currentView: "home", enabled: true, settingsLoaded: true, reducedMotion: false };
  assert.equal(shouldShowPortalTabOpeningBackground({ ...base, settingsLoaded: false }), false);
  assert.equal(shouldShowPortalTabOpeningBackground({ ...base, enabled: false }), false);
  assert.equal(shouldShowPortalTabOpeningBackground({ ...base, reducedMotion: true }), false);
  assert.equal(shouldShowPortalTabOpeningBackground({ ...base, currentView: "reports" }), false);
});
