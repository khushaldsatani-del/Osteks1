import { withAutoSurface } from "./autoSurface";
import { layerFromKb, partFromExtraction } from "./fromExtraction";
import { withoutStepFields, withStep } from "./stepParts";

// One upload fills both offers, KTL and Powder (the user's decision,
// 2026-12-05): every part an upload fills has a twin in the other offer.
// What the upload brought - the drawing and what the AI read from it, the
// STEP file, the norm, the email's quantity, the database record - is
// copied across and turned into that offer's own fields (mm² -> cm²,
// drawing number -> customer article no., ...); the AI reads each file
// only once. What the user types stays in its own offer.

export const OTHER_PROCESS = { ktl: "pulver", pulver: "ktl" };

// what an upload puts into a part - copied as it is into its twin
const UPLOAD_KEYS = ["documentId", "extraction", "kbSpecification", "step", "stepUnassigned", "quantityFromEmail"];

const partSignature = (part) => JSON.stringify(UPLOAD_KEYS.map((key) => part[key] ?? null));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const filled = (value) => String(value ?? "").trim() !== "";

const fromUpload = (part) => Boolean(part.step) || Boolean(part.extraction && part.extraction.status && part.extraction.status !== "idle");

// The twin after its source part got something new from an upload: only
// what changed is turned into fields again, so the twin's own edits stay.
function twinFrom(to, twin, source, settings) {
  const next = { ...twin, twinId: source.id };
  for (const key of UPLOAD_KEYS) {
    if (key in source) next[key] = source[key];
    else delete next[key];
  }

  const summary = source.extraction?.status === "success" ? source.extraction.summary : "";
  const changes = {};
  if (summary && summary !== twin.extraction?.summary) {
    // like a drawing read into this offer: the STEP's geometry stays
    Object.assign(changes, withoutStepFields(to, partFromExtraction(to, summary), next, settings));
  }
  if (to === "ktl" && source.kbSpecification && !same(source.kbSpecification, twin.kbSpecification)) {
    // the norm's thickness, when the drawing gave no layer of its own
    const ownLayer = summary && "layer" in partFromExtraction("ktl", summary);
    const layer = ownLayer ? undefined : layerFromKb(source.kbSpecification);
    if (layer) changes.layer = layer;
  }
  if (source.quantityFromEmail && source.quantityFromEmail !== twin.quantityFromEmail && !filled(next.quantity) && !filled(changes.quantity)) {
    changes.quantity = String(source.quantityFromEmail);
  }

  let result = withAutoSurface(to, { ...next, ...changes }, settings, changes);
  if (source.step && !same(source.step, twin.step)) {
    result = withStep(to, result, source.step, settings, { unassigned: !!source.stepUnassigned });
  }
  return { ...result, twinSig: partSignature(result) };
}

function syncParts(offers, settings, from, { emptyPartOf, isUntouchedPart }) {
  const to = OTHER_PROCESS[from];
  let src = offers[from].parts;
  let dst = offers[to].parts;
  let changed = false;

  for (const part of offers[from].parts) {
    // a copied part (twinId null) and a part never uploaded to have no twin
    if (part.twinId === null || (!part.twinId && !fromUpload(part))) continue;
    const signature = partSignature(part);
    if (part.twinSig === signature) continue;

    let twin = dst.find((p) => p.id === part.twinId) ?? dst.find((p) => p.twinId === part.id);
    // its twin was deleted in the other offer: that is the user's choice
    if (!twin && part.twinId) continue;
    let fresh = false;
    if (!twin) {
      twin = dst.find((p) => !p.twinId && p.twinId !== null && isUntouchedPart(to, p));
      if (!twin) {
        twin = emptyPartOf(to);
        fresh = true;
      }
    }

    const next = twinFrom(to, twin, part, settings[to]);
    dst = fresh ? [...dst, next] : dst.map((p) => (p.id === twin.id ? next : p));
    src = src.map((p) => (p.id === part.id ? { ...p, twinId: next.id, twinSig: signature } : p));
    changed = true;
  }

  if (!changed) return offers;
  return { ...offers, [from]: { ...offers[from], parts: src }, [to]: { ...offers[to], parts: dst } };
}

// The offer itself: its database record and what the email said (who it is
// for, the enquiry date) - into the other offer's fields that are empty.
const offerSignature = (offer) => JSON.stringify([offer.documentId ?? null, offer.emailInfo ?? null]);

function syncOffer(offers, from) {
  const to = OTHER_PROCESS[from];
  const source = offers[from];
  if (source.twinSig === offerSignature(source)) return offers;
  const target = offers[to];
  const fill = (current, value) => (filled(current) ? current : value ?? current);
  const next = {
    ...target,
    documentId: source.documentId ?? target.documentId ?? null,
    emailInfo: source.emailInfo,
    customer: {
      ...target.customer,
      company: fill(target.customer?.company, source.customer?.company),
      person: fill(target.customer?.person, source.customer?.person),
      address: fill(target.customer?.address, source.customer?.address),
    },
    requestDate: fill(target.requestDate, source.requestDate),
    project: fill(target.project, source.project),
  };
  return {
    ...offers,
    [from]: { ...source, twinSig: offerSignature(source) },
    [to]: { ...next, twinSig: offerSignature(next) },
  };
}

// Both offers brought up to date with each other's uploads. The same state
// comes back when there is nothing to copy (so React does not render again).
export function syncTwins(state, helpers) {
  let offers = state.offers;
  for (const from of ["ktl", "pulver"]) {
    offers = syncParts(offers, state.settings, from, helpers);
    offers = syncOffer(offers, from);
  }
  return offers === state.offers ? state : { ...state, offers };
}
