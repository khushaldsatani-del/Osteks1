// The stored 3D models of STEP files: saving, loading, every way it can go
// wrong, the 30 days, and a file uploaded again.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { canRetry, loadStepModel, modelExpiry, newModelId, packModel, saveStepModel, unpackModel } from "../src/components/OfferBuilder/state/stepModelStore.js";
import { isSameStep, pickStepTarget, stepSummary } from "../src/components/OfferBuilder/state/stepParts.js";
import { emptyKtlPart, initialState, reducer } from "../src/components/OfferBuilder/state/offerState.js";
import en from "../src/i18n/translations/offerBuilder.en.js";
import de from "../src/i18n/translations/offerBuilder.de.js";

const MODEL = { part_name: "ZZTEST", bodies: [{ mesh: { positions: [0, 0, 0], indices: [0, 0, 0], faces: [] } }] };
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// answers in turn; an Error is a lost connection
const answers = (...list) => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    const next = list.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return calls;
};
const failed = (status, error) => new Response(JSON.stringify(error ? { error } : { detail: "Not Found" }), { status });
const waits = [];
const noWait = async (ms) => void waits.push(ms);
const code = (expected) => (error) => error.code === expected;

test("ids are 32 hex characters and never the same", () => {
  const ids = Array.from({ length: 200 }, newModelId);
  assert.ok(ids.every((id) => /^[0-9a-f]{32}$/.test(id)));
  assert.equal(new Set(ids).size, 200);
});

test("a model comes back exactly as it was packed", async () => {
  assert.deepEqual(await unpackModel(await packModel(MODEL)), MODEL);
});

test("damaged models are refused: not gzip, cut off, no 3D data inside", async () => {
  const packed = await packModel(MODEL);
  await assert.rejects(unpackModel(new Blob(["hello"])), code("damaged"));
  await assert.rejects(unpackModel(packed.slice(0, packed.size - 12)), code("damaged"));
  await assert.rejects(unpackModel(await packModel({ bodies: [] })), code("damaged"));
  await assert.rejects(unpackModel(await packModel({ bodies: [{}] })), code("damaged"));
  await assert.rejects(unpackModel(await packModel(null)), code("damaged"));
});

test("saving gets over a lost connection and a storage hiccup, with the same id", async () => {
  const calls = answers(new TypeError("offline"), failed(502, "storage"), new Response("{}"));
  await saveStepModel("http://x", "a".repeat(32), MODEL, noWait);
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map((c) => c.url)).size, 1);
  assert.equal(calls[0].options.method, "PUT");
});

test("saving gives up after three tries", async () => {
  const calls = answers(new TypeError(), new TypeError(), new TypeError(), new Response("{}"));
  await assert.rejects(saveStepModel("", "a", MODEL, noWait), code("network"));
  assert.equal(calls.length, 3);
});

test("what cannot get better is not tried again", async () => {
  for (const [status, sent, expected] of [
    [413, "too_big", "too_big"],
    [413, null, "too_big"],
    [422, "damaged", "damaged"],
    [503, "unavailable", "unavailable"],
    [404, "not_found", "not_found"],
    [410, "expired", "expired"],
    [404, null, "unavailable"], // an older server without these addresses
  ]) {
    const calls = answers(failed(status, sent));
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(loadStepModel("", "a", noWait), code(expected));
    assert.equal(calls.length, 1);
  }
});

test("loading: a gateway error is retried, then the model is there", async () => {
  answers(new Response("<html>", { status: 503 }), new Response(await packModel(MODEL)));
  assert.deepEqual(await loadStepModel("", "a", noWait), MODEL);
});

test("every error code has a text in both languages", () => {
  for (const lang of [en, de]) {
    const { err } = lang.step.model;
    for (const c of ["network", "storage", "unavailable", "too_big", "damaged", "unsupported", "not_found", "expired", "viewer"]) assert.ok(err[c], c);
  }
  assert.deepEqual(Object.keys(en.step.model), Object.keys(de.step.model));
  assert.equal(canRetry("network"), true);
  assert.equal(canRetry("expired"), false);
});

test("a model is kept 30 days; parts without one have no date", () => {
  const until = modelExpiry({ modelId: "a", modelAt: "2026-12-22T10:00:00.000Z" });
  assert.equal(until.toISOString(), "2027-01-21T10:00:00.000Z");
  assert.equal(modelExpiry({}), null);
  assert.equal(modelExpiry(null), null);
  assert.equal(modelExpiry({ modelId: "a", modelAt: "rubbish" }), null);
});

const answer = (surface, volume) => ({ is_solid: true, total: { surface_mm2: surface, volume_mm3: volume, thickness_map: { value: 2, verdict: "sure" } } });
const stepOf = (name, id, surface = 10600, volume = 10000) => ({ ...stepSummary(answer(surface, volume), name), modelId: id, modelAt: "2026-12-22T10:00:00.000Z" });

test("the same file again goes back into its own part, a new revision does not", () => {
  const having = { ...emptyKtlPart(), step: stepOf("a.stp", "old") };
  const empty = emptyKtlPart();
  const parts = [having, empty];
  assert.deepEqual(pickStepTarget({ parts, openId: empty.id, fileName: "a.stp", step: stepOf("a.stp", "new") }), { id: having.id, rule: "sameFile" });
  assert.equal(pickStepTarget({ parts, openId: empty.id, fileName: "a.stp", step: stepOf("a.stp", "new", 12000) }).rule, "openPart");
  assert.equal(isSameStep(undefined, undefined), false);
});

test("with a new drawing beside it, the file goes to that drawing", () => {
  const having = { ...emptyKtlPart(), step: stepOf("a.stp", "old") };
  const drawing = emptyKtlPart();
  const pick = pickStepTarget({ parts: [having, drawing], openId: having.id, fileName: "a.stp", step: stepOf("a.stp", "new"), batchSourceIds: [drawing.id], stepCount: 1 });
  assert.deepEqual(pick, { id: drawing.id, rule: "onePair" });
});

test("restoring the 3D model keeps every typed value, in both offers", () => {
  let state = initialState();
  const id = state.offers.ktl.parts[0].id;
  state = reducer(state, { type: "applyStep", process: "ktl", id, step: stepOf("a.stp", "old") });
  state = reducer(state, { type: "syncTwins" });
  state = reducer(state, { type: "part", id, changes: { weightG: "250" } });
  const twin = state.offers.pulver.parts[0].id;
  state = reducer(state, { type: "part", id: twin, changes: { weightG: "260" } });
  state = reducer(state, { type: "stepModel", step: stepOf("a.stp", "new") });
  state = reducer(state, { type: "syncTwins" });
  for (const [key, weight] of [["ktl", "250"], ["pulver", "260"]]) {
    const { parts } = state.offers[key];
    assert.equal(parts.length, 1);
    assert.equal(parts[0].weightG, weight);
    assert.equal(parts[0].step.modelId, "new");
  }
});
