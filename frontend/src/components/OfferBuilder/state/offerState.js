import { DEFAULT_SETTINGS } from "../engine/defaults";
import { todayIso } from "../engine/format";
import { withAutoSurface } from "./autoSurface";
import { matchEmailItems, matchEmailQuantities } from "./emailQuantities";
import { isSameStep, stepFill, stepWeight, withStep } from "./stepParts";
import { partFromExtraction } from "./fromExtraction";
import { OTHER_PROCESS, syncTwins } from "./twinOffer";

// One offer per process, each with its own parts, so switching KTL <-> Pulver
// never loses what was typed in the other. The letter's texts are the
// standard ones of the chosen language unless edited for this offer -
// edits are kept per language (`texts.de`, `texts.en`).

let counter = 0;
export const newId = () => `p${Date.now().toString(36)}${(counter += 1)}`;

export const emptyKtlPart = () => ({
  id: newId(),
  name: "",
  drawingNo: "",
  paintSpec: "",
  layer: "15 - 25 µm", // B5
  quantity: "", // B2
  surfaceMm2: "", // B3
  weightG: "", // B4
  thicknessMm: "1", // B14
  beizen: true, // B8
  guss: false, // B9
  maskingPoints: "0", // B10
  loadMinutes: "", // B11
  workers: "", // B12
  paint: "D-KTL", // E21
  offerPrice: "", // B34
  // one-time costs typed in per offer (not in the Excel sheet); printed
  // in the letter only when set, like the old Offer Details form did
  testCost: "", // Preis Korrosionsschutztests
  rackCost: "", // Gestellbaukosten
  remark: "", // A35 - internal, not printed in the offer
});

export const emptyPulverPart = () => ({
  id: newId(),
  name: "",
  description: "", // Artikelbezeichnung
  customerArticleNo: "",
  osteksArticleNo: "",
  quantity: "", // B10 Anfragemenge
  material: "steel", // B16
  weightG: "", // B14
  thicknessMm: "", // B15
  surfaceCm2: "", // B20
  powderPricePerKg: "", // B21
  partLengthM: "", // B23
  partsPerHook: "", // B24
  plugs: "1", // B30
  tapes: "0", // B31
  offerPrice: "", // B40
});

export const emptyOffer = (process) => ({
  customer: { company: "", person: "", address: "" },
  project: "",
  offerNo: "",
  requestDate: "",
  offerDate: todayIso(),
  calculatedBy: "",
  texts: {},
  // the offer's database record (All Documents) - set by the first upload
  // or the first Save, null for an offer that was never stored
  documentId: null,
  parts: [process === "ktl" ? emptyKtlPart() : emptyPulverPart()],
  selectedId: null,
});

export const initialState = () => ({
  process: "ktl",
  offers: { ktl: emptyOffer("ktl"), pulver: emptyOffer("pulver") },
  settings: structuredClone(DEFAULT_SETTINGS),
});

// What links a part to Work Place's upload: its drawing's database row, the
// AI extraction (status, file, text), the norm found for it, its Test
// Report and its twin in the other offer (twinOffer.js). A copied part is
// a new part without a drawing.
export const LINK_KEYS = ["documentId", "extraction", "kbSpecification", "hasTestReport", "testReportId", "twinId", "twinSig"];

const withoutLink = (part) => Object.fromEntries(Object.entries(part).filter(([key]) => !LINK_KEYS.includes(key)));

const emptyPartOf = (process) => (process === "ktl" ? emptyKtlPart() : emptyPulverPart());

// A part nobody has touched yet: everything at its starting value and no
// drawing behind it - the one an upload may take over.
export const isUntouchedPart = (process, part) => {
  const blank = emptyPartOf(process);
  return !part.extraction && Object.keys(blank).every((k) => k === "id" || part[k] === blank[k]);
};

// An offer read back from this browser or the database, made safe to show:
// whatever is missing or of the wrong kind (no parts, no customer, a part
// without an id ...) is filled from an empty offer - a damaged record
// opens with what it has instead of breaking the page.
export const normalizeOffer = (process, raw) => {
  const base = emptyOffer(process);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...base, selectedId: base.parts[0].id };
  const blank = emptyPartOf(process);
  const parts = (Array.isArray(raw.parts) ? raw.parts : [])
    .filter((p) => p && typeof p === "object" && !Array.isArray(p))
    .map((p) => {
      const part = { ...blank, ...p, id: typeof p.id === "string" && p.id ? p.id : newId() };
      // a text field holding an object or a list, a number that is not
      // finite, or a yes/no that is not true/false would break the page -
      // it gets the empty part's value (number boxes store plain numbers)
      for (const [key, fallback] of Object.entries(blank)) {
        const value = part[key];
        if (typeof fallback === "string" && !(typeof value === "string" || typeof value === "number")) part[key] = fallback;
        else if (typeof fallback === "string" && typeof value === "number" && !Number.isFinite(value)) part[key] = fallback;
        else if (typeof fallback === "boolean" && typeof value !== "boolean") part[key] = fallback;
      }
      return part;
    });
  const safeParts = parts.length ? parts : base.parts;
  const customerIn = raw.customer && typeof raw.customer === "object" ? raw.customer : {};
  const text = (value) => (value == null ? "" : String(value));
  return {
    ...base,
    ...raw,
    customer: { ...customerIn, company: text(customerIn.company), person: text(customerIn.person), address: customerIn.address == null ? customerIn.address : text(customerIn.address) },
    texts: raw.texts && typeof raw.texts === "object" && !Array.isArray(raw.texts) ? raw.texts : {},
    parts: safeParts,
    selectedId: safeParts.some((p) => p.id === raw.selectedId) ? raw.selectedId : safeParts[0].id,
  };
};

// A part's weight that still is its STEP weight follows a new material or
// steel density (the STEP gives the volume, the weight depends on both).
const followStepWeight = (process, before, after, settingsBefore, settingsAfter) => {
  if (!after.step) return after;
  const old = stepWeight(process, before, before.step ?? after.step, settingsBefore);
  const now = stepWeight(process, after, after.step, settingsAfter);
  if (old == null || now == null || Math.abs(Number(before.weightG) - Math.round(old * 10) / 10) > 1e-9) return after;
  return { ...after, weightG: String(Math.round(now * 10) / 10) };
};

// What the enquiry email says about one part, into the fields that are
// still empty (or at their starting value, like the 1 mm thickness).
// Never over a value the part's drawing gave, its STEP file's geometry or
// anything typed in - the email is the last source.
const withEmailPart = (process, part, emailPart, settings, fileName) => {
  const blank = emptyPartOf(process);
  const fromEmail = partFromExtraction(process, emailPart.summary);
  const fromDrawing =
    part.extraction?.status === "success" && part.extraction.source !== "email" && part.extraction.summary
      ? partFromExtraction(process, part.extraction.summary)
      : {};
  const owned = part.step ? Object.keys(stepFill(process, part, part.step, settings)) : [];
  const isEmpty = (key) => !String(part[key] ?? "").trim() || part[key] === blank[key];
  const fill = Object.fromEntries(
    Object.entries(fromEmail).filter(
      ([key, value]) => typeof value === "string" && value.trim() && !fromDrawing[key] && !owned.includes(key) && key in blank && isEmpty(key)
    )
  );
  return withAutoSurface(process, { ...part, ...fill, emailExtraction: { summary: emailPart.summary, fileName } }, settings, fill);
};

// New settings for one process; a changed steel density moves every
// surface that follows the weight, and every weight from a STEP file.
const withSettings = (state, process, settings) => {
  const o = state.offers[process];
  const before = state.settings[process];
  const parts = o.parts.map((p) => {
    const next = followStepWeight(process, p, p, before, settings);
    return next.surfaceAuto === true ? withAutoSurface(process, next, settings) : next;
  });
  return { ...state, settings: { ...state.settings, [process]: settings }, offers: { ...state.offers, [process]: { ...o, parts } } };
};

const updateOffer = (state, fn) => ({
  ...state,
  offers: { ...state.offers, [state.process]: fn(state.offers[state.process]) },
});

export function reducer(state, action) {
  switch (action.type) {
    case "process":
      return { ...state, process: action.process };
    case "offer":
      return updateOffer(state, (o) => ({ ...o, ...action.changes }));
    case "offerIn":
      // one process's offer, whichever is open (Work Place's database link)
      return { ...state, offers: { ...state.offers, [action.process]: { ...state.offers[action.process], ...action.changes } } };
    case "customer":
      return updateOffer(state, (o) => ({ ...o, customer: { ...o.customer, ...action.changes } }));
    case "texts":
      // `texts` holds the full edited set (spec, paragraphs, terms) of one language
      return updateOffer(state, (o) => ({ ...o, texts: { ...o.texts, [action.language]: action.texts } }));
    case "resetTexts":
      return updateOffer(state, (o) => {
        const texts = { ...o.texts };
        delete texts[action.language];
        return { ...o, texts };
      });
    case "select":
      return updateOffer(state, (o) => ({ ...o, selectedId: action.id }));
    case "part": {
      // by id in either offer - an extraction may finish after the user
      // switched between KTL and Powder; `changes` may be a function. The
      // surface then follows weight and thickness (autoSurface.js).
      const apply = (key) => (p) => {
        if (p.id !== action.id) return p;
        const changes = typeof action.changes === "function" ? action.changes(p) : action.changes;
        const settings = state.settings[key];
        const next = changes && "material" in changes ? followStepWeight(key, p, { ...p, ...changes }, settings, settings) : { ...p, ...changes };
        return withAutoSurface(key, next, settings, changes ?? {});
      };
      const offers = Object.fromEntries(Object.entries(state.offers).map(([key, o]) => [key, { ...o, parts: o.parts.map(apply(key)) }]));
      return { ...state, offers };
    }
    case "emailQuantities": {
      // quantities the enquiry email gives per part - only into parts with
      // no quantity yet, only where the part is clearly the one meant
      const o = state.offers[action.process];
      const found = matchEmailQuantities(o.parts, action.quantities, { single: action.single });
      if (!found.size) return state;
      // `quantityFromEmail` lets the part's twin in the other offer take it too
      const parts = o.parts.map((p) =>
        found.has(p.id) && !String(p.quantity ?? "").trim() ? { ...p, quantity: String(found.get(p.id)), quantityFromEmail: found.get(p.id) } : p
      );
      return { ...state, offers: { ...state.offers, [action.process]: { ...o, parts } } };
    }
    case "applyStep": {
      // a STEP file's values into a part (by id in either offer), or into a
      // new part behind the others when `id` is null
      const process = action.process ?? state.process;
      const o = state.offers[process];
      const settings = state.settings[process];
      const opts = { unassigned: !!action.unassigned };
      if (!action.id) {
        const part = withStep(process, { ...emptyPartOf(process), ...(action.partId ? { id: action.partId } : {}) }, action.step, settings, opts);
        return { ...state, offers: { ...state.offers, [process]: { ...o, parts: [...o.parts, part] } } };
      }
      const parts = o.parts.map((p) => (p.id === action.id ? withStep(process, p, action.step, settings, opts) : p));
      return { ...state, offers: { ...state.offers, [process]: { ...o, parts } } };
    }
    case "stepModel": {
      // the same STEP file read again: only its 3D model is new. Every part
      // with that file gets it, in both offers at once - so the twins stay
      // equal and no value typed in either offer is filled anew
      const { modelId, modelAt } = action.step;
      const renew = (p) => (isSameStep(p.step, action.step) ? { ...p, step: { ...p.step, modelId, modelAt } } : p);
      const offers = Object.fromEntries(Object.entries(state.offers).map(([key, o]) => [key, { ...o, parts: o.parts.map(renew) }]));
      return { ...state, offers };
    }
    case "assignStep": {
      // "Please assign": the STEP of part `from` goes into part `to`, and
      // the STEP-only part it came in is removed
      return updateOffer(state, (o) => {
        const from = o.parts.find((p) => p.id === action.from);
        if (!from?.step || !o.parts.some((p) => p.id === action.to)) return o;
        const settings = state.settings[state.process];
        const parts = o.parts
          .filter((p) => p.id !== action.from)
          .map((p) => (p.id === action.to ? withStep(state.process, p, from.step, settings) : p));
        return { ...o, parts, selectedId: action.to };
      });
    }
    case "keepStep":
      return updateOffer(state, (o) => ({ ...o, parts: o.parts.map((p) => (p.id === action.id ? { ...p, stepUnassigned: false } : p)) }));
    case "emailParts": {
      // every part the enquiry email describes, into the part it clearly
      // belongs to (emailQuantities.js); the others are kept for the panel
      const o = state.offers[action.process];
      const list = Array.isArray(action.emailParts) ? action.emailParts : [];
      const items = list.map((e) => ({ name: e.partName, drawingNo: e.partNumber }));
      const found = matchEmailItems(o.parts, items, { single: action.single });
      const settings = state.settings[action.process];
      const parts = o.parts.map((p) => (found.has(p.id) ? withEmailPart(action.process, p, list[found.get(p.id)], settings, action.fileName) : p));
      const used = new Set(found.values());
      const unmatched = list.filter((_, index) => !used.has(index)).map((e) => e.summary);
      return { ...state, offers: { ...state.offers, [action.process]: { ...o, parts, emailInfo: { ...(o.emailInfo ?? {}), unmatched } } } };
    }
    case "addPart": {
      const part = action.part ?? emptyPartOf(state.process);
      return updateOffer(state, (o) => ({ ...o, parts: [...o.parts, part], selectedId: part.id }));
    }
    case "addParts":
      // Work Place: empty parts for an upload batch, added behind the others
      // without moving the open tab
      return updateOffer(state, (o) => ({ ...o, parts: [...o.parts, ...action.parts] }));
    case "load": {
      // "Open in Workspace": the stored offer replaces this process's offer,
      // and the other process's one when it was stored with it (else it
      // starts empty and is filled from the uploads, twinOffer.js); the
      // settings stay as they are
      const other = OTHER_PROCESS[action.process];
      return {
        ...state,
        process: action.process,
        offers: {
          ktl: emptyOffer("ktl"),
          pulver: emptyOffer("pulver"),
          [action.process]: normalizeOffer(action.process, action.offer),
          ...(action.other ? { [other]: normalizeOffer(other, action.other) } : {}),
        },
      };
    }
    case "syncTwins":
      // what an upload brought into one offer, also into the other one
      return syncTwins(state, { emptyPartOf, isUntouchedPart });
    case "duplicatePart":
      return updateOffer(state, (o) => {
        const src = o.parts.find((p) => p.id === action.id);
        if (!src) return o;
        // a copy is the user's own part: it gets no twin in the other offer
        const copy = { ...withoutLink(src), id: newId(), name: src.name ? `${src.name} ${action.suffix}` : "", twinId: null };
        const at = o.parts.indexOf(src) + 1;
        return { ...o, parts: [...o.parts.slice(0, at), copy, ...o.parts.slice(at)], selectedId: copy.id };
      });
    case "removePart":
      return updateOffer(state, (o) => {
        const parts = o.parts.filter((p) => p.id !== action.id);
        const keep = parts.length ? parts : [emptyPartOf(state.process)];
        return { ...o, parts: keep, selectedId: keep[0].id };
      });
    case "settings":
      return withSettings(state, action.process, { ...state.settings[action.process], ...action.changes });
    case "resetSettings":
      return withSettings(state, action.process, structuredClone(DEFAULT_SETTINGS[action.process]));
    case "newOffer":
      // a new offer is a new record: both processes start empty
      return { ...state, offers: { ktl: emptyOffer("ktl"), pulver: emptyOffer("pulver") } };
    default:
      return state;
  }
}
