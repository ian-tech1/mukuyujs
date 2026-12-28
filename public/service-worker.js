const CACHE_PREFIX = "mukuyu-static-shell-";
const CACHE_NAME = `${CACHE_PREFIX}v18-settings-default-open-20261228`;
const OFFLINE_URL = "/offline.html";
const MAX_STATIC_ASSETS = 80;
const STATIC_ASSET_PATH = /^\/assets\/[A-Za-z0-9._-]+\.(?:m?js|css|woff2?|ttf|otf)$/i;
const ICON_PATH = /^\/icons\/[A-Za-z0-9._-]+\.(?:svg|png|jpe?g|webp|avif)$/i;
const API_PATH = /^\/(?:api|auth|_server)(?:\/|$)/i;

function sameOriginPath(request) {
  if (!request || typeof request.url !== "string") return null;
  try {
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return null;
    return url;
  } catch {
    return null;
  }
}

function shouldCacheStaticAsset(request) {
  if (!request || request.method !== "GET" || request.mode === "navigate") return false;
  if (!["script", "style", "font", "image"].includes(request.destination)) return false;
  const url = sameOriginPath(request);
  if (!url || url.search || API_PATH.test(url.pathname)) return false;
  return STATIC_ASSET_PATH.test(url.pathname)
    || ICON_PATH.test(url.pathname)
    || ["/favicon.svg", "/logo.png", "/__grok/school-app-icon.png"].includes(url.pathname);
}

function shouldUseOfflineFallback(request) {
  if (!request || request.method !== "GET" || request.mode !== "navigate") return false;
  const url = sameOriginPath(request);
  return Boolean(url && !API_PATH.test(url.pathname));
}

function responseMayBeCached(response) {
  if (!response || !response.ok || response.type !== "basic") return false;
  const policy = (response.headers && response.headers.get("cache-control")) || "";
  return !/\b(?:private|no-store|no-cache)\b/i.test(policy);
}

async function trimStaticCache(cache) {
  const keys = await cache.keys();
  const assets = keys.filter((request) => {
    try { return new URL(request.url).pathname !== OFFLINE_URL; }
    catch { return true; }
  });
  const excess = assets.length - MAX_STATIC_ASSETS;
  if (excess > 0) await Promise.all(assets.slice(0, excess).map((request) => cache.delete(request)));
}

self.__mukuyuOfflineWorkerPolicy = Object.freeze({
  shouldCacheStaticAsset,
  shouldUseOfflineFallback,
  responseMayBeCached,
});

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.add(OFFLINE_URL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key !== CACHE_NAME && (key.startsWith(CACHE_PREFIX) || key.startsWith("mukuyu")))
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") void self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (shouldUseOfflineFallback(request)) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return await cache.match(OFFLINE_URL) || new Response(
        "<h1>MUKUYU JUNIOR SCHOOL</h1><p>You are offline. Reconnect to open the school portal.</p>",
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }));
    return;
  }

  if (!shouldCacheStaticAsset(request)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (responseMayBeCached(response)) {
      await cache.put(request, response.clone());
      await trimStaticCache(cache);
    }
    return response;
  })());
});
