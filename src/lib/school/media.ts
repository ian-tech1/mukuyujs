import { KENYA_TRENDING_TRACKS, type MusicTrack } from "./music.ts";

// Why Top 100 stopped at 30 seconds: Apple Music / Spotify / Deezer / TIDAL
// embeds only give a 30-second preview unless the listener has that paid
// subscription signed in. YouTube official videos and direct audio play in
// full, legally, inside the page. So full-play is the default everywhere.
export function isPreviewOnlyMusicUrl(value: string): boolean {
  const candidate = value.trim().toLowerCase();
  if (candidate.startsWith("spotify:")) return true;
  try {
    const host = new URL(candidate).hostname.toLowerCase();
    return ["music.apple.com", "embed.music.apple.com", "open.spotify.com", "deezer.com", "widget.deezer.com", "tidal.com", "embed.tidal.com"]
      .some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

export function isFullPlayMusicUrl(value: string): boolean {
  return !isPreviewOnlyMusicUrl(value);
}

/** Kenya chart picks as official YouTube videos — each plays to the end. */
export const FULL_PLAY_TOP_TRACKS: MusicTrack[] = KENYA_TRENDING_TRACKS.map((track) => ({
  ...track,
  genre: "Kenya Top — full play",
}));

/**
 * Replace any preview-only chart entry (e.g. the old Apple Top 100 embed)
 * with the full-play queue, drop duplicates, and fall back to the full-play
 * queue when nothing is configured — so Music always works with one tap.
 */
export function expandFullPlayTracks(tracks: MusicTrack[]): MusicTrack[] {
  const expanded: MusicTrack[] = [];
  const seen = new Set<string>();
  const push = (track: MusicTrack) => {
    if (seen.has(track.url)) return;
    seen.add(track.url);
    expanded.push(track);
  };
  for (const track of tracks) {
    if (/top 100/i.test(track.title) && isPreviewOnlyMusicUrl(track.url)) {
      FULL_PLAY_TOP_TRACKS.forEach(push);
    } else {
      push(track);
    }
  }
  return expanded.length ? expanded : [...FULL_PLAY_TOP_TRACKS];
}

export function filterTracks(tracks: MusicTrack[], query: string): MusicTrack[] {
  const q = query.trim().toLowerCase();
  if (!q) return tracks;
  return tracks.filter((track) => `${track.title} ${track.genre} ${track.credit || ""}`.toLowerCase().includes(q));
}

export type MediaVideo = { title: string; channel: string; youtubeId: string };
export const MEDIA_VIDEOS: MediaVideo[] = FULL_PLAY_TOP_TRACKS.flatMap((track) => {
  const id = youtubeIdFromUrl(track.url);
  return id ? [{ title: track.title, channel: track.credit || "Official YouTube video", youtubeId: id }] : [];
});

export function youtubeIdFromUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) return url.pathname.split("/").filter(Boolean)[0] || "";
    if (!host.endsWith("youtube.com") && !host.endsWith("youtube-nocookie.com")) return "";
    const segments = url.pathname.split("/").filter(Boolean);
    if (["embed", "shorts", "live", "v"].includes(segments[0] || "")) return segments[1] || "";
    return url.searchParams.get("v") || "";
  } catch {
    return "";
  }
}

export function youtubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?playsinline=1&rel=0`;
}

export type TvChannel = { name: string; note: string; youtubeChannelId: string; liveUrl: string };
// Free official live streams only. Citizen TV Kenya went members-only on
// YouTube in Nov 2026, so it is deliberately not listed as free.
export const TV_CHANNELS: TvChannel[] = [
  { name: "KTN News Kenya", note: "Kenya news · free live", youtubeChannelId: "UCKVsdeoHExltrWMuK0hOWmg", liveUrl: "https://www.youtube.com/@ktnnews_kenya/live" },
  { name: "NTV Kenya", note: "Kenya news & shows · free live", youtubeChannelId: "UCqBJ47FjJcl61fmSbcadAVg", liveUrl: "https://www.youtube.com/@ntvkenya/live" },
  { name: "KBC Channel 1", note: "Kenya Broadcasting Corporation · free live", youtubeChannelId: "UCypNjM5hP1qcUqQZe57jNfg", liveUrl: "https://www.youtube.com/@KBCChannel1/live" },
  { name: "Hope TV Kenya", note: "Faith & inspiration · free live", youtubeChannelId: "UClJq8G6FjEeXyMH6UgimnLw", liveUrl: "https://www.youtube.com/@hopetv_ke/live" },
  { name: "Al Jazeera English", note: "World news · free live 24/7", youtubeChannelId: "UCNye-wNBqNL5ZzHSJj3l8Bg", liveUrl: "https://www.youtube.com/@aljazeeraenglish/live" },
];

export function tvLiveEmbedUrl(channel: TvChannel): string {
  return `https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(channel.youtubeChannelId)}&autoplay=1&playsinline=1&rel=0`;
}

export function nextQueueIndex(current: number, count: number, direction: 1 | -1): number {
  if (count <= 0) return 0;
  return (current + direction + count) % count;
}

/** Uncountable categories: live YouTube playlists / long mixes (hundreds of
 * full songs, auto-updating) instead of a fixed 4-song list. Playlist and
 * video IDs verified from public YouTube search results 2026-12-28. */
export type MusicCategory = { name: string; note: string; playlistId?: string; videoId?: string };
export const MUSIC_CATEGORIES: MusicCategory[] = [
  { name: "🇰🇪 Kenya Gospel", note: "Latest Kenyan gospel", playlistId: "PLLKmO69CbTYj7hWFVHFMMObY7fACyXERV" },
  { name: "🙏 Worship & Praise", note: "Swahili + English worship", playlistId: "PLXUZrMZ8UPI0" },
  { name: "⛪ SDA Choir", note: "Kenyan SDA songs", playlistId: "PLZ6afNou8CGtkDZwFSobI6qrUENRYuZWj" },
  { name: "🎤 Gospel Mixes", note: "Non-stop gospel mixes", playlistId: "PLna7GQDB9V3Pt4MeN8VnuTaV-UkqHoONL" },
  { name: "🇹🇿 Bongo Flava", note: "Diamond, Harmonize, Zuchu, Mbosso…", playlistId: "PLLGzCf1Fv0JFSlk2te4Y8kQYB2ya9X1M-" },
  { name: "🌴 Reggae", note: "Lucky Dube & roots reggae, hours non-stop", videoId: "uosO2n2e8T4" },
  { name: "🔥 Wakadinali", note: "All Wakadinali uploads, newest first", playlistId: "UUNB-IDvDxuuiX2ghjNft5AQ" },
  { name: "🚐 Arbantone & Gengetone", note: "Kenyan street & club hits", playlistId: "PLlHtnT4W2UlrzlNb33vzkRoCdtve2rvIp" },
  { name: "🎧 Kenyan Drill & Hip Hop", note: "Toxic Lyrikali, Wakadinali, Khaligraph…", playlistId: "PL1rGRi4xfRuw1-vjEeXVaFAASqa1Rgk3S" },
  { name: "🌍 Afrobeats & Dancehall", note: "Burna Boy, Tyla, Popcaan, Bien…", videoId: "gilT3fye_jY" },
  { name: "🎉 Club Bangers & Amapiano", note: "Bongo, Arbantone, Dancehall, Amapiano mixes", playlistId: "PLVBLkbkvfuFI" },
  { name: "🇰🇪 Kenyan Hits", note: "Bien, Toxic Lyrikali, Kapitani, Wakadinali…", videoId: "lMnz29P0Ojg" },
];
export function playlistEmbedUrl(playlistId: string): string {
  return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(playlistId)}&playsinline=1&rel=0`;
}
export function categoryEmbedUrl(category: MusicCategory): string {
  return category.playlistId ? playlistEmbedUrl(category.playlistId) : youtubeEmbedUrl(category.videoId || "");
}
export function filterCategories(categories: MusicCategory[], query: string): MusicCategory[] {
  const q = query.trim().toLowerCase();
  return q ? categories.filter((c) => `${c.name} ${c.note}`.toLowerCase().includes(q)) : categories;
}
