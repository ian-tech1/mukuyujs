import assert from "node:assert/strict";
import test from "node:test";
import {
  filterPlayableSongs, formatDuration, isDeadYoutubeError,
  nextPlayableIndex, parseIso8601Duration,
} from "./youtube-advanced.ts";
import { isChunkLoadError, reloadOnceForChunkFailure } from "../chunk-reload.ts";

const item = (over: Record<string, unknown> = {}) => ({
  id: "abc123",
  snippet: { title: "Song — Artist", channelTitle: "Artist" },
  contentDetails: { duration: "PT3M45S" },
  status: { embeddable: true, privacyStatus: "public" },
  ...over,
});

test("duration parsing", () => {
  assert.equal(parseIso8601Duration("PT3M45S"), 225);
  assert.equal(parseIso8601Duration("PT1H2M3S"), 3723);
  assert.equal(parseIso8601Duration("P1DT2H"), 93600);
  assert.equal(parseIso8601Duration("nope"), 0);
  assert.equal(formatDuration(225), "3:45");
});

test("only full-playable songs survive filtering", () => {
  const songs = filterPlayableSongs([
    item(),
    item({ id: "short", contentDetails: { duration: "PT45S" } }),
    item({ id: "noembed", status: { embeddable: false, privacyStatus: "public" } }),
    item({ id: "age", contentDetails: { duration: "PT4M", contentRating: { ytRating: "ytAgeRestricted" } } }),
    item({ id: "geo", regionRestriction: { blocked: ["KE", "UG"] } }),
    item({ id: "abc123" }), // duplicate
    item({ id: "karaoke", snippet: { title: "Song Karaoke Version", channelTitle: "X" } }),
  ]);
  assert.deepEqual(songs.map((s) => s.videoId), ["abc123"]);
});

test("dead errors and queue skipping", () => {
  assert.ok(isDeadYoutubeError(100) && isDeadYoutubeError(101) && isDeadYoutubeError(150));
  assert.ok(!isDeadYoutubeError(2));
  const queue = ["a", "b", "c"].map((videoId) => ({ videoId, title: videoId, channel: "x", durationSeconds: 200 }));
  assert.equal(nextPlayableIndex(queue, 0, 1, new Set(["b"])), 2);
  assert.equal(nextPlayableIndex(queue, 2, 1, new Set()), 0);
  assert.equal(nextPlayableIndex(queue, 0, 1, new Set(["a", "b", "c"])), -1);
});

test("chunk reload guard fires once only", () => {
  assert.ok(isChunkLoadError("Failed to fetch dynamically imported module: /assets/x.js"));
  assert.ok(!isChunkLoadError("Network request failed"));
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  let reloads = 0;
  assert.ok(reloadOnceForChunkFailure(storage, () => { reloads += 1; }));
  assert.ok(!reloadOnceForChunkFailure(storage, () => { reloads += 1; }));
  assert.equal(reloads, 1);
});

import { judgeLiveVideo, liveSearchVideoIds, tvQuotaUnitsPerRefresh } from "./youtube-advanced.ts";

test("live TV detection judging + quota", () => {
  assert.deepEqual(liveSearchVideoIds([{ id: { videoId: "live1" } }, { id: {} }, { id: { videoId: "live1" } }]), ["live1"]);
  const live = judgeLiveVideo("K24 TV", "UCx", {
    id: "live1", snippet: { title: "K24 Live", liveBroadcastContent: "live" },
    status: { embeddable: true, privacyStatus: "public" }, contentDetails: {},
  });
  assert.equal(live.status, "live"); assert.equal(live.videoId, "live1");
  assert.equal(judgeLiveVideo("KTN", "UCy", {
    id: "v", snippet: { liveBroadcastContent: "live" },
    status: { embeddable: false, privacyStatus: "public" },
  }).reason, "not-embeddable");
  assert.equal(judgeLiveVideo("NTV", "UCz", {
    id: "v", snippet: { liveBroadcastContent: "live" },
    status: { embeddable: true, privacyStatus: "public" },
    contentDetails: { regionRestriction: { blocked: ["KE"] } },
  }).reason, "ke-blocked");
  assert.equal(judgeLiveVideo("KBC", "UCw", {
    id: "v", snippet: { liveBroadcastContent: "none" },
    status: { embeddable: true, privacyStatus: "public" },
  }).status, "not-live");
  assert.equal(tvQuotaUnitsPerRefresh(8), 801); // 8 detect channels
  assert.ok(tvQuotaUnitsPerRefresh(8) * 4 + 60 < 10000); // 6h cache + music
});
