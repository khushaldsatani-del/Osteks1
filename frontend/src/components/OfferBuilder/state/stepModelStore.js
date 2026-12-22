// The 3D model of a STEP file on the server (backend/services/step_models.py):
// stored compressed under an id the page makes up itself, kept for 30 days.
// Problems come back as codes the page translates (step.model.err.*):
// network, storage, unavailable, too_big, damaged, unsupported, not_found,
// expired.

export const STEP_MODEL_DAYS = 30; // keep in sync with step_models.py's KEEP_DAYS
const MAX_BYTES = 30 * 1024 * 1024; // step_models.py's MAX_MODEL_BYTES
const TIMEOUT_MS = 2 * 60 * 1000;
// a short hiccup is not worth bothering the user with
const RETRY_AFTER_MS = [1500, 5000];
const WORTH_RETRYING = new Set(["network", "storage"]);
const SERVER_CODES = new Set(["storage", "unavailable", "too_big", "damaged", "not_found", "expired"]);

export class StepModelError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// trying the same again can help (the others need the file once more)
export const canRetry = (code) => WORTH_RETRYING.has(code) || code === "unavailable";

// 32 hex characters. Not crypto.randomUUID: that one is missing when the
// page is opened over plain http from another computer.
export const newModelId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

// The day a part's model is deleted; null for a part without a stored one
export const modelExpiry = (step) => {
  const saved = Date.parse(step?.modelAt ?? "");
  return step?.modelId && Number.isFinite(saved) ? new Date(saved + STEP_MODEL_DAYS * 24 * 60 * 60 * 1000) : null;
};

const isModel = (data) => Array.isArray(data?.bodies) && data.bodies.length > 0 && data.bodies.every((b) => Array.isArray(b?.mesh?.positions) && Array.isArray(b.mesh.indices));

export async function packModel(result) {
  if (typeof CompressionStream === "undefined") throw new StepModelError("unsupported");
  try {
    return await new Response(new Blob([JSON.stringify(result)]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  } catch {
    // e.g. too long for one string
    throw new StepModelError("too_big");
  }
}

export async function unpackModel(blob) {
  if (typeof DecompressionStream === "undefined") throw new StepModelError("unsupported");
  let data;
  try {
    data = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).json();
  } catch {
    throw new StepModelError("damaged");
  }
  if (!isModel(data)) throw new StepModelError("damaged");
  return data;
}

async function request(url, options, read) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) return await read(response);
  } catch {
    throw new StepModelError("network");
  }
  const { error } = await response.json().catch(() => ({}));
  if (SERVER_CODES.has(error)) throw new StepModelError(error);
  // no code of its own: a gateway in front of the server, or an older
  // server that does not know these addresses yet
  if (response.status === 413) throw new StepModelError("too_big");
  throw new StepModelError(response.status >= 500 ? "storage" : "unavailable");
}

async function withRetries(task, wait) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await task();
    } catch (error) {
      if (attempt >= RETRY_AFTER_MS.length || !WORTH_RETRYING.has(error.code)) throw error;
      // eslint-disable-next-line no-await-in-loop
      await wait(RETRY_AFTER_MS[attempt]);
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function saveStepModel(baseUrl, id, result, wait = sleep) {
  const packed = await packModel(result);
  if (packed.size > MAX_BYTES) throw new StepModelError("too_big");
  await withRetries(() => request(`${baseUrl}/api/step-models/${id}`, { method: "PUT", body: packed }, (r) => r.text()), wait);
}

export async function loadStepModel(baseUrl, id, wait = sleep) {
  return unpackModel(await withRetries(() => request(`${baseUrl}/api/step-models/${id}`, {}, (r) => r.blob()), wait));
}
