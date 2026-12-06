import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const workerSource = readFileSync(new URL("../../public/service-worker.js", import.meta.url), "utf8");

type RequestLike = { url: string; method: string; mode: string; destination: string };
type OfflinePolicy = {
  shouldCacheStaticAsset(request: RequestLike): boolean;
  shouldUseOfflineFallback(request: RequestLike): boolean;
  responseMayBeCached(response: { ok: boolean; type: string; headers: { get(name: string): string | null } }): boolean;
};

function loadPolicy() {
  const self: {
    location: { origin: string };
    addEventListener: () => void;
    __mukuyuOfflineWorkerPolicy?: OfflinePolicy;
  } = {
    location: { origin: "https://mukuyujs.vercel.app" },
    addEventListener() { /* Register handlers without running a browser worker. */ },
  };
  runInNewContext(workerSource, { self, URL });
  assert.ok(self.__mukuyuOfflineWorkerPolicy);
  return self.__mukuyuOfflineWorkerPolicy;
}

test("static cache policy allows only same-origin versioned assets on GET", () => {
  const policy = loadPolicy();
  const request = (url: string, patch: Record<string, unknown> = {}) => ({
    url,
    method: "GET",
    mode: "no-cors",
    destination: "script",
    ...patch,
  });

  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/assets/portal-a1b2.js")), true);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/assets/styles-a1b2.css", { destination: "style" })), true);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/icons/mukuyu-app-192.png", { destination: "image" })), true);
  assert.equal(policy.shouldCacheStaticAsset(request("https://cdn.example.com/assets/app.js")), false);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/assets/app.js?user=one")), false);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/assets/app.js", { method: "POST" })), false);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/assets/app.js", { mode: "navigate" })), false);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/nature-scenes/forest.mp4", { destination: "video" })), false);
});

test("API, authentication, portal data, and navigation HTML are never cached as static assets", () => {
  const policy = loadPolicy();
  const request = (url: string, mode = "no-cors", destination = "script") => ({ url, method: "GET", mode, destination });

  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/api/offline-sync")), false);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/auth/session")), false);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/portal")), false);
  assert.equal(policy.shouldCacheStaticAsset(request("https://mukuyujs.vercel.app/portal", "navigate", "document")), false);
  assert.equal(policy.shouldUseOfflineFallback(request("https://mukuyujs.vercel.app/portal", "navigate", "document")), true);
  assert.equal(policy.shouldUseOfflineFallback(request("https://mukuyujs.vercel.app/api/offline-sync", "navigate", "document")), false);
  assert.equal(policy.shouldUseOfflineFallback(request("https://other.example.com/portal", "navigate", "document")), false);
  assert.equal(policy.shouldUseOfflineFallback({ ...request("https://mukuyujs.vercel.app/portal", "navigate", "document"), method: "POST" }), false);
});

test("responses marked private or no-store are not eligible for static caching", () => {
  const policy = loadPolicy();
  const response = (cacheControl: string) => ({
    ok: true,
    type: "basic",
    headers: { get: (name: string) => name === "cache-control" ? cacheControl : null },
  });
  assert.equal(policy.responseMayBeCached(response("public, max-age=31536000, immutable")), true);
  assert.equal(policy.responseMayBeCached(response("private, max-age=60")), false);
  assert.equal(policy.responseMayBeCached(response("no-store")), false);
  assert.equal(policy.responseMayBeCached({ ...response("public"), ok: false }), false);
});
