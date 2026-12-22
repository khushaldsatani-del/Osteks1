import { densityOf } from "../engine/defaults";
import { parseNum } from "../engine/format";
import { sameNumber } from "./emailQuantities";

// A 3D STEP file is read on the server without AI (services/step_reader.py)
// and gives the exact geometry: surface, volume -> weight, the measured
// sheet thickness and the size. A drawing or email gives everything else.
// Agreed with the user: the STEP values win for the geometry fields, the
// drawing's own values are only compared (a hint when they differ > 2 %).

// What a part keeps of the server's answer: only numbers and names, so a
// saved offer stays small. The 3D mesh is stored apart from the offer, for
// 30 days; Work Place adds its `modelId` / `modelAt` (useStepModels.js).
export function stepSummary(result, fileName) {
  const total = result?.total ?? {};
  const tmap = total.thickness_map;
  const thick = total.thickness_mm;
  const box = total.oriented_bbox_mm ?? {};
  const value = tmap?.value ?? thick?.value ?? null;
  return {
    fileName: fileName ?? result?.uploadName ?? "",
    partName: result?.part_name || "",
    productId: result?.product_id || "",
    // the name alone (Upload/extractStep.js); "" = the line holds no name
    displayName: typeof result?.clean_name === "string" ? result.clean_name : null,
    isSolid: result?.is_solid !== false,
    surfaceMm2: Number(total.surface_mm2) || 0,
    volumeMm3: Number(total.volume_mm3) || 0,
    thicknessMm: value,
    // sure / likely / unsure - an unsure value is shown but never filled in
    verdict: value == null ? null : tmap?.verdict ?? "unsure",
    bendPairs: tmap?.bend_ok ? tmap.bend?.pairs ?? 0 : 0,
    lengthMm: Number(box.length) || 0,
    widthMm: Number(box.width) || 0,
    heightMm: Number(box.height) || 0,
    warnings: Array.isArray(result?.warnings) ? result.warnings : [],
  };
}

const round = (value, digits) => {
  const f = 10 ** digits;
  return String(Math.round(value * f) / f);
};

// g from the exact volume and the part's material (KTL parts are steel)
export const stepWeight = (process, part, step, settings) =>
  step.isSolid && step.volumeMm3 > 0
    ? (step.volumeMm3 / 1000) * (process === "ktl" ? settings.densitySteel : densityOf(part.material, settings.densitySteel))
    : null;

// The geometry fields the STEP fills, in the form's own units and style.
export function stepFill(process, part, step, settings) {
  const out = {};
  if (step.surfaceMm2 > 0) {
    if (process === "ktl") out.surfaceMm2 = String(Math.round(step.surfaceMm2));
    else out.surfaceCm2 = String(Math.round(step.surfaceMm2 / 100));
  }
  const weight = stepWeight(process, part, step, settings);
  if (weight != null) out.weightG = round(weight, 1);
  if (step.thicknessMm > 0 && step.verdict && step.verdict !== "unsure") out.thicknessMm = round(step.thicknessMm, 2);
  if (process === "pulver" && step.lengthMm > 0) out.partLengthM = round(step.lengthMm / 1000, 3);
  return out;
}

// Real CAD files name the product "5A7F4E2 ZB RE DEFOELEMENT SEITENWAND
// VORN K 1 A …": the part number is its first word (5+ characters with a
// digit); without one, a short id is the number as it is.
export const stepPartNumber = (step) => {
  const id = String(step.productId || step.partName || "").trim();
  const first = id.split(/[\s_]+/)[0] ?? "";
  if (first.length >= 5 && /\d/.test(first)) return first;
  return /\d/.test(id) && id.length <= 30 ? id : "";
};

// Name / number only where the drawing or the user has not put one.
function stepNames(process, part, step) {
  const out = {};
  const name = step.displayName ?? (step.partName || step.productId);
  if (!String(part.name ?? "").trim() && name) out.name = name;
  const numberField = process === "ktl" ? "drawingNo" : "customerArticleNo";
  const number = stepPartNumber(step);
  if (!String(part[numberField] ?? "").trim() && number) out[numberField] = number;
  return out;
}

// The part with the STEP's values in it. `surfaceAuto: false`: an exact
// surface is not replaced by the weight formula.
export function withStep(process, part, step, settings, { unassigned = false } = {}) {
  return {
    ...part,
    ...stepNames(process, part, step),
    ...stepFill(process, part, step, settings),
    ...(step.surfaceMm2 > 0 ? { surfaceAuto: false } : {}),
    step,
    stepUnassigned: unassigned,
  };
}

// A drawing read after the STEP must not overwrite the exact geometry.
export function withoutStepFields(process, changes, part, settings) {
  if (!part?.step) return changes;
  const owned = Object.keys(stepFill(process, part, part.step, settings));
  return Object.fromEntries(Object.entries(changes).filter(([key]) => !owned.includes(key)));
}

// Fields whose value still is the STEP's - they get a small "STEP" tag.
export function stepTagged(process, part, settings) {
  if (!part?.step) return new Set();
  const fill = stepFill(process, part, part.step, settings);
  return new Set(Object.keys(fill).filter((key) => parseNum(part[key]) === parseNum(fill[key])));
}

// Where the drawing says something else than the STEP (more than 2 %):
// [{ field, drawing, step, diff }] - `drawingValues` are what the AI read.
export function drawingMismatches(process, part, settings, drawingValues) {
  if (!part?.step || !drawingValues) return [];
  const fill = stepFill(process, part, part.step, settings);
  return ["weightG", "thicknessMm"]
    .filter((field) => fill[field] != null && parseNum(drawingValues[field]) > 0)
    .map((field) => {
      const step = parseNum(fill[field]);
      const drawing = parseNum(drawingValues[field]);
      return { field, drawing: drawingValues[field], step: fill[field], diff: ((drawing - step) / step) * 100 };
    })
    .filter((m) => Math.abs(m.diff) > 2);
}

// --- which part a STEP file belongs to -------------------------------------

const normId = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// The pieces of a file name that can be a part number: the whole name and
// every word of 5+ characters with a digit ("5A7F4E2 K 1 A 5P.stp" ->
// 5A7F4E2K1A5P, 5A7F4E2).
export const fileKeys = (fileName) => {
  const stem = String(fileName ?? "").replace(/\.[^.]+$/, "");
  const words = stem.split(/[\s_]+/).map(normId).filter((w) => w.length >= 5 && /\d/.test(w));
  const whole = normId(stem);
  return new Set([...(whole.length >= 5 && /\d/.test(whole) ? [whole] : []), ...words]);
};
const sameFile = (a, b) => {
  const ka = fileKeys(a);
  return [...fileKeys(b)].some((k) => ka.has(k));
};
const numbersOf = (part) => [part.drawingNo, part.customerArticleNo, part.osteksArticleNo].filter((v) => normId(v));

// The same STEP file read once more. The geometry counts too: a new
// revision often keeps its file name and must not pass for the old one.
export const isSameStep = (a, b) => {
  const near = (x, y) => Math.abs(x - y) <= 1e-3 * Math.max(Math.abs(x), Math.abs(y));
  return !!a && !!b && a.fileName === b.fileName && near(a.surfaceMm2, b.surfaceMm2) && near(a.volumeMm3, b.volumeMm3);
};

// The rules agreed with the user, in order:
//  0. a file uploaded again goes back to the part that has it (for its 3D
//     view) - after rules 1-3 when a drawing came with it,
//  1. the same part number in both file names,
//  2. the number the AI read on the drawing = the STEP's part number,
//  3. this upload had exactly one drawing (or email part) and one STEP,
//  4. a STEP uploaded on its own goes into the open part if that has none,
//  else a new part - flagged "please assign" when there are parts it
//  could belong to.
// `taken`: part ids already given a STEP of this same upload.
export function pickStepTarget({ parts, openId, fileName, step, batchSourceIds = [], stepCount = 1, taken = [] }) {
  const free = parts.filter((p) => !p.step && !taken.includes(p.id));
  const having = parts.filter((p) => isSameStep(p.step, step) && !taken.includes(p.id));
  // copies of a part share the file: the open one is meant, else the first
  const again = having.find((p) => p.id === openId) ?? having[0];
  if (again && !batchSourceIds.length) return { id: again.id, rule: "sameFile" };
  const one = (list) => (list.length === 1 ? list[0].id : null);

  const byFile = one(free.filter((p) => p.extraction?.fileName && sameFile(p.extraction.fileName, fileName)));
  if (byFile) return { id: byFile, rule: "fileName" };

  const stepNumbers = [stepPartNumber(step), step.productId, step.partName].filter((v) => normId(v));
  const byNumber = one(free.filter((p) => numbersOf(p).some((n) => stepNumbers.some((s) => sameNumber(n, s)))));
  if (byNumber) return { id: byNumber, rule: "partNumber" };

  if (batchSourceIds.length === 1 && stepCount === 1 && free.some((p) => p.id === batchSourceIds[0])) {
    return { id: batchSourceIds[0], rule: "onePair" };
  }

  if (again) return { id: again.id, rule: "sameFile" };

  if (!batchSourceIds.length) {
    const open = free.find((p) => p.id === openId);
    if (open) return { id: open.id, rule: "openPart" };
  }

  const couldBelong = free.some((p) => p.documentId || p.extraction?.status === "success");
  return { id: null, rule: "newPart", unassigned: couldBelong };
}
