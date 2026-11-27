import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "../app/scoring/judge.js";

const report = (...relative) => ({
  status: "ok",
  accuracy: 50,
  words: [{ text: "mot", score: 50, phonemes: relative.map((r) => (r === null ? { status: "skipped", relative: 0 } : { status: "wrong", relative: r })) }],
});
const statuses = (r) => r.words[0].phonemes.map((p) => p.status);

test("the reference judged against itself scores 100", () => {
  const ref = report(100, 85, 20);
  const out = judge(ref, ref);
  assert.deepEqual(out.judged, { score: 100, full: 2, total: 2, unjudged: 1, withReference: true });
  assert.deepEqual(statuses(out), ["correct", "correct", "unjudged"]);
});

test("a sound clearly beaten by another loses points in proportion", () => {
  const out = judge(report(100, 35, 56), report(100, 100, 100));
  assert.deepEqual(statuses(out), ["correct", "wrong", "close"]);
  assert.equal(out.judged.score, Math.round((100 + 50 + 80) / 3));
  assert.equal(out.accuracy, 50, "the engine's own accuracy is kept");
});

test("a nearly perfect take is not rounded up to 100", () => {
  const sounds = Array(200).fill(100);
  sounds[0] = 69;
  assert.equal(judge(report(...sounds), report(...Array(200).fill(100))).judged.score, 99);
});

test("skipped optional sounds are left out", () => {
  assert.equal(judge(report(100, null), report(100, 100)).judged.total, 1);
  assert.equal(judge(report(100, 100), report(100, null)).judged.unjudged, 1);
});

test("without a reference every sound is judged", () => {
  const out = judge(report(100, 0), null);
  assert.deepEqual(out.judged, { score: 50, full: 1, total: 2, unjudged: 0, withReference: false });
});

test("nothing judgeable gives no score; rejected audio passes through", () => {
  assert.equal(judge(report(100), report(10)).judged.score, null);
  const quiet = { status: "too_quiet", words: [] };
  assert.equal(judge(quiet, null), quiet);
});

test("a report from an old scorer is refused", () => {
  assert.throws(() => judge({ status: "ok", words: [{ phonemes: [{ status: "correct" }] }] }, null), /out of date/);
});
