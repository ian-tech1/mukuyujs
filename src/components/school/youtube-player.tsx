import { useEffect, useRef, useState } from "react";
import {
  formatDuration, isDeadYoutubeError, nextPlayableIndex, type YoutubeSong,
} from "@/lib/school/youtube-advanced";

/**
 * ONE persistent, visible YouTube IFrame Player for the whole portal
 * (BRITECH technique, Ian 2026-12-28). Mounted once in the app shell
 * (__root), outside tab routing, so music survives tab switches and never
 * restarts because a page component remounted. Custom controls, queue with
 * autoplay-next on ENDED, unavailable videos (100/101/150) skipped and
 * remembered for the session, Media Session lock-screen controls, keyboard
 * shortcuts, remembered volume. Audio-only is an honest cover over the
 * visible player (never 1x1/off-screen) with Play always reachable.
 */

type YtPlayer = {
  loadVideoById: (id: string) => void;
  loadPlaylist: (opts: { list: string; listType: string; index?: number }) => void;
  playVideo: () => void; pauseVideo: () => void; stopVideo: () => void;
  nextVideo: () => void; previousVideo: () => void;
  setVolume: (v: number) => void; getVolume: () => number;
  destroy: () => void;
};
type YtApi = {
  Player: new (el: HTMLElement, opts: Record<string, unknown>) => YtPlayer;
  PlayerState: { ENDED: number; PLAYING: number; PAUSED: number };
};
declare global {
  interface Window { YT?: YtApi; onYouTubeIframeAPIReady?: () => void }
}

type Command =
  | { kind: "queue"; songs: YoutubeSong[]; index: number; label: string }
  | { kind: "playlist"; playlistId: string; label: string }
  // Live TV in the SAME persistent player: queue = detected live channels,
  // prev/next = channel, errors skip to next channel, no audio-only.
  | { kind: "tv"; songs: YoutubeSong[]; index: number; label: string;
      onUnavailable?: (channelName: string) => void }
  | { kind: "stop" };

let listener: ((cmd: Command) => void) | null = null;
let pending: Command | null = null;

export function playYoutubeQueue(songs: YoutubeSong[], index: number, label: string): void {
  const cmd: Command = { kind: "queue", songs, index, label };
  if (listener) listener(cmd); else pending = cmd;
}
/** Play detected live TV channels; onUnavailable fires if every channel
 *  errors (100/101/150) so the panel can fall back to live_stream embed. */
export function playYoutubeTv(
  channels: YoutubeSong[], index: number, onUnavailable?: (channelName: string) => void,
): void {
  const cmd: Command = { kind: "tv", songs: channels, index,
    label: channels[index]?.channel || "Live TV", onUnavailable };
  if (listener) listener(cmd); else pending = cmd;
}
export function playYoutubePlaylist(playlistId: string, label: string): void {
  const cmd: Command = { kind: "playlist", playlistId, label };
  if (listener) listener(cmd); else pending = cmd;
}
/** Switching to TV / radio / another tab calls this: no overlapping audio. */
export function stopYoutubePlayback(): void {
  if (listener) listener({ kind: "stop" }); else pending = null;
}

const DEAD_KEY = "mukuyu-yt-dead-v1";
export const AUDIO_ONLY_KEY = "mukuyu-yt-audio-only-v1";
// Shared audio-only store (Ian 2026-12-28 live gap: toggle not found).
// Player AND dock render the same toggle from this one store, persisted
// per device, so it is visible before/without playback.
let audioOnlyValue = false;
try { audioOnlyValue = localStorage.getItem(AUDIO_ONLY_KEY) === "1"; } catch { /* private mode */ }
const audioOnlyListeners = new Set<(v: boolean) => void>();
export function getAudioOnly(): boolean { return audioOnlyValue; }
export function setAudioOnly(v: boolean): void {
  audioOnlyValue = v;
  try { localStorage.setItem(AUDIO_ONLY_KEY, v ? "1" : "0"); } catch { /* optional */ }
  audioOnlyListeners.forEach((fn) => fn(v));
}
export function useAudioOnly(): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(audioOnlyValue);
  useEffect(() => {
    setV(audioOnlyValue);
    audioOnlyListeners.add(setV);
    return () => { audioOnlyListeners.delete(setV); };
  }, []);
  return [v, setAudioOnly];
}
/** Always-visible toggle for dock + player. Play stays reachable. */
export function AudioOnlyToggle({ className = "" }: { className?: string }) {
  const [audioOnly, set] = useAudioOnly();
  return <button type="button" aria-pressed={audioOnly} data-audio-only-toggle
    aria-label={audioOnly ? "Show video" : "Audio only: hide video, keep music playing"}
    title="Audio only hides the video picture; YouTube still streams it"
    className={`min-h-11 rounded-full px-4 text-xs font-bold ${audioOnly ? "bg-navy text-white" : "border border-line text-navy"} ${className}`}
    onClick={() => set(!audioOnly)}>
    {audioOnly ? "🎬 Show video" : "🎧 Audio only"}
  </button>;
}
const VOLUME_KEY = "mukuyu-yt-volume-v1";

function loadDead(): Set<string> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(DEAD_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : []);
  } catch { return new Set(); }
}

export function YoutubePlayerHost() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YtPlayer | null>(null);
  const apiReady = useRef<Promise<YtApi> | null>(null);
  const [active, setActive] = useState(false);
  const [label, setLabel] = useState("");
  const [playing, setPlaying] = useState(false);
  const [audioOnly] = useAudioOnly();
  const [isTv, setIsTv] = useState(false);
  const [volume, setVolume] = useState(80);
  const stateRef = useRef({ queue: [] as YoutubeSong[], index: 0, playlist: false,
    tv: false, onUnavailable: undefined as ((n: string) => void) | undefined,
    dead: new Set<string>() });

  function ensureApi(): Promise<YtApi> {
    apiReady.current ??= new Promise<YtApi>((resolve) => {
      if (window.YT?.Player) { resolve(window.YT); return; }
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(window.YT!); };
      if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
        const script = document.createElement("script");
        script.src = "https://www.youtube.com/iframe_api";
        document.head.appendChild(script);
      }
    });
    return apiReady.current;
  }

  function rememberDead(videoId: string) {
    stateRef.current.dead.add(videoId);
    try { sessionStorage.setItem(DEAD_KEY, JSON.stringify([...stateRef.current.dead])); } catch { /* session only */ }
  }

  function step(direction: 1 | -1) {
    const s = stateRef.current;
    if (s.playlist) {
      if (direction === 1) playerRef.current?.nextVideo(); else playerRef.current?.previousVideo();
      return;
    }
    const next = nextPlayableIndex(s.queue, s.index, direction, s.dead);
    if (next < 0) {
      setPlaying(false);
      if (s.tv) { // every live channel unavailable here: panel fallback
        const name = s.queue[s.index]?.channel || "Live TV";
        playerRef.current?.stopVideo(); setActive(false);
        s.onUnavailable?.(name);
      }
      return;
    }
    s.index = next;
    const song = s.queue[next]!;
    setLabel(song.title);
    playerRef.current?.loadVideoById(song.videoId);
    syncMediaSession(song);
  }

  function syncMediaSession(song?: YoutubeSong) {
    try {
      if (!("mediaSession" in navigator)) return;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: song?.title || label || "Mukuyu Music",
        artist: song?.channel || "Mukuyu Junior School",
        ...(song?.thumbnail ? { artwork: [{ src: song.thumbnail }] } : {}),
      });
      navigator.mediaSession.setActionHandler("play", () => playerRef.current?.playVideo());
      navigator.mediaSession.setActionHandler("pause", () => playerRef.current?.pauseVideo());
      navigator.mediaSession.setActionHandler("nexttrack", () => step(1));
      navigator.mediaSession.setActionHandler("previoustrack", () => step(-1));
    } catch { /* Media Session is a bonus, never a blocker */ }
  }

  async function run(cmd: Command) {
    if (cmd.kind === "stop") {
      playerRef.current?.stopVideo();
      stateRef.current.tv = false; setIsTv(false);
      setActive(false); setPlaying(false);
      return;
    }
    setIsTv(cmd.kind === "tv"); // TV is picture: cover never hides TV (preference kept for music)
    setActive(true);
    setLabel(cmd.label);
    const s = stateRef.current;
    s.dead = loadDead();
    s.tv = cmd.kind === "tv";
    s.onUnavailable = cmd.kind === "tv" ? cmd.onUnavailable : undefined;
    if (cmd.kind === "queue" || cmd.kind === "tv") {
      s.queue = cmd.songs; s.playlist = false;
      s.index = Math.max(0, Math.min(cmd.index, cmd.songs.length - 1));
      if (s.dead.has(s.queue[s.index]?.videoId || "")) {
        const next = nextPlayableIndex(s.queue, s.index, 1, s.dead);
        if (next >= 0) s.index = next;
      }
    } else {
      s.queue = []; s.playlist = true;
    }
    const yt = await ensureApi();
    // Host renders the mount div only while active; wait a frame for it.
    await new Promise((r) => requestAnimationFrame(r));
    const first = cmd.kind === "queue" || cmd.kind === "tv" ? s.queue[s.index] : undefined;
    if (!playerRef.current && mountRef.current) {
      playerRef.current = new yt.Player(mountRef.current, {
        videoId: first?.videoId,
        playerVars: { playsinline: 1, rel: 0, autoplay: 1 },
        events: {
          onReady: (e: { target: YtPlayer }) => {
            const saved = Number(localStorage.getItem(VOLUME_KEY) ?? NaN);
            const vol = Number.isFinite(saved) ? Math.max(0, Math.min(100, saved)) : 80;
            setVolume(vol); e.target.setVolume(vol);
            if (cmd.kind === "playlist") e.target.loadPlaylist({ list: cmd.playlistId, listType: "playlist" });
            else e.target.playVideo();
          },
          onStateChange: (e: { data: number }) => {
            setPlaying(e.data === yt.PlayerState.PLAYING);
            // Autoplay-next: queue/TV (live ended -> next channel);
            // playlist mode advances itself.
            if (e.data === yt.PlayerState.ENDED && !stateRef.current.playlist) step(1);
          },
          onError: (e: { data: number }) => {
            if (!isDeadYoutubeError(e.data)) return;
            const current = stateRef.current.queue[stateRef.current.index];
            // Live IDs change: don't session-blacklist TV, just skip channel.
            if (current && !stateRef.current.tv) rememberDead(current.videoId);
            if (stateRef.current.tv && current) stateRef.current.dead.add(current.videoId);
            step(1); // skip unavailable, never sit on a dead video/channel
          },
        },
      });
    } else if (playerRef.current) {
      if (cmd.kind === "playlist") playerRef.current.loadPlaylist({ list: cmd.playlistId, listType: "playlist" });
      else if (first) playerRef.current.loadVideoById(first.videoId);
    }
    if (first) { setLabel(first.title); syncMediaSession(first); }
  }

  useEffect(() => {
    listener = (cmd) => { void run(cmd); };
    if (pending) { const cmd = pending; pending = null; void run(cmd); }
    const onKey = (event: KeyboardEvent) => {
      if (!playerRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      const key = event.key.toLowerCase();
      if (key === "k" || (key === " " && target?.tagName !== "BUTTON")) {
        event.preventDefault();
        if (playing) playerRef.current.pauseVideo(); else playerRef.current.playVideo();
      } else if (key === "n") step(1);
      else if (key === "p") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => { listener = null; window.removeEventListener("keydown", onKey); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const current = stateRef.current.queue[stateRef.current.index];

  // Always mounted (hidden while idle) so the single player instance and
  // its iframe survive stop/start and every tab switch.
  return <aside aria-label="Now playing" aria-hidden={!active || undefined}
    className={`${active ? "" : "hidden "}fixed bottom-3 left-3 z-50 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-line bg-card shadow-2xl`}>
    <div className="relative aspect-video w-full bg-black">
      <div ref={mountRef} className="h-full w-full [&>iframe]:h-full [&>iframe]:w-full" />
      {audioOnly && !isTv ? <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-navy px-4 text-center text-white">
        <p className="text-sm font-bold">🎧 Audio only</p>
        <p className="line-clamp-2 text-xs">{label}</p>
        <button type="button" className="min-h-11 rounded-full bg-white px-5 text-sm font-bold text-navy"
          onClick={() => (playing ? playerRef.current?.pauseVideo() : playerRef.current?.playVideo())}>
          {playing ? "⏸ Pause" : "▶ Play"}
        </button>
        <p className="text-[11px] opacity-80">Video hidden; YouTube still streams it (not true audio-only data saving) — tap 🎬 Show video for the picture.</p>
      </div> : null}
    </div>
    <div className="flex items-center gap-1 px-2 py-2">
      <button type="button" aria-label={isTv ? "Previous channel (P)" : "Previous song (P)"} className="min-h-11 rounded-full border border-line px-3 text-sm font-bold" onClick={() => step(-1)}>⏮</button>
      <button type="button" aria-label={playing ? "Pause (K)" : "Play (K)"}
        className="min-h-11 flex-1 rounded-full bg-navy px-3 text-sm font-bold text-white"
        onClick={() => (playing ? playerRef.current?.pauseVideo() : playerRef.current?.playVideo())}>
        {playing ? "⏸ Pause" : "▶ Play"}
      </button>
      <button type="button" aria-label={isTv ? "Next channel (N)" : "Next song (N)"} className="min-h-11 rounded-full border border-line px-3 text-sm font-bold" onClick={() => step(1)}>⏭</button>
{isTv ? <span className="px-2 text-xs font-bold text-bad">● LIVE</span> : <AudioOnlyToggle />}
      <button type="button" aria-label="Stop and close player" className="min-h-11 rounded-full border border-line px-3 text-sm font-bold"
        onClick={() => { playerRef.current?.stopVideo(); setActive(false); setPlaying(false); setIsTv(false); }}>✕</button>
    </div>
    <div className="flex items-center gap-2 px-3 pb-2">
      <p className="min-w-0 flex-1 truncate text-xs font-semibold text-navy">
{isTv ? `📺 ${current?.channel || label} · LIVE` :
          <>{label}{current?.durationSeconds ? ` · ${formatDuration(current.durationSeconds)}` : ""} · plays in full</>}
      </p>
      <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted">Vol
        <input aria-label="YouTube volume" type="range" min="0" max="100" step="5" value={volume}
          onChange={(e) => {
            const vol = Number(e.target.value);
            setVolume(vol); playerRef.current?.setVolume(vol);
            try { localStorage.setItem(VOLUME_KEY, String(vol)); } catch { /* optional */ }
          }} />
      </label>
    </div>
  </aside>;
}
