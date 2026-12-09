// STEP (3D) files in the offer: which values they fill, which part they
// join, and that a drawing never overwrites the exact geometry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyKtlPart, emptyPulverPart, initialState, reducer } from "../src/components/OfferBuilder/state/offerState.js";
import { drawingMismatches, fileKeys, pickStepTarget, stepFill, stepSummary, stepTagged, withStep, withoutStepFields } from "../src/components/OfferBuilder/state/stepParts.js";
import { DEFAULT_SETTINGS } from "../src/components/OfferBuilder/engine/defaults.js";

// What /api/extract-step answers for the 100 x 50 x 2 mm test box
const BOX = {
  is_solid: true,
  part_name: "BOX-100x50x2",
  product_id: "BOX-100x50x2",
  total: {
    surface_mm2: 10600,
    volume_mm3: 10000,
    oriented_bbox_mm: { length: 100, width: 50, height: 2 },
    thickness_mm: { value: 2, reliable: true },
    thickness_map: { value: 2, verdict: "sure", bend_ok: false },
  },
  warnings: [],
};
const box = stepSummary(BOX, "box_100x50x2.step");

test("a STEP file fills the KTL geometry: exact surface, weight, measured thickness", () => {
  const fill = stepFill("ktl", emptyKtlPart(), box, DEFAULT_SETTINGS.ktl);
  assert.equal(fill.surfaceMm2, "10600");
  assert.equal(fill.weightG, "78.5"); // 10 cm³ x 7.85
  assert.equal(fill.thicknessMm, "2");
});

test("Powder: cm², weight by the part's material, part length in m", () => {
  const steel = stepFill("pulver", emptyPulverPart(), box, DEFAULT_SETTINGS.pulver);
  assert.equal(steel.surfaceCm2, "106");
  assert.equal(steel.weightG, "78.5");
  assert.equal(steel.partLengthM, "0.1");
  const alu = stepFill("pulver", { ...emptyPulverPart(), material: "aluminium" }, box, DEFAULT_SETTINGS.pulver);
  assert.equal(alu.weightG, "27");
});

test("an unsure thickness is shown but not filled; surfaces-only files give no weight", () => {
  const unsure = stepSummary({ ...BOX, total: { ...BOX.total, thickness_map: { value: 7, verdict: "unsure" } } }, "block.step");
  assert.equal(stepFill("ktl", emptyKtlPart(), unsure, DEFAULT_SETTINGS.ktl).thicknessMm, undefined);
  const shell = stepSummary({ ...BOX, is_solid: false, total: { ...BOX.total, volume_mm3: 0, thickness_map: null, thickness_mm: null } }, "skin.step");
  const fill = stepFill("ktl", emptyKtlPart(), shell, DEFAULT_SETTINGS.ktl);
  assert.equal(fill.weightG, undefined);
  assert.equal(fill.surfaceMm2, "10600");
});

test("applyStep fills a part, keeps typed names, and the drawing cannot overwrite it", () => {
  let s = initialState();
  const id = s.offers.ktl.parts[0].id;
  s = reducer(s, { type: "part", id, changes: { name: "Halter", weightG: "800" } });
  s = reducer(s, { type: "applyStep", process: "ktl", id, step: box });
  const part = s.offers.ktl.parts[0];
  assert.equal(part.name, "Halter");
  assert.equal(part.drawingNo, "BOX-100x50x2"); // an empty number takes the STEP's part number
  assert.equal(part.surfaceMm2, "10600");
  assert.equal(part.weightG, "78.5");
  assert.equal(part.surfaceAuto, false);
  assert.deepEqual([...stepTagged("ktl", part, DEFAULT_SETTINGS.ktl)].sort(), ["surfaceMm2", "thicknessMm", "weightG"]);
  // a drawing read afterwards keeps its name / norm but not the geometry
  const fromDrawing = { name: "Halter X", weightG: "800", thicknessMm: "2", paintSpec: "VW 13750" };
  assert.deepEqual(withoutStepFields("ktl", fromDrawing, part, DEFAULT_SETTINGS.ktl), { name: "Halter X", paintSpec: "VW 13750" });
  // ... and its weight differs by more than 2 % -> one hint
  const hints = drawingMismatches("ktl", part, DEFAULT_SETTINGS.ktl, fromDrawing);
  assert.equal(hints.length, 1);
  assert.equal(hints[0].field, "weightG");
});

test("the STEP weight follows the Powder material and the steel density", () => {
  let s = reducer(initialState(), { type: "process", process: "pulver" });
  const id = s.offers.pulver.parts[0].id;
  s = reducer(s, { type: "applyStep", process: "pulver", id, step: box });
  s = reducer(s, { type: "part", id, changes: { material: "aluminium" } });
  assert.equal(s.offers.pulver.parts[0].weightG, "27");
  s = reducer(s, { type: "part", id, changes: { weightG: "30" } }); // typed by hand
  s = reducer(s, { type: "part", id, changes: { material: "steel" } });
  assert.equal(s.offers.pulver.parts[0].weightG, "30");
});

test("file names: the part number pieces", () => {
  assert.ok(fileKeys("5A7F4E2 K 1 A 5P.stp").has("5A7F4E2"));
  assert.ok(fileKeys("5A7F4E2.png").has("5A7F4E2"));
  assert.equal(fileKeys("Zeichnung.pdf").size, 0);
});

const drawingPart = (fileName, drawingNo = "") => ({
  ...emptyKtlPart(),
  drawingNo,
  documentId: 1,
  extraction: { status: "success", fileName, summary: "" },
});

test("pairing rule 1: the same part number in both file names", () => {
  const a = drawingPart("5A7F4E2.png");
  const b = drawingPart("5A7F4E5.png");
  const step = stepSummary({ ...BOX, product_id: "x" }, "5A7F4E5 K 1 A.stp");
  assert.deepEqual(pickStepTarget({ parts: [a, b], fileName: step.fileName, step, batchSourceIds: [a.id, b.id], stepCount: 2 }), { id: b.id, rule: "fileName" });
});

test("pairing rule 2: the drawing number the AI read = the STEP's part number", () => {
  const a = drawingPart("scan1.pdf", "5Q0 802 123 A");
  const b = drawingPart("scan2.pdf", "5Q0 802 124 A");
  const step = stepSummary({ ...BOX, product_id: "5Q0802124A", part_name: "" }, "model.stp");
  assert.equal(pickStepTarget({ parts: [a, b], fileName: "model.stp", step, batchSourceIds: [a.id, b.id], stepCount: 2 }).id, b.id);
});

test("pairing rule 3: one drawing + one STEP in the same upload", () => {
  const a = drawingPart("scan.pdf", "A-1");
  const step = stepSummary({ ...BOX, product_id: "other" }, "cad.stp");
  assert.deepEqual(pickStepTarget({ parts: [a], fileName: "cad.stp", step, batchSourceIds: [a.id], stepCount: 1 }), { id: a.id, rule: "onePair" });
});

test("rule 4 and the rest: STEP alone joins the open part; unmatched ones get their own, flagged part", () => {
  const open = drawingPart("scan.pdf", "A-1");
  const step = stepSummary({ ...BOX, product_id: "other" }, "cad.stp");
  assert.deepEqual(pickStepTarget({ parts: [open], openId: open.id, fileName: "cad.stp", step }), { id: open.id, rule: "openPart" });
  // two drawings + two STEP files that match nothing
  const b = drawingPart("scan2.pdf", "B-2");
  const result = pickStepTarget({ parts: [open, b], openId: open.id, fileName: "cad.stp", step, batchSourceIds: [open.id, b.id], stepCount: 2 });
  assert.deepEqual(result, { id: null, rule: "newPart", unassigned: true });
  // STEP files only, into an empty offer: own parts, nothing to assign
  const empty = emptyKtlPart();
  assert.equal(pickStepTarget({ parts: [empty], openId: empty.id, fileName: "a.stp", step }).id, empty.id);
  assert.deepEqual(pickStepTarget({ parts: [empty], openId: empty.id, fileName: "b.stp", step, taken: [empty.id] }), { id: null, rule: "newPart", unassigned: false });
});

test("assigning a flagged STEP moves it into the chosen part and drops the STEP-only part", () => {
  let s = initialState();
  const target = s.offers.ktl.parts[0].id;
  s = reducer(s, { type: "part", id: target, changes: { name: "Halter", documentId: 5 } });
  s = reducer(s, { type: "applyStep", process: "ktl", id: null, step: box, unassigned: true, partId: "stepOnly" });
  assert.equal(s.offers.ktl.parts.length, 2);
  assert.equal(s.offers.ktl.parts[1].stepUnassigned, true);
  s = reducer(s, { type: "assignStep", from: "stepOnly", to: target });
  assert.equal(s.offers.ktl.parts.length, 1);
  assert.equal(s.offers.ktl.parts[0].surfaceMm2, "10600");
  assert.equal(s.offers.ktl.selectedId, target);
});

test("real CAD product names: the part number is the first word", async () => {
  const { stepPartNumber } = await import("../src/components/OfferBuilder/state/stepParts.js");
  const real = stepSummary({ ...BOX, product_id: "5A7F4E2 ZB RE DEFOELEMENT SEITENWAND VORN K 1 A FRGMOD 5P 0", part_name: "" }, "x.stp");
  assert.equal(stepPartNumber(real), "5A7F4E2");
  const drawing = drawingPart("scan.pdf", "5A7F4E2");
  const other = drawingPart("scan2.pdf", "5A7F4E5");
  assert.equal(pickStepTarget({ parts: [other, drawing], fileName: "x.stp", step: real, batchSourceIds: [other.id, drawing.id], stepCount: 2 }).id, drawing.id);
  let s = initialState();
  const id = s.offers.ktl.parts[0].id;
  s = reducer(s, { type: "applyStep", process: "ktl", id, step: real });
  assert.equal(s.offers.ktl.parts[0].drawingNo, "5A7F4E2");
});

test("Teilebezeichnung is the name alone; the number still comes from the CAD line", () => {
  const line = "9635347 ZB LI HALTER FPM BEV L 1 A FRGMOD 5P 0";
  const read = (clean_name) => stepSummary({ part_name: line, product_id: line, clean_name, total: {} }, "9635347__L__1_A_5P.stp");
  const named = withStep("ktl", emptyKtlPart(), read("HALTER FPM BEV L"), DEFAULT_SETTINGS.ktl);
  assert.equal(named.name, "HALTER FPM BEV L");
  assert.equal(named.drawingNo, "9635347");
  // the line holds no name -> left empty for the user, never the long line
  assert.equal(withStep("ktl", emptyKtlPart(), read(""), DEFAULT_SETTINGS.ktl).name, "");
  // an older server without the name step -> as before
  assert.equal(withStep("ktl", emptyKtlPart(), read(undefined), DEFAULT_SETTINGS.ktl).name, line);
  // a name the drawing or the user already gave is kept
  assert.equal(withStep("ktl", { ...emptyKtlPart(), name: "Halter links" }, read("HALTER FPM BEV L"), DEFAULT_SETTINGS.ktl).name, "Halter links");
});
