// Which way an upload with an email goes, and that the enquiry email's
// quantities find the parts STEP files made.
import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadMode } from "../src/components/Upload/uploadMode.js";
import { emptyKtlPart, initialState, reducer } from "../src/components/OfferBuilder/state/offerState.js";
import { stepSummary } from "../src/components/OfferBuilder/state/stepParts.js";

const file = (name) => ({ name });
const step = (fileName, productId = "", partName = "") =>
  stepSummary({ product_id: productId, part_name: partName, total: { surface_mm2: 52000, volume_mm3: 15000 } }, fileName);

const withParts = (parts) => {
  let s = initialState();
  s = reducer(s, { type: "part", id: s.offers.ktl.parts[0].id, changes: parts[0] });
  for (const p of parts.slice(1)) s = reducer(s, { type: "addPart", part: { ...emptyKtlPart(), ...p } });
  return s;
};
const quantities = (s, list, single = false) => reducer(s, { type: "emailQuantities", process: "ktl", quantities: list, single });

test("upload ways: an email is the only source just when nothing else is there", () => {
  const email = file("Anfrage.eml");
  assert.equal(uploadMode({ email }), "emailOnly");
  assert.equal(uploadMode({ email, steps: [file("a.stp")] }), "steps");
  assert.equal(uploadMode({ email, hasPartSource: true }), "emailAttach");
  assert.equal(uploadMode({ email, drawings: [file("z.pdf")] }), "drawings");
  assert.equal(uploadMode({ steps: [file("a.stp")] }), "steps");
  assert.equal(uploadMode({ steps: [file("a.stp")], hasPartSource: true }), "steps");
  assert.equal(uploadMode({ drawings: [file("z.pdf")] }), "drawings");
  assert.equal(uploadMode({}), null);
});

test("email quantities find STEP-only parts by the numbers in the STEP file names", () => {
  let s = withParts([{ step: step("5Q0802123_A.stp", "", "Bracket") }, { step: step("5Q0802124.stp", "", "Cover") }]);
  s = quantities(s, [
    { name: "Abdeckung", drawingNo: "5Q0802124", quantity: 12000 },
    { name: "Halter", drawingNo: "5Q0 802 123 A", quantity: 25000 },
  ]);
  const [a, b] = s.offers.ktl.parts;
  assert.equal(a.quantity, "25000");
  assert.equal(b.quantity, "12000");
});

test("one STEP and one quantity: a CAD name without a real number does not block it", () => {
  let s = withParts([{ drawingNo: "Halter_v3", step: step("Halter_v3.stp", "Halter_v3") }]);
  s = quantities(s, [{ name: "Halter links", drawingNo: "5Q0802123", quantity: 18000 }], true);
  assert.equal(s.offers.ktl.parts[0].quantity, "18000");
});

test("a real drawing number that differs still keeps the email's quantity out", () => {
  let s = withParts([{ drawingNo: "KS-4411-020" }]);
  s = quantities(s, [{ name: "Other part", drawingNo: "KS-9999-999", quantity: 18000 }], true);
  assert.equal(s.offers.ktl.parts[0].quantity, "");
});
