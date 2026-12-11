import { BACKEND_URL } from "../../config";

// One STEP (3D) file -> the server's geometry answer (services/step_reader.py,
// no AI). Errors come back as codes the page translates: wrong_type,
// too_big, not_readable, no_geometry, unavailable, network.
export class StepReadError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Cloud Run refuses any request over 32 MB before it reaches the server,
// so STEP files go gzip-compressed (STEP text shrinks ~5-8x); the server
// unpacks them. Kept a little under 32 MB for the form's own bytes.
const MAX_SENT_BYTES = 31 * 1024 * 1024;

async function gzipped(file) {
  if (typeof CompressionStream === "undefined") return null;
  return new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob();
}

export async function extractStep(file) {
  const body = new FormData();
  const packed = await gzipped(file).catch(() => null);
  if (packed) {
    body.append("file", packed, file.name);
    body.append("gzipped", "true");
  } else {
    body.append("file", file);
  }
  if ((packed ?? file).size > MAX_SENT_BYTES) throw new StepReadError("too_big");
  let response;
  try {
    response = await fetch(`${BACKEND_URL}/api/extract-step`, { method: "POST", body });
  } catch {
    throw new StepReadError("network");
  }
  const data = await response.json().catch(() => ({}));
  // 413 without a JSON body: Cloud Run's own size limit, not the server's
  if (response.status === 413) throw new StepReadError("too_big");
  if (!response.ok) throw new StepReadError(typeof data.error === "string" ? data.error : "not_readable");
  data.clean_name = await stepPartName(data.part_name || data.product_id, file.name);
  return data;
}

// The part name in the CAD product line, picked by the AI on the server
// ("9635347 ZB LI HALTER FPM BEV L 1 A ..." -> "HALTER FPM BEV L"); right
// after the file's own reading, so STEP files stay one at a time. null =
// not answered (older server, offline): the page keeps the line as before.
async function stepPartName(productLine, fileName) {
  if (!productLine) return "";
  try {
    const response = await fetch(`${BACKEND_URL}/api/step-name`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productLine, fileName }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data.name === "string" ? data.name : null;
  } catch {
    return null;
  }
}

// Rough reading time: OpenCascade needs about 1.6 s per MB (measured on
// real customer files: 11 MB ~17 s, 19 MB ~32 s), at least a second.
export const expectedStepSeconds = (bytes) => Math.max(1, (bytes / (1024 * 1024)) * 1.6);
