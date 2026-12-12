import { BACKEND_URL } from "../../config";
import { STEP_WORKER_FROM_BYTES } from "./stepTime";

// One STEP (3D) file -> the server's geometry answer (services/step_reader.py,
// no AI). Errors come back as codes the page translates: wrong_type,
// too_big, too_complex, too_slow, not_readable, no_geometry, unavailable,
// network.
export class StepReadError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const MB = 1024 * 1024;
// Cloud Run refuses any request over 32 MB before it reaches the server,
// so STEP files go gzip-compressed (STEP text shrinks ~4x); the server
// unpacks them. Kept a little under 32 MB for the form's own bytes.
const MAX_SENT_BYTES = 31 * MB;
// Bigger files (STEP_WORKER_FROM_BYTES) go to the STEP worker when one is
// set up (a separate machine with much more memory, services/step_jobs.py)
// - the main server stays free for everyone else. Smaller ones are quicker
// read directly.
// pieces of the compressed file sent to the worker, one request each
const PART_BYTES = 16 * MB;
const POLL_MS = 3000;
// the worker gives up after ~55 min; the page waits a little longer
const WORKER_WAIT_MS = 75 * 60 * 1000;

async function gzipped(file) {
  if (typeof CompressionStream === "undefined") return null;
  return new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob();
}

let configPromise = null;
// { available, directMb, maxMb } - asked once per page load; an old server
// without the worker answers 404, which means "read directly, up to 80 MB"
function stepJobConfig() {
  configPromise ??= fetch(`${BACKEND_URL}/api/step-jobs/config`)
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}))
    .then((config) => ({ available: config.available === true, directMb: config.directMb ?? 80, maxMb: config.maxMb ?? 80 }));
  return configPromise;
}

async function call(path, options) {
  let response;
  try {
    response = await fetch(`${BACKEND_URL}${path}`, options);
  } catch {
    throw new StepReadError("network");
  }
  const data = await response.json().catch(() => ({}));
  // 413 without a JSON body: Cloud Run's own size limit, not the server's
  if (response.status === 413) throw new StepReadError("too_big");
  if (!response.ok) throw new StepReadError(typeof data.error === "string" ? data.error : "not_readable");
  return data;
}

// The main server reads one STEP file at a time (and has little memory), so
// files read directly take turns even when the page reads several big files
// on the STEP worker at once.
let directTurn = Promise.resolve();
function oneAtATime(task) {
  const run = directTurn.then(task, task);
  directTurn = run.catch(() => {});
  return run;
}

async function readDirectly(file, packed, onProgress) {
  onProgress?.({ phase: "wait" });
  return oneAtATime(() => {
    onProgress?.({ phase: "direct" });
    return sendDirectly(file, packed);
  });
}

async function sendDirectly(file, packed) {
  const body = new FormData();
  if (packed) {
    body.append("file", packed, file.name);
    body.append("gzipped", "true");
  } else {
    body.append("file", file);
  }
  if ((packed ?? file).size > MAX_SENT_BYTES) throw new StepReadError("too_big");
  return call("/api/extract-step", { method: "POST", body });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The worker's answer can be far bigger than one response may be (Cloud Run:
// 32 MB), so it comes compressed in pieces; joined and unpacked here. The
// job is deleted only once the answer is complete - until then the pieces
// can be fetched again.
async function fetchWorkerResult(jobId, parts) {
  const pieces = [];
  for (let index = 0; index < parts; index += 1) {
    let response;
    // a short network hiccup must not throw away a 20-minute reading
    for (let attempt = 1; !response; attempt += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop
        response = await fetch(`${BACKEND_URL}/api/step-jobs/${jobId}/result/${index}`);
      } catch {
        if (attempt >= 5) throw new StepReadError("network");
        // eslint-disable-next-line no-await-in-loop
        await wait(POLL_MS);
      }
    }
    if (!response.ok) throw new StepReadError("not_readable");
    // eslint-disable-next-line no-await-in-loop
    pieces.push(await response.blob());
  }
  let result;
  try {
    const unpacked = new Blob(pieces).stream().pipeThrough(new DecompressionStream("gzip"));
    result = await new Response(unpacked).json();
  } catch {
    throw new StepReadError("not_readable");
  }
  // nothing to wait for: a job the page never deletes is swept after a day
  fetch(`${BACKEND_URL}/api/step-jobs/${jobId}`, { method: "DELETE" }).catch(() => {});
  return result;
}

async function readWithWorker(file, packed, onProgress) {
  const json = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const { jobId } = await call("/api/step-jobs", json({ fileName: file.name }));
  const parts = Math.max(1, Math.ceil(packed.size / PART_BYTES));
  for (let index = 0; index < parts; index += 1) {
    onProgress?.({ phase: "upload", percent: (index / parts) * 100 });
    const piece = packed.slice(index * PART_BYTES, (index + 1) * PART_BYTES);
    // eslint-disable-next-line no-await-in-loop
    await call(`/api/step-jobs/${jobId}/parts/${index}`, { method: "PUT", body: piece });
  }
  onProgress?.({ phase: "queued" });
  await call(`/api/step-jobs/${jobId}/start`, json({ parts }));
  const until = Date.now() + WORKER_WAIT_MS;
  let misses = 0;
  while (Date.now() < until) {
    // eslint-disable-next-line no-await-in-loop
    await wait(POLL_MS);
    let answer;
    try {
      // eslint-disable-next-line no-await-in-loop
      answer = await call(`/api/step-jobs/${jobId}`);
      misses = 0;
    } catch (error) {
      // a short network hiccup must not end a 20-minute reading
      misses += 1;
      if (error.code !== "network" || misses > 20) throw error;
      continue;
    }
    if (answer.state === "done") return fetchWorkerResult(jobId, answer.parts);
    if (answer.state === "failed") throw new StepReadError(answer.error || "not_readable");
    onProgress?.({ phase: answer.state === "running" ? "running" : "queued" });
  }
  throw new StepReadError("too_slow");
}

// The geometry of one STEP file, without the AI name (stepPartName) - so
// several big files can be read at the same time while the AI still only
// ever answers one at a time. onProgress({ phase, percent }): "wait" /
// "direct" on the main server; "upload" / "queued" / "running" on the
// STEP worker.
export async function readStep(file, onProgress) {
  const config = await stepJobConfig();
  const packed = await gzipped(file).catch(() => null);
  const worker = config.available && packed && file.size <= config.maxMb * MB;
  let data;
  if (worker && file.size > STEP_WORKER_FROM_BYTES) {
    data = await readWithWorker(file, packed, onProgress);
  } else {
    if (file.size > config.directMb * MB) throw new StepReadError("too_big");
    try {
      data = await readDirectly(file, packed, onProgress);
    } catch (error) {
      // too heavy for the main server's memory: the worker has more
      if (!(worker && error.code === "too_complex")) throw error;
      data = await readWithWorker(file, packed, onProgress);
    }
  }
  return data;
}

// The part name in the CAD product line, picked by the AI on the server
// ("9635347 ZB LI HALTER FPM BEV L 1 A ..." -> "HALTER FPM BEV L"). The
// page asks for one name at a time, in file order. null = not answered
// (older server, offline): the page keeps the line as before.
export async function stepPartName(productLine, fileName) {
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
