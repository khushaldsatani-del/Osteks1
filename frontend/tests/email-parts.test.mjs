// The enquiry email's details per part: into the right part, only into
// empty fields, never over the drawing's or the STEP file's values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyKtlPart, initialState, reducer } from "../src/components/OfferBuilder/state/offerState.js";
import { stepSummary } from "../src/components/OfferBuilder/state/stepParts.js";

const summary = (lines) => Object.entries(lines).map(([k, v]) => `${k}: ${v}`).join("\n");
const emailPart = (no, name, extra = {}) => ({
  partNumber: no,
  partName: name,
  summary: summary({ "Part Number": no, "Part Name": name, ...extra }),
});

const withParts = (parts) => {
  let s = initialState();
  s = reducer(s, { type: "part", id: s.offers.ktl.parts[0].id, changes: parts[0] });
  for (const p of parts.slice(1)) s = reducer(s, { type: "addPart", part: { ...emptyKtlPart(), ...p } });
  return s;
};

test("each email part fills its own part's empty fields; the rest stays listed", () => {
  let s = withParts([{ drawingNo: "KS-4411-020" }, { drawingNo: "KS-4411-021" }]);
  s = reducer(s, {
    type: "emailParts",
    process: "ktl",
    fileName: "Anfrage.eml",
    emailParts: [
      emailPart("KS-4411-021", "Halter rechts", { "Sheet Thickness": "2.0 mm", Weight: "0.409 kg", "Annual Quantity": "18000" }),
      emailPart("KS-4411-020", "Halter links", { "Sheet Thickness": "2.0 mm", Weight: "0.412 kg", "Annual Quantity": "18000" }),
      emailPart("KS-5120-003", "Abdeckblech", { Weight: "0.185 kg" }),
    ],
  });
  const [a, b] = s.offers.ktl.parts;
  assert.equal(a.name, "Halter links");
  assert.equal(a.weightG, "412");
  assert.equal(a.thicknessMm, "2"); // the 1 mm starting value counts as empty
  assert.equal(a.quantity, "18000");
  assert.equal(b.name, "Halter rechts");
  assert.equal(b.weightG, "409");
  assert.ok(a.emailExtraction.summary.includes("KS-4411-020"));
  assert.equal(s.offers.ktl.emailInfo.unmatched.length, 1); // Abdeckblech has no part here
});

test("the drawing, the STEP file and typed values win over the email", () => {
  let s = withParts([
    {
      drawingNo: "WF-9010-A",
      name: "Traverse (typed)",
      extraction: { status: "success", source: "image", summary: summary({ "Part Number": "WF-9010-A", Weight: "1.30 kg" }) },
      weightG: "1300",
    },
  ]);
  const id = s.offers.ktl.parts[0].id;
  const step = stepSummary({ is_solid: true, total: { surface_mm2: 50000, volume_mm3: 160000, oriented_bbox_mm: { length: 1, width: 1, height: 1 }, thickness_map: { value: 2.5, verdict: "sure" } } }, "t.stp");
  s = reducer(s, { type: "applyStep", process: "ktl", id, step });
  s = reducer(s, {
    type: "emailParts",
    process: "ktl",
    emailParts: [emailPart("WF-9010-A", "Traverse", { "Sheet Thickness": "3 mm", Weight: "1.25 kg", "Surface Treatment": "VW TL 211 Ofl-r732", "Annual Quantity": "15000" })],
  });
  const p = s.offers.ktl.parts[0];
  assert.equal(p.name, "Traverse (typed)");
  assert.equal(p.thicknessMm, "2.5"); // STEP
  assert.equal(p.weightG, "1256"); // STEP: 160 cm³ x 7.85
  assert.equal(p.surfaceMm2, "50000"); // STEP
  assert.equal(p.quantity, "15000"); // only the email has it
  assert.ok(p.paintSpec.includes("Ofl-r732"));
});

test("unclear: two parts with the same name and no numbers get nothing", () => {
  let s = withParts([{ name: "Halter" }, { name: "Halter" }]);
  s = reducer(s, { type: "emailParts", process: "ktl", emailParts: [emailPart("", "Halter", { Weight: "0.5 kg" })] });
  assert.ok(s.offers.ktl.parts.every((p) => !p.weightG && !p.emailExtraction));
  assert.equal(s.offers.ktl.emailInfo.unmatched.length, 1);
});

test("one drawing, one email part: it belongs to that part even without a matching name", () => {
  let s = withParts([{ drawingNo: "", name: "" }]);
  s = reducer(s, { type: "emailParts", process: "ktl", single: true, emailParts: [emailPart("", "Lagerbock", { Weight: "2.87 kg" })] });
  assert.equal(s.offers.ktl.parts[0].weightG, "2870");
});
