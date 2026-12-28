import { createServerFn } from "@tanstack/react-start";
import { MUSIC_CATEGORIES, TV_CHANNELS } from "@/lib/school/media";
import {
  filterPlayableSongs, judgeLiveVideo, liveSearchVideoIds,
  type TvLiveChannel, type TvLiveFeed, type YoutubeFeed, type YoutubeSong,
} from "@/lib/school/youtube-advanced";

/**
 * Server-only YouTube Data API v3 (BRITECH technique, Ian 2026-12-28).
 *
 * - Key: server env YOUTUBE_API_KEY only. Never NEXT_PUBLIC_/VITE_, never
 *   committed, never returned to the client (health is ok/not-ok only).
 *   Restrict the key in Google Cloud to YouTube Data API v3 only.
 * - Quota-safe: music uses NO search.list. One music refresh = chart
 *   videos.list (1) + playlistItems.list per playlist category (1 each) +
 *   batched videos.list details ≈ 15 units, 6h cache ≈ 60/day.
 * - TV (below) is the ONE search.list user: live detection has no cheap
 *   reliable equivalent (uploads playlists miss/delay live streams).
 *   Tiered: only 8 Kenya "detect" channels are searched (international/
 *   members-only = embed/link, zero quota): 8 x 100 + 1 batched
 *   videos.list = 801 units/refresh, 6h cache, lazy (only when someone
 *   opens TV) => worst ~3,204/day. Music + TV ~3,264 of 10,000/day.
 *   Stale fallback on
 *   quota/error; never rotate keys/projects to dodge quota.
 * - No user input reaches Google: queries are fixed (Kenya music chart +
 *   the 12 curated categories), so this is safe without per-user auth and
 *   works on the scanned-report parent dashboard too.
 * - Graceful fallback: missing key / quota exhausted / network error ->
 *   stale cache if any, else source:"curated" and the client uses the
 *   built-in category playlists exactly as before. Music never breaks.
 */

const API = "https://www.googleapis.com/youtube/v3";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // refresh ~4x/day
const MAX_PER_CATEGORY = 25;

let cache: { at: number; feed: YoutubeFeed } | null = null;
let inflight: Promise<YoutubeFeed> | null = null;

function eatNow(): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short",
  }).format(new Date());
}

async function apiGet(path: string, params: Record<string, string>, key: string): Promise<unknown> {
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("key", key);
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`youtube ${path} ${res.status}`); // status only, never key/url
  return res.json();
}

function itemsOf(json: unknown): unknown[] {
  const items = (json as { items?: unknown })?.items;
  return Array.isArray(items) ? items : [];
}

async function fetchFresh(key: string): Promise<YoutubeFeed> {
  // 1) Kenya music chart — 1 unit.
  const chartJson = await apiGet("videos", {
    part: "snippet,contentDetails,status", chart: "mostPopular",
    regionCode: "KE", videoCategoryId: "10", maxResults: "25",
  }, key);
  const chart = filterPlayableSongs(itemsOf(chartJson));

  // 2) Curated category playlists — 1 unit each, in parallel.
  const playlistCats = MUSIC_CATEGORIES.filter((c) => c.playlistId);
  const perCatIds = await Promise.all(playlistCats.map(async (cat) => {
    try {
      const json = await apiGet("playlistItems", {
        part: "contentDetails", playlistId: cat.playlistId!,
        maxResults: String(MAX_PER_CATEGORY),
      }, key);
      const ids = itemsOf(json)
        .map((i) => (i as { contentDetails?: { videoId?: unknown } }).contentDetails?.videoId)
        .filter((id): id is string => typeof id === "string" && Boolean(id));
      return { name: cat.name, ids };
    } catch {
      return { name: cat.name, ids: [] as string[] }; // one bad playlist ≠ no music
    }
  }));

  // 3) Batched details calls (50 ids each) for embeddable/duration/age/
  // region — ~5 units for all categories, still trivial vs 10,000/day.
  const allIds = [...new Set(perCatIds.flatMap((c) => c.ids))];
  const details = new Map<string, YoutubeSong>();
  for (let i = 0; i < allIds.length; i += 50) {
    const json = await apiGet("videos", {
      part: "snippet,contentDetails,status",
      id: allIds.slice(i, i + 50).join(","), maxResults: "50",
    }, key);
    for (const song of filterPlayableSongs(itemsOf(json))) details.set(song.videoId, song);
  }
  const categories: Record<string, YoutubeSong[]> = {};
  for (const { name, ids } of perCatIds) {
    categories[name] = ids.map((id) => details.get(id)).filter((s): s is YoutubeSong => Boolean(s));
  }
  // Video-mix categories (Reggae/Afrobeats/Kenyan Hits) stay curated embeds.
  return { source: "live", chart, categories, fetchedAtEat: eatNow() };
}

async function loadFeed(): Promise<YoutubeFeed> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) {
    return cache?.feed ?? { source: "curated", chart: [], categories: {}, fetchedAtEat: eatNow() };
  }
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.feed;
  inflight ??= fetchFresh(key)
    .then((feed) => { cache = { at: Date.now(), feed }; return feed; })
    .catch(() => cache
      ? { ...cache.feed, source: "stale" as const }
      : { source: "curated" as const, chart: [], categories: {}, fetchedAtEat: eatNow() })
    .finally(() => { inflight = null; });
  return inflight;
}

/** Fixed-query, cache-first music feed. Safe for every role + scanned parents. */
export const getYoutubeMusicFeed = createServerFn({ method: "GET" }).handler(
  async (): Promise<YoutubeFeed> => loadFeed(),
);

/** ok/not-ok only — never the key, quota numbers, or Google error bodies. */
export const getYoutubeHealth = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ ok: boolean; source: YoutubeFeed["source"] }> => {
    if (!process.env.YOUTUBE_API_KEY?.trim()) return { ok: false, source: "curated" };
    const feed = await loadFeed();
    return { ok: feed.source !== "curated", source: feed.source };
  },
);


// --- Live TV detection ---------------------------------------------------
// search.list eventType=live per channel finds the CURRENT live video ID
// (live_stream embeds guess and often show "Video unavailable"); one
// batched videos.list then verifies embeddable/public/KE-allowed. The API
// cannot override broadcaster geo/embedding restrictions — restricted or
// undetected channels fall back client-side to live_stream + YouTube link.
const TV_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 801 units x ~4/day worst case
let tvCache: { at: number; feed: TvLiveFeed } | null = null;
let tvInflight: Promise<TvLiveFeed> | null = null;

function curatedTv(): TvLiveFeed {
  return {
    source: "curated",
    channels: TV_CHANNELS.filter((c) => c.tier === "detect").map((c) => ({
      name: c.name, youtubeChannelId: c.youtubeChannelId || "",
      status: "unknown" as const, reason: "api-unavailable" as const,
    })),
    fetchedAtEat: eatNow(),
  };
}

async function fetchTvFresh(key: string): Promise<TvLiveFeed> {
  // 100 units per channel — the only search.list calls in the portal.
  const perChannel = await Promise.all(TV_CHANNELS.filter((c) => c.tier === "detect" && c.youtubeChannelId).map(async (channel) => {
    try {
      const json = await apiGet("search", {
        part: "snippet", channelId: channel.youtubeChannelId!,
        eventType: "live", type: "video", maxResults: "1",
      }, key);
      return { channel, videoId: liveSearchVideoIds(itemsOf(json))[0] };
    } catch {
      return { channel, videoId: undefined, failed: true as const };
    }
  }));
  const ids = perChannel.map((c) => c.videoId).filter((id): id is string => Boolean(id));
  const details = new Map<string, unknown>();
  if (ids.length) {
    const json = await apiGet("videos", {
      part: "snippet,status,contentDetails,liveStreamingDetails",
      id: ids.join(","), maxResults: "50",
    }, key); // 1 unit for all channels
    for (const item of itemsOf(json)) {
      const id = (item as { id?: unknown }).id;
      if (typeof id === "string") details.set(id, item);
    }
  }
  const channels: TvLiveChannel[] = perChannel.map(({ channel, videoId, failed }) => {
    if (failed) {
      return { name: channel.name, youtubeChannelId: channel.youtubeChannelId!,
        status: "unknown", reason: "api-unavailable" };
    }
    if (!videoId) return { name: channel.name, youtubeChannelId: channel.youtubeChannelId!, status: "not-live" };
    return judgeLiveVideo(channel.name, channel.youtubeChannelId!, details.get(videoId));
  });
  // Every channel failed = quota/key problem: throw so stale/curated wins
  // instead of caching "unknown" for 6 hours.
  if (channels.every((c) => c.status === "unknown")) throw new Error("youtube tv unavailable");
  return { source: "live", channels, fetchedAtEat: eatNow() };
}

async function loadTvFeed(): Promise<TvLiveFeed> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) return tvCache?.feed ?? curatedTv();
  if (tvCache && Date.now() - tvCache.at < TV_CACHE_TTL_MS) return tvCache.feed;
  tvInflight ??= fetchTvFresh(key)
    .then((feed) => { tvCache = { at: Date.now(), feed }; return feed; })
    .catch(() => tvCache
      ? { ...tvCache.feed, source: "stale" as const }
      : curatedTv())
    .finally(() => { tvInflight = null; });
  return tvInflight;
}

/** Fixed-query live-TV detection. Safe for every role + scanned parents. */
export const getYoutubeTvFeed = createServerFn({ method: "GET" }).handler(
  async (): Promise<TvLiveFeed> => loadTvFeed(),
);
