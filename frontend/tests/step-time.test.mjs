// The STEP progress card's time estimate: a big file says up front how
// long it takes, and the bar follows that time without ever claiming done.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STEP_PARALLEL, batchSecondsLeft, durationText, isLargeStep, rangeText, sizeText, stepEstimate, towards } from "../src/components/Upload/stepTime.js";

const MB = 1024 * 1024;

test("a small file is read directly and quickly, a large one adds the worker start", () => {
  const small = stepEstimate(2 * MB);
  assert.ok(small.total < 10);
  assert.equal(isLargeStep(20 * MB), false);
  const large = stepEstimate(150 * MB);
  assert.equal(isLargeStep(150 * MB), true);
  // upload + 30 s worker start + reading
  assert.ok(large.total > large.reading + 30);
  assert.ok(large.total > 6 * 60 && large.total < 8 * 60);
});

test("times are said in minutes, a range for the large-file note", () => {
  assert.deepEqual(durationText(20), { key: "underMinute", vars: {} });
  assert.deepEqual(durationText(150), { key: "minutes", vars: { n: 3 } });
  assert.deepEqual(rangeText(30), { key: "underMinute", vars: {} });
  assert.deepEqual(rangeText(400), { key: "minuteRange", vars: { low: 5, high: 10 } });
  // never "3–3 min"
  const { low, high } = rangeText(70).vars;
  assert.ok(high > low);
});

test("sizes are shown like the file list does", () => {
  assert.equal(sizeText(79.6 * MB), "79.6 MB");
  assert.equal(sizeText(300 * 1024), "300 KB");
});

test("the bar moves steadily to its mark, then only creeps and stays below 97 %", () => {
  assert.equal(towards(0, 100, 25, 90), 25);
  assert.equal(towards(50, 100, 25, 90), 57.5);
  assert.equal(towards(100, 100, 25, 90), 90);
  const later = towards(300, 100, 25, 90);
  assert.ok(later > 90 && later < 97);
  assert.ok(towards(10_000, 100, 25, 90) <= 97);
});

test("several big files share the worker lanes, small ones queue on the main server", () => {
  assert.equal(STEP_PARALLEL, 3);
  const big = (left) => ({ left, large: true });
  const small = (left) => ({ left, large: false });
  // three big files at once: as long as the slowest
  assert.equal(batchSecondsLeft([big(300), big(200), big(100)]), 300);
  // a fourth waits for the first free lane (the 100 s one)
  assert.equal(batchSecondsLeft([big(300), big(200), big(100), big(250)]), 350);
  // small files one after another, next to the big ones
  assert.equal(batchSecondsLeft([big(100), small(40), small(80)]), 120);
  assert.equal(batchSecondsLeft([]), 0);
});
