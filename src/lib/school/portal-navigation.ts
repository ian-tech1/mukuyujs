export function shouldNavigateFromPortalNavEvent(eventType: string): boolean {
  return eventType === "click";
}

export const PORTAL_MAIN_TAB_VIEWS = new Set([
  "home", "learners", "marks", "timetable", "services", "parent-feedback",
  "analysis", "reports", "marklists", "students-progress", "staff", "mail",
  "notifications", "newsletters", "settings", "results", "textbooks", "documents",
]);

export function shouldShowPortalTabOpeningBackground(options: {
  view: string;
  currentView: string;
  enabled: boolean;
  settingsLoaded: boolean;
  reducedMotion: boolean;
}) {
  return options.settingsLoaded && options.enabled && !options.reducedMotion
    && options.view !== options.currentView && PORTAL_MAIN_TAB_VIEWS.has(options.view);
}
