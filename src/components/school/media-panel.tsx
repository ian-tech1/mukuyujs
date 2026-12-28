import { useEffect, useMemo, useState } from "react";
import { FULL_PLAY_TOP_TRACKS, MEDIA_VIDEOS, MUSIC_CATEGORIES, TV_CHANNELS, TV_GROUPS, filterCategories, filterTracks, filterTvChannels, nextQueueIndex, tvLiveEmbedUrl, youtubeIdFromUrl, type TvChannel } from "@/lib/school/media";
import type { MusicTrack } from "@/lib/school/music";
import { getYoutubeMusicFeed, getYoutubeTvFeed } from "@/lib/school/youtube-server";
import { formatDuration, type TvLiveFeed, type YoutubeFeed, type YoutubeSong } from "@/lib/school/youtube-advanced";
import { playYoutubePlaylist, playYoutubeQueue, playYoutubeTv, stopYoutubePlayback } from "@/components/school/youtube-player";

type MediaTab = "music" | "videos" | "tv";

/**
 * Easy Music / Videos / TV for everyone: staff, parents and the scanned
 * report dashboard. Full songs only (official YouTube videos play to the
 * end — no 30-second previews), free official TV live streams, and every
 * player loads only after a tap so phones stay fast and data-light.
 */
export function MediaPanel({ tracks, initialTab = "music", tab: controlledTab, onTabChange, compact = false }: { tracks?: MusicTrack[]; initialTab?: MediaTab; tab?: MediaTab; onTabChange?: (tab: MediaTab) => void; compact?: boolean }) {
  const queue = tracks?.length ? tracks : FULL_PLAY_TOP_TRACKS;
  const [innerTab, setInnerTab] = useState<MediaTab>(initialTab);
  const tab = controlledTab ?? innerTab;
  // Songs-under-TV fix: switching tab stops every player, so music never
  // keeps showing/playing under TV (and TV audio never overlaps music).
  // Switching Music/Videos/TV stops the other audio: no songs under TV,
  // no TV audio over music. The one persistent player lives in the shell.
  function setTab(next: MediaTab) {
    stopYoutubePlayback(); setPlayingId(""); setTvFallback(null); setTvNow("");
    setInnerTab(next); onTabChange?.(next);
    // Lazy: TV live-detection (quota) only when someone opens TV.
    if (next === "tv" && !tvFeed) {
      getYoutubeTvFeed().then(setTvFeed).catch(() => setTvFeed(null));
    }
  }
  function playTv(channel: TvChannel) {
    stopYoutubePlayback(); setPlayingId(""); setTvFallback(null);
    const detected = tvFeed?.channels.filter((c) => c.status === "live" && c.videoId) || [];
    const mine = detected.find((c) => c.name === channel.name);
    if (mine?.videoId) {
      const queue: YoutubeSong[] = detected.map((c) => ({
        videoId: c.videoId!, title: c.title || `${c.name} Live`, channel: c.name, durationSeconds: 0,
      }));
      setTvNow(channel.name);
      playYoutubeTv(queue, detected.indexOf(mine), () => {
        setTvNow(""); setTvFallback(channel); // all detected failed: embed/link
      });
      return;
    }
    // Embed-tier / not detected / restricted: live_stream embed if we have
    // a verified ID, else (TV47) the verified live link. Honest fallback.
    setTvNow("");
    if (tvLiveEmbedUrl(channel)) setTvFallback(channel);
    else window.open(channel.liveUrl, "_blank", "noopener,noreferrer");
  }
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [playingId, setPlayingId] = useState("");
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [feed, setFeed] = useState<YoutubeFeed | null>(null);
  const [lastCategory, setLastCategory] = useState("");
  const [tvFeed, setTvFeed] = useState<TvLiveFeed | null>(null);
  const [tvQuery, setTvQuery] = useState("");
  const [tvFallback, setTvFallback] = useState<TvChannel | null>(null);
  const [tvNow, setTvNow] = useState("");
  // Server-cached Kenya chart + category songs (YouTube Data API). Missing
  // key / quota / offline -> curated playlists below, music never breaks.
  useEffect(() => {
    let cancelled = false;
    try { setLastCategory(localStorage.getItem("mukuyu-last-music-category-v1") || ""); } catch { /* optional */ }
    getYoutubeMusicFeed().then((f) => { if (!cancelled) setFeed(f); }).catch(() => { if (!cancelled) setFeed(null); });
    return () => { cancelled = true; };
  }, []);
  const [categoryQuery, setCategoryQuery] = useState("");
  const shown = useMemo(() => filterTracks(queue, query), [queue, query]);
  const current = queue[Math.min(index, queue.length - 1)];

  function queueFromTracks(): YoutubeSong[] {
    return queue.flatMap((track) => {
      const id = youtubeIdFromUrl(track.url);
      return id ? [{ videoId: id, title: track.title, channel: track.credit || "YouTube", durationSeconds: 0 }] : [];
    });
  }
  function playTrack(track: MusicTrack) {
    const songs = queueFromTracks();
    const at = songs.findIndex((song) => song.videoId === youtubeIdFromUrl(track.url));
    setIndex(Math.max(0, queue.indexOf(track)));
    if (at >= 0) playYoutubeQueue(songs, at, track.title);
  }
  function step(direction: 1 | -1) {
    const next = nextQueueIndex(index, queue.length, direction);
    setIndex(next);
    const track = queue[next];
    if (track) playTrack(track);
  }
  function playCategory(cat: (typeof MUSIC_CATEGORIES)[number]) {
    setLastCategory(cat.name);
    try { localStorage.setItem("mukuyu-last-music-category-v1", cat.name); } catch { /* optional */ }
    const songs = feed?.categories[cat.name];
    if (songs?.length) { playYoutubeQueue(songs, 0, cat.name); return; }
    if (cat.playlistId) { playYoutubePlaylist(cat.playlistId, cat.name); return; }
    if (cat.videoId) playYoutubeQueue([{ videoId: cat.videoId, title: cat.name, channel: "YouTube", durationSeconds: 0 }], 0, cat.name);
  }
  function playPasted() {
    const id = youtubeIdFromUrl(paste);
    if (!id) { setPasteError("Paste a YouTube video link — it will play in full here."); return; }
    setPasteError("");
    playYoutubeQueue([{ videoId: id, title: "Your YouTube video", channel: "YouTube", durationSeconds: 0 }], 0, "Your YouTube video");
  }

  const tabBtn = (key: MediaTab, label: string) => (
    <button key={key} type="button" role="tab" aria-selected={tab === key}
      className={`flex min-h-11 flex-1 items-center justify-center rounded-lg px-3 py-2 text-sm font-bold ${tab === key ? "bg-navy text-white shadow-sm" : "text-navy hover:bg-card"}`}
      onClick={() => setTab(key)}>{label}</button>
  );

  return <section aria-label="Music, videos and TV" className="w-full min-w-0">
    <div className="flex w-full rounded-xl border border-line bg-paper p-1" role="tablist" aria-label="Choose music, videos or TV">
      {tabBtn("music", "🎵 Music")}{tabBtn("videos", "🎬 Videos")}{tabBtn("tv", "📺 TV")}
    </div>

    {tab === "music" ? <div className="mt-3">
      <label className="mb-2 block text-xs font-semibold text-navy">Search categories
        <input className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm" value={categoryQuery} onChange={(e) => setCategoryQuery(e.target.value)} placeholder="Bongo, Reggae, Wakadinali, Gospel…" />
      </label>
      <div className="mb-3 grid max-h-72 gap-2 overflow-y-auto sm:grid-cols-2">
        {filterCategories(MUSIC_CATEGORIES, categoryQuery).map((cat) => <button key={cat.name} type="button" className={`min-h-11 rounded-xl border bg-card px-3 py-2 text-left ${cat.name === lastCategory ? "border-navy ring-1 ring-navy" : "border-line"}`}
          onClick={() => playCategory(cat)}>
          <span className="block text-sm font-bold text-navy">{cat.name}</span>
          <span className="block text-xs text-muted">{cat.note} · uncountable, auto-updating{cat.name === lastCategory ? " · last played" : ""}{feed?.categories[cat.name]?.length ? ` · ${feed.categories[cat.name]!.length} songs ready` : ""}</span>
        </button>)}
      </div>
      {feed?.chart.length ? <div className="mb-3">
        <p className="text-xs font-bold text-navy">🇰🇪 Kenya music chart today — full songs, auto-updating</p>
        <ol className="mt-1 grid max-h-56 gap-1 overflow-y-auto">
          {feed.chart.map((song, at) => <li key={song.videoId}>
            <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-paper"
              onClick={() => playYoutubeQueue(feed.chart, at, song.title)}>
              <span aria-hidden>▶</span>
              <span className="min-w-0 flex-1 truncate">{song.title} <span className="text-muted">· {song.channel}</span></span>
              {song.durationSeconds ? <span className="shrink-0 text-[11px] text-muted">{formatDuration(song.durationSeconds)}</span> : null}
              <span className="shrink-0 text-[11px] font-semibold text-good">FULL</span>
            </button>
          </li>)}
        </ol>
      </div> : null}
      <p className="text-xs text-muted">Kenya Top songs — <strong>full songs, not 30-second previews</strong>. Tap a song, use ⏮ ⏭ for previous / next.</p>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" className="min-h-11 rounded-full border border-line px-4 text-sm font-bold" onClick={() => step(-1)} aria-label="Previous song">⏮ Prev</button>
        <button type="button" className="min-h-11 flex-1 rounded-full bg-navy px-4 text-sm font-bold text-white" onClick={() => current && playTrack(current)}>▶ Play {current ? current.title.split(" — ")[0] : ""}</button>
        <button type="button" className="min-h-11 rounded-full border border-line px-4 text-sm font-bold" onClick={() => step(1)} aria-label="Next song">Next ⏭</button>
      </div>
      <label className="mt-3 block text-xs font-semibold text-navy">Search songs
        <input className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Type song or artist…" />
      </label>
      <ol className={`mt-2 grid gap-1 overflow-y-auto ${compact ? "max-h-56" : "max-h-80"}`}>
        {shown.map((track) => <li key={track.url}>
          <button type="button" onClick={() => playTrack(track)}
            className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${track === current ? "bg-navy/10 font-bold text-navy" : "hover:bg-paper"}`}>
            <span aria-hidden>{track === current && playingId ? "▶" : "🎵"}</span>
            <span className="min-w-0 flex-1 truncate">{track.title}</span>
            <span className="shrink-0 text-[11px] font-semibold text-good">FULL</span>
          </button>
        </li>)}
        {!shown.length ? <li className="p-3 text-sm text-muted">No song matches “{query}”.</li> : null}
      </ol>
    </div> : null}

    {tab === "videos" ? <div className="mt-3">
      <p className="text-xs text-muted">Watch official music videos in full, or paste any YouTube link to watch it here.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {MEDIA_VIDEOS.map((video) => <button key={video.youtubeId} type="button"
          
          onClick={() => playYoutubeQueue(MEDIA_VIDEOS.map((v) => ({ videoId: v.youtubeId, title: v.title, channel: v.channel, durationSeconds: 0 })), MEDIA_VIDEOS.indexOf(video), video.title)}>
          <span className="block truncate text-sm font-bold text-navy">🎬 {video.title}</span>
          <span className="block truncate text-xs text-muted">{video.channel}</span>
        </button>)}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <label className="min-w-48 flex-1 text-xs font-semibold text-navy">Paste a YouTube link
          <input className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" inputMode="url" />
        </label>
        <button type="button" className="min-h-11 self-end rounded-full bg-navy px-5 text-sm font-bold text-white" onClick={playPasted}>▶ Watch</button>
      </div>
      {pasteError ? <p role="status" className="mt-1 text-xs text-bad">{pasteError}</p> : null}
    </div> : null}

    {tab === "tv" ? <div className="mt-3">
      <p className="text-xs text-muted">Free live TV inside the website — {TV_CHANNELS.length} channels. Tap a channel: detected live channels play in the player (⏮ ⏭ changes channel, unavailable ones skip automatically). Some Kenyan channels only allow viewers in Kenya or switch embedding off — the API cannot override that, so use <strong>Open live on YouTube</strong> if a channel says unavailable. Citizen/Inooro/Ramogi live is members-only on YouTube (free on free-to-air TV).</p>
      <label className="mt-2 block text-xs font-semibold text-navy">Search TV channels
        <input className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm" value={tvQuery} onChange={(e) => setTvQuery(e.target.value)} placeholder="K24, Kameme, Kass, DW, Sky…" />
      </label>
      {tvNow ? <p role="status" className="mt-2 text-sm font-bold text-navy">📺 Now playing: {tvNow} <span className="text-bad">● LIVE</span></p> : null}
      {TV_GROUPS.map((group) => {
        const channels = filterTvChannels(TV_CHANNELS.filter((c) => c.group === group), tvQuery);
        if (!channels.length) return null;
        return <div key={group} className="mt-3">
          <p className="text-xs font-bold text-navy">{group}</p>
          <div className="mt-1 grid gap-2 sm:grid-cols-2">
            {channels.map((channel) => {
              const detected = tvFeed?.channels.find((c) => c.name === channel.name);
              const badge = channel.restriction ? "🔒 Members"
                : detected?.status === "live" ? "● LIVE"
                : detected?.status === "restricted" ? "⚠️ Restricted here"
                : detected?.status === "not-live" ? "○ Not live now"
                : channel.tier === "detect" ? "… Checking" : "● Live";
              return <button key={channel.name} type="button"
                className={`min-h-11 rounded-xl border bg-card px-3 py-2 text-left ${tvNow === channel.name ? "border-navy ring-1 ring-navy" : "border-line"}`}
                onClick={() => playTv(channel)}>
                <span className="block text-sm font-bold text-navy">📺 {channel.name} <span className={badge.includes("LIVE") ? "text-bad" : "text-muted"}>{badge}</span></span>
                <span className="block text-xs text-muted">{channel.note}{detected?.status === "live" && detected.title ? ` · ${detected.title}` : ""}</span>
                {channel.restriction ? <span className="block text-[11px] text-muted">{channel.restriction}</span> : null}
              </button>;
            })}
          </div>
        </div>;
      })}
      {!filterTvChannels(TV_CHANNELS, tvQuery).length ? <p className="mt-2 text-sm text-muted">No channel matches “{tvQuery}”.</p> : null}
      {tvFallback ? <div className="mt-3">
        <p className="text-xs"><a className="font-bold text-navy underline" target="_blank" rel="noreferrer" href={tvFallback.liveUrl}>▶ Open {tvFallback.name} live on YouTube if unavailable here</a></p>
        <div className="mt-2 aspect-video w-full overflow-hidden rounded-xl bg-black">
          <iframe key={tvFallback.name} className="h-full w-full" title={`${tvFallback.name} live TV`} loading="lazy"
            src={tvLiveEmbedUrl(tvFallback)}
            referrerPolicy="strict-origin-when-cross-origin"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
        </div>
      </div> : null}
    </div> : null}
  </section>;
}
