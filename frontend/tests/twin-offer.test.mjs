// One upload fills both offers: what an upload brings into a KTL part also
// lands in its twin in the Powder offer (and the other way round), turned
// into that offer's own fields; what the user types stays in its offer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState, reducer } from "../src/components/OfferBuilder/state/offerState.js";
import { stepSummary } from "../src/components/OfferBuilder/state/stepParts.js";

const SUMMARY = [
  "Part Name: Halter links",
  "Part Number: 5Q0 802 123",
  "Material: Aluminium AlMg3",
  "Sheet Thickness: 2 mm",
  "Weight: 0,59 kg",
  "Surface Treatment: VW 13750 Of1-x634",
  "Coating Thickness: 25 µm",
  "Surface Area: 150318 mm²",
].join("\n");

const sync = (s) => reducer(s, { type: "syncTwins" });
const ktl = (s) => s.offers.ktl.parts;
const pulver = (s) => s.offers.pulver.parts;

// a drawing read into the open KTL part, as Work Place does it
const uploaded = () => {
  let s = initialState();
  const id = ktl(s)[0].id;
  s = sync(reducer(s, { type: "part", id, changes: { extraction: { status: "loading", fileName: "halter.pdf", summary: "", error: "" } } }));
  s = reducer(s, { type: "part", id, changes: { name: "Halter links", extraction: { status: "success", fileName: "halter.pdf", summary: SUMMARY, error: "", source: "image" } } });
  s = reducer(s, { type: "part", id, changes: { documentId: 42 } });
  return { s: sync(s), id };
};

test("a drawing read into KTL also fills the Powder offer - in Powder's own fields", () => {
  const { s, id } = uploaded();
  assert.equal(pulver(s).length, 1, "the empty Part 1 of the Powder offer is used");
  const twin = pulver(s)[0];
  assert.equal(twin.twinId, id);
  assert.equal(ktl(s)[0].twinId, twin.id);
  assert.equal(twin.name, "Halter links");
  assert.equal(twin.customerArticleNo, "5Q0 802 123");
  assert.equal(twin.surfaceCm2, "1503.18");
  assert.equal(twin.material, "aluminium");
  assert.equal(twin.weightG, "590");
  assert.equal(twin.documentId, 42, "the same drawing record");
  assert.equal(twin.extraction.summary, SUMMARY, "Extracted Drawing Details shows the same reading");
});

test("nothing new -> the very same state comes back (no endless re-rendering)", () => {
  const { s } = uploaded();
  assert.equal(sync(s), s);
});

test("what the user types stays in its own offer", () => {
  let { s } = uploaded();
  const twinId = pulver(s)[0].id;
  s = sync(reducer(s, { type: "part", id: twinId, changes: { name: "Halter L (Pulver)", partsPerHook: "4" } }));
  assert.equal(ktl(s)[0].name, "Halter links");
  // and is not overwritten by a later, unrelated sync
  s = sync(reducer(s, { type: "customer", changes: { company: "x" } }));
  assert.equal(pulver(s)[0].name, "Halter L (Pulver)");
  assert.equal(pulver(s)[0].partsPerHook, "4");
});

test("a STEP file read into KTL gives the Powder twin its geometry too", () => {
  let s = initialState();
  const id = ktl(s)[0].id;
  const step = stepSummary(
    { part_name: "9635347 ZB LI HALTER FPM BEV L 1 A", product_id: "9635347", clean_name: "HALTER FPM BEV L", is_solid: true,
      total: { surface_mm2: 52000, volume_mm3: 15000, oriented_bbox_mm: { length: 410, width: 80, height: 30 }, thickness_map: { value: 2.5, verdict: "sure" } } },
    "9635347.stp"
  );
  s = sync(reducer(s, { type: "applyStep", process: "ktl", id, step }));
  const twin = pulver(s)[0];
  assert.equal(ktl(s)[0].surfaceMm2, "52000");
  assert.equal(twin.surfaceCm2, "520");
  assert.equal(twin.partLengthM, "0.41");
  assert.equal(twin.thicknessMm, "2.5");
  assert.equal(twin.name, "HALTER FPM BEV L");
  assert.equal(twin.customerArticleNo, "9635347");
  assert.equal(twin.step.fileName, "9635347.stp");
});

test("the email's quantity reaches the twin, but never over one typed in", () => {
  let { s } = uploaded();
  s = sync(reducer(s, { type: "emailQuantities", process: "ktl", quantities: [{ drawingNo: "5Q0 802 123", name: "", quantity: 12000 }], single: true }));
  assert.equal(ktl(s)[0].quantity, "12000");
  assert.equal(pulver(s)[0].quantity, "12000");

  ({ s } = uploaded());
  s = sync(reducer(s, { type: "part", id: pulver(s)[0].id, changes: { quantity: "500" } }));
  s = sync(reducer(s, { type: "emailQuantities", process: "ktl", quantities: [{ drawingNo: "5Q0 802 123", name: "", quantity: 12000 }], single: true }));
  assert.equal(pulver(s)[0].quantity, "500");
});

test("customer, record and enquiry date from the upload fill the other offer where it is empty", () => {
  let { s } = uploaded();
  s = sync(reducer(s, { type: "offerIn", process: "pulver", changes: { customer: { company: "", person: "Frau Meier", address: "" } } }));
  s = reducer(s, { type: "offerIn", process: "ktl", changes: { documentId: 42, requestDate: "2026-11-24" } });
  s = reducer(s, { type: "offerIn", process: "ktl", changes: { emailInfo: { status: "done" }, customer: { company: "Vollmann GmbH", person: "Herr Seltmann", address: "Weg 1\n58000 Hagen" } } });
  s = sync(s);
  const o = s.offers.pulver;
  assert.equal(o.documentId, 42);
  assert.equal(o.requestDate, "2026-11-24");
  assert.equal(o.customer.company, "Vollmann GmbH");
  assert.equal(o.customer.person, "Frau Meier", "typed in Powder - kept");
  assert.equal(o.customer.address, "Weg 1\n58000 Hagen");
  // typing the customer in one offer later does not touch the other
  s = sync(reducer(s, { type: "customer", changes: { company: "Vollmann Group" } }));
  assert.equal(s.offers.pulver.customer.company, "Vollmann GmbH");
});

test("a copied part gets no twin, and a twin the user deleted does not come back", () => {
  let { s, id } = uploaded();
  s = sync(reducer(s, { type: "duplicatePart", id, suffix: "(2)" }));
  assert.equal(ktl(s).length, 2);
  assert.equal(pulver(s).length, 1);

  s = reducer(s, { type: "process", process: "pulver" });
  s = sync(reducer(s, { type: "removePart", id: pulver(s)[0].id }));
  s = sync(reducer(s, { type: "part", id, changes: { extraction: { ...ktl(s)[0].extraction, summary: `${SUMMARY}\nNotes: new` } } }));
  assert.ok(!pulver(s).some((p) => p.twinId === id));
});

test("an offer stored with both processes opens with both", () => {
  const { s } = uploaded();
  const loaded = reducer(initialState(), { type: "load", process: "ktl", offer: s.offers.ktl, other: s.offers.pulver });
  assert.equal(loaded.offers.pulver.parts[0].customerArticleNo, "5Q0 802 123");
  assert.equal(sync(loaded), loaded, "already in step - nothing to copy");
});
