// Pure, client-safe helpers for the advanced YouTube music technique
// (BRITECH pattern, Ian 2026-12-28). No API key ever lives here: the key is
// read only in youtube-server.ts from the server env YOUTUBE_API_KEY.

export type YoutubeSong = {
  videoId: string;
  title: string;
  channel: string;
  durationSeconds: number;
  thumbnail?: string;
};

export type YoutubeFeed = {
  /** "live" = fresh Data API data, "stale" = cached past TTL (quota/error),
   *  "curated" = no key / API unavailable, use built-in categories. */
  source: "live" | "stale" | "curated";
  chart: YoutubeSong[];
  /** Keyed by MUSIC_CATEGORIES name. Empty when source is "curated". */
  categories: Record<string, YoutubeSong[]>;
  fetchedAtEat: string;
};

export const YOUTUBE_MIN_SONG_SECONDS = 90;

/** ISO-8601 duration from videos.list contentDetails, e.g. PT3M45S, PT1H2M. */
export function parseIso8601Duration(value: unknown): number {
  if (typeof value !== "string") return 0;
  const m = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value.trim());
  if (!m) return 0;
  return Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600
    + Number(m[3] || 0) * 60 + Number(m[4] || 0);
}

type RawVideo = {
  id?: unknown;
  snippet?: { title?: unknown; channelTitle?: unknown; thumbnails?: Record<string, { url?: unknown }> };
  contentDetails?: { duration?: unknown; contentRating?: { ytRating?: unknown };
    regionRestriction?: { blocked?: unknown; allowed?: unknown } };
  status?: { embeddable?: unknown; privacyStatus?: unknown };
  regionRestriction?: { blocked?: unknown; allowed?: unknown };
};

/**
 * Keep only songs that will actually play in full inside the portal:
 * embeddable, public, not age-restricted, longer than 90s (kills Shorts /
 * previews / intros), not blocked in Kenya where the API reports it, and
 * not an obvious live/cover/karaoke upload.
 */
export function filterPlayableSongs(items: unknown): YoutubeSong[] {
  if (!Array.isArray(items)) return [];
  const songs: YoutubeSong[] = [];
  const seen = new Set<string>();
  for (const raw of items as RawVideo[]) {
    const videoId = typeof raw?.id === "string" ? raw.id : "";
    if (!videoId || seen.has(videoId)) continue;
    if (raw.status?.embeddable === false) continue;
    if (raw.status?.privacyStatus && raw.status.privacyStatus !== "public") continue;
    if (raw.contentDetails?.contentRating?.ytRating === "ytAgeRestricted") continue;
    const blocked = raw.contentDetails?.regionRestriction?.blocked ?? raw.regionRestriction?.blocked;
    if (Array.isArray(blocked) && blocked.includes("KE")) continue;
    const allowed = raw.contentDetails?.regionRestriction?.allowed ?? raw.regionRestriction?.allowed;
    if (Array.isArray(allowed) && allowed.length && !allowed.includes("KE")) continue;
    const durationSeconds = parseIso8601Duration(raw.contentDetails?.duration);
    if (durationSeconds > 0 && durationSeconds <= YOUTUBE_MIN_SONG_SECONDS) continue;
    const title = typeof raw.snippet?.title === "string" ? raw.snippet.title.trim() : "";
    if (!title || /^(private|deleted) video$/i.test(title)) continue;
    if (/\b(karaoke|instrumental version|lyrics video maker)\b/i.test(title)) continue;
    seen.add(videoId);
    const thumbs = raw.snippet?.thumbnails || {};
    const thumb = thumbs.medium?.url || thumbs.default?.url;
    songs.push({
      videoId,
      title,
      channel: typeof raw.snippet?.channelTitle === "string" ? raw.snippet.channelTitle : "YouTube",
      durationSeconds,
      ...(typeof thumb === "string" && thumb.startsWith("https://") ? { thumbnail: thumb } : {}),
    });
  }
  return songs;
}

/** IFrame Player API error codes that mean "this video will never play here". */
export function isDeadYoutubeError(code: number): boolean {
  return code === 100 || code === 101 || code === 150;
}

/** Next index in queue skipping session-dead videos; -1 when none playable. */
export function nextPlayableIndex(
  queue: YoutubeSong[], from: number, direction: 1 | -1, dead: ReadonlySet<string>,
): number {
  if (!queue.length) return -1;
  for (let step = 1; step <= queue.length; step += 1) {
    const idx = ((from + direction * step) % queue.length + queue.length) % queue.length;
    if (!dead.has(queue[idx]!.videoId)) return idx;
  }
  return -1;
}

export function formatDuration(totalSeconds: number): string {
  if (!totalSeconds) return "";
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

// --- Live TV (Ian 2026-12-28: API improves/fixes TV) -------------------
// The API can DETECT the current live video and whether it is embeddable /
// KE-allowed, so the portal plays a real video ID in the persistent player
// instead of guessing with live_stream embeds. It cannot override a
// broadcaster's geo-restriction or embedding-off switch — those channels
// fall back to the live_stream embed + "Open live on YouTube" link.

export type TvLiveStatus = "live" | "not-live" | "restricted" | "unknown";
export type TvLiveChannel = {
  name: string;
  youtubeChannelId: string;
  status: TvLiveStatus;
  /** Present only when status === "live": detected, embeddable, KE-allowed. */
  videoId?: string;
  title?: string;
  /** Machine reason for restricted/unknown, for honest UI copy. */
  reason?: "not-embeddable" | "ke-blocked" | "age-restricted" | "not-public" | "api-unavailable";
};
export type TvLiveFeed = {
  source: "live" | "stale" | "curated";
  channels: TvLiveChannel[];
  fetchedAtEat: string;
};

/** search.list result id extraction (id.videoId), order preserved. */
export function liveSearchVideoIds(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const ids: string[] = [];
  for (const raw of items as { id?: { videoId?: unknown } }[]) {
    const id = raw?.id?.videoId;
    if (typeof id === "string" && id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

type RawLiveVideo = RawVideo & {
  snippet?: RawVideo["snippet"] & { liveBroadcastContent?: unknown };
  liveStreamingDetails?: { actualStartTime?: unknown; actualEndTime?: unknown };
};

/**
 * Judge one channel's detected live video from videos.list details.
 * Live = liveBroadcastContent "live" (or started, not ended), embeddable,
 * public, not age-restricted, not KE-blocked where the API reports it.
 */
export function judgeLiveVideo(
  name: string, youtubeChannelId: string, detail: unknown,
): TvLiveChannel {
  const base = { name, youtubeChannelId };
  if (!detail || typeof detail !== "object") return { ...base, status: "not-live" };
  const raw = detail as RawLiveVideo;
  const videoId = typeof raw.id === "string" ? raw.id : "";
  const live = raw.snippet?.liveBroadcastContent === "live"
    || (typeof raw.liveStreamingDetails?.actualStartTime === "string"
      && !raw.liveStreamingDetails?.actualEndTime);
  if (!videoId || !live) return { ...base, status: "not-live" };
  if (raw.status?.embeddable === false) return { ...base, status: "restricted", reason: "not-embeddable" };
  if (raw.status?.privacyStatus && raw.status.privacyStatus !== "public") {
    return { ...base, status: "restricted", reason: "not-public" };
  }
  if (raw.contentDetails?.contentRating?.ytRating === "ytAgeRestricted") {
    return { ...base, status: "restricted", reason: "age-restricted" };
  }
  const blocked = raw.contentDetails?.regionRestriction?.blocked ?? raw.regionRestriction?.blocked;
  if (Array.isArray(blocked) && blocked.includes("KE")) {
    return { ...base, status: "restricted", reason: "ke-blocked" };
  }
  const allowed = raw.contentDetails?.regionRestriction?.allowed ?? raw.regionRestriction?.allowed;
  if (Array.isArray(allowed) && allowed.length && !allowed.includes("KE")) {
    return { ...base, status: "restricted", reason: "ke-blocked" };
  }
  const title = typeof raw.snippet?.title === "string" ? raw.snippet.title.trim() : "";
  return { ...base, status: "live", videoId, ...(title ? { title } : {}) };
}

/** Quota: search.list 100/channel + 1 batched videos.list, per refresh. */
export function tvQuotaUnitsPerRefresh(channelCount: number): number {
  return channelCount * 100 + 1;
}
