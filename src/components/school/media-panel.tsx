import { useMemo, useState } from "react";
import { FULL_PLAY_TOP_TRACKS, MEDIA_VIDEOS, MUSIC_CATEGORIES, TV_CHANNELS, categoryEmbedUrl, filterCategories, filterTracks, nextQueueIndex, playlistEmbedUrl, tvLiveEmbedUrl, youtubeEmbedUrl, youtubeIdFromUrl } from "@/lib/school/media";
import type { MusicTrack } from "@/lib/school/music";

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
  function setTab(next: MediaTab) { setPlayingId(""); setPlaylist(""); setPlayingLabel(""); setAudioOnly(false); setInnerTab(next); onTabChange?.(next); }
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [playingId, setPlayingId] = useState("");
  const [playingLabel, setPlayingLabel] = useState("");
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [audioOnly, setAudioOnly] = useState(false);
  const [playlist, setPlaylist] = useState("");
  const [categoryQuery, setCategoryQuery] = useState("");
  const shown = useMemo(() => filterTracks(queue, query), [queue, query]);
  const current = queue[Math.min(index, queue.length - 1)];

  function playTrack(track: MusicTrack) {
    const id = youtubeIdFromUrl(track.url);
    setIndex(Math.max(0, queue.indexOf(track)));
    setPlaylist(""); if (id) { setPlayingId(id); setPlayingLabel(track.title); }
    else { setPlayingId(""); setPlayingLabel(track.title); }
  }
  function step(direction: 1 | -1) {
    const next = nextQueueIndex(index, queue.length, direction);
    setIndex(next);
    const track = queue[next];
    if (track) playTrack(track);
  }
  function playPasted() {
    const id = youtubeIdFromUrl(paste);
    if (!id) { setPasteError("Paste a YouTube video link — it will play in full here."); return; }
    setPasteError(""); setPlayingId(id); setPlayingLabel("Your YouTube video");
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

    {tab !== "tv" && ((playingId && !playingId.startsWith("live:")) || playlist) ? <div className="mt-3">
      <p className="mb-1 truncate text-xs font-semibold text-muted">▶ {playingLabel} · plays in full</p>
      <button type="button" className="mb-2 min-h-11 rounded-full border border-line px-4 text-sm font-bold" onClick={() => setAudioOnly(!audioOnly)}>
        {audioOnly ? "🎬 Show video" : "🎧 Audio only (no video)"}
      </button>
      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
        <iframe key={playlist || playingId} className="h-full w-full" src={playlist.startsWith("cat:") ? categoryEmbedUrl(MUSIC_CATEGORIES.find((c) => `cat:${c.name}` === playlist) || MUSIC_CATEGORIES[0]!) : playlist ? playlistEmbedUrl(playlist) : youtubeEmbedUrl(playingId)} title={playingLabel}
          loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
        {audioOnly ? <div className="absolute inset-0 flex items-center justify-center bg-navy text-center text-white"><p className="px-4 text-sm font-bold">🎧 Audio only<br/><span className="text-xs font-normal">Music keeps playing — video hidden to save data. Tap Show video for controls.</span></p></div> : null}
      </div>
    </div> : null}

    {tab === "music" ? <div className="mt-3">
      <label className="mb-2 block text-xs font-semibold text-navy">Search categories
        <input className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm" value={categoryQuery} onChange={(e) => setCategoryQuery(e.target.value)} placeholder="Bongo, Reggae, Wakadinali, Gospel…" />
      </label>
      <div className="mb-3 grid max-h-72 gap-2 overflow-y-auto sm:grid-cols-2">
        {filterCategories(MUSIC_CATEGORIES, categoryQuery).map((cat) => <button key={cat.name} type="button" className="min-h-11 rounded-xl border border-line bg-card px-3 py-2 text-left"
          onClick={() => { setPlaylist(`cat:${cat.name}`); setPlayingId(""); setPlayingLabel(cat.name); }}>
          <span className="block text-sm font-bold text-navy">{cat.name}</span>
          <span className="block text-xs text-muted">{cat.note} · uncountable, auto-updating</span>
        </button>)}
      </div>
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
          className="min-h-11 rounded-xl border border-line bg-card px-3 py-2 text-left"
          onClick={() => { setPlayingId(video.youtubeId); setPlayingLabel(video.title); }}>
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
      <p className="text-xs text-muted">Free live TV inside the website. Tap a channel — it plays here, no new site. (Citizen TV live is now paid members-only on YouTube, so it is not listed. Some Kenyan channels only allow viewers in Kenya — if a channel says unavailable, tap Open live on YouTube.)</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {TV_CHANNELS.map((channel) => <button key={channel.youtubeChannelId} type="button"
          className="min-h-11 rounded-xl border border-line bg-card px-3 py-2 text-left"
          onClick={() => { setPlayingId(`live:${channel.youtubeChannelId}`); setPlayingLabel(`${channel.name} — LIVE`); }}>
          <span className="block text-sm font-bold text-navy">📺 {channel.name} <span className="text-bad">● LIVE</span></span>
          <span className="block text-xs text-muted">{channel.note}</span>
        </button>)}
      </div>
      {playingId.startsWith("live:") ? <p className="mt-2 text-xs"><a className="font-bold text-navy underline" target="_blank" rel="noreferrer" href={(TV_CHANNELS.find((c) => `live:${c.youtubeChannelId}` === playingId) || TV_CHANNELS[0]!).liveUrl}>▶ Open live on YouTube if unavailable here</a></p> : null}
      {playingId.startsWith("live:") ? <div className="mt-3 aspect-video w-full overflow-hidden rounded-xl bg-black">
        <iframe key={playingId} className="h-full w-full" title={playingLabel} loading="lazy"
          src={tvLiveEmbedUrl(TV_CHANNELS.find((c) => `live:${c.youtubeChannelId}` === playingId) || TV_CHANNELS[0]!)}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      </div> : null}
    </div> : null}
  </section>;
}
