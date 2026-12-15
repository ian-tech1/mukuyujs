import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_REPORT_BACKUP_DOMAIN, DEFAULT_REPORT_PRIMARY_DOMAIN, normalizeReportDomain, reportLink, reportLinks, reportLinksEmailText, selectReportCardLinks } from "./report-link.ts";

test("report links use the portal root, not a configured subpath or stale query", () => {
  const link = reportLink("https://school.example.test/portal?view=reports#old", "ab12cd34");
  const url = new URL(link);
  assert.equal(url.origin, "https://school.example.test");
  assert.equal(url.pathname, "/");
  assert.equal(url.searchParams.get("c"), "ab12cd34");
  assert.equal(url.searchParams.has("view"), false);
});

test("live report links prefer the reachable app origin over a stale configured host", () => {
  const url = new URL(reportLink("https://old-school.example.test", "ab12cd34", "https://mukuyujs.vercel.app"));
  assert.equal(url.origin, "https://mukuyujs.vercel.app");
  assert.equal(url.pathname, "/");
  assert.equal(url.searchParams.get("c"), "ab12cd34");
});

test("report codes are URL-encoded and the current origin is used when no base is configured", () => {
  const url = new URL(reportLink("", "code with spaces", "https://school.example.test/app"));
  assert.equal(url.origin, "https://school.example.test");
  assert.equal(url.searchParams.get("c"), "code with spaces");
});

test("primary and backup report domains both generate learner-specific links", () => {
  const links = reportLinks("https://primary.example.test/path", "https://backup.example.test/", "learner-4");
  assert.equal(links.length, 2);
  assert.equal(new URL(links[0]).origin, "https://primary.example.test");
  assert.equal(new URL(links[1]).origin, "https://backup.example.test");
  assert.equal(new URL(links[0]).searchParams.get("c"), "learner-4");
  assert.equal(normalizeReportDomain("javascript:alert(1)", DEFAULT_REPORT_PRIMARY_DOMAIN), DEFAULT_REPORT_PRIMARY_DOMAIN);
});

test("report-card link visibility is independently selectable without changing URL priority", () => {
  const links = reportLinks("https://primary.example.test", "https://backup.example.test", "learner-4");
  assert.deepEqual(selectReportCardLinks(links, true, true), links);
  assert.deepEqual(selectReportCardLinks(links, true, false), [links[0]]);
  assert.deepEqual(selectReportCardLinks(links, false, true), [links[1]]);
  assert.deepEqual(selectReportCardLinks(links, false, false), []);
});

test("email text shows the preferred report URL without a Primary label and identifies the backup", () => {
  const body = reportLinksEmailText(DEFAULT_REPORT_PRIMARY_DOMAIN, DEFAULT_REPORT_BACKUP_DOMAIN, "ee-123", "Ada report");
  assert.match(body, /^Ada report: https:\/\/mukuyujs\.schoolportal\.eu\.cc\/\?c=ee-123$/m);
  assert.doesNotMatch(body, /Ada report \(primary\)/i);
  assert.match(body, /Ada report \(backup\): https:\/\/mukuyujs\.vercel\.app\/\?c=ee-123/);
});
