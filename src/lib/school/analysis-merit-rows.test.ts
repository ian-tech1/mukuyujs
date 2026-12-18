import assert from "node:assert/strict";
import test from "node:test";
import { analysisRankingScore, firstRankByScore, rankMeritRows, selectMeritExportRows, totalMarksForMode } from "./analysis-merit-rows.ts";

test("merit ranking keeps every roster learner and places unscored learners after scored learners", () => {
  const roster = [
    { id: "unscored-first", mean: null },
    { id: "middle", mean: 72 },
    { id: "unscored-second", mean: null },
    { id: "top", mean: 91 },
  ];

  const ranked = rankMeritRows(roster, (row) => row.mean);
  assert.deepEqual(ranked.map((row) => row.id), ["top", "middle", "unscored-first", "unscored-second"]);
  assert.equal(ranked.length, roster.length);
  assert.deepEqual(new Set(ranked.map((row) => row.id)), new Set(roster.map((row) => row.id)));
});

test("export roster includes wholly unmarked learners by default and excludes them only on request", () => {
  const roster = [
    { id: "scored", avgMean: 72 },
    { id: "unmarked", avgMean: null },
  ];

  assert.deepEqual(selectMeritExportRows(roster).map((row) => row.id), ["scored", "unmarked"]);
  assert.deepEqual(selectMeritExportRows(roster, false).map((row) => row.id), ["scored"]);
});

test("rank index shares the first position for ties and omits unscored rows", () => {
  const rows = [{ score: 92 }, { score: 80 }, { score: 80 }, { score: null }];
  assert.deepEqual([...firstRankByScore(rows, (row) => row.score)], [[92, 1], [80, 2]]);
});

test("Total Marks follows the selected mode and is distinct from total points", () => {
  const row = { avgTotal: 587.5, totals: { cat1: 560 }, totalPoints: 27 };

  assert.equal(totalMarksForMode(row, "avg"), 587.5);
  assert.equal(totalMarksForMode(row, "cat1"), 560);
  assert.equal(totalMarksForMode(row, "missing"), null);
});

test("Analysis ranking can use total marks by default or total subject points", () => {
  const row = { avgTotal: 187, totals: { cat1: 180 }, totalPoints: 14 };
  assert.equal(analysisRankingScore(row, "avg", "marks"), 187);
  assert.equal(analysisRankingScore(row, "cat1", "marks"), 180);
  assert.equal(analysisRankingScore(row, "avg", "points"), 14);
});
