// How long a STEP file will take - for the progress card, so a 150 MB file
// says "about 6 min" up front instead of a bar that seems stuck.
// Rough numbers measured on the live site (2026-12-12): the page sends the
// file gzip-compressed (~4x smaller) at ~0.6 MB/s, the STEP worker needs
// ~30 s to start, and reading takes ~1.6-5 s per MB depending on how
// complex the part is (many holes and bends = slower).

const MB = 1024 * 1024;
// Files over this go to the STEP worker (extractStep.js) - "large" here too
export const STEP_WORKER_FROM_BYTES = 25 * MB;
const UPLOAD_S_PER_MB = 0.4;
const WORKER_START_S = 30;
const READ_S_PER_MB = 2.5;
// a part can be simpler or more complex than average: shown as a range
const LOW = 0.7;
const HIGH = 1.5;

export const isLargeStep = (bytes) => bytes > STEP_WORKER_FROM_BYTES;

// seconds: reading alone, and everything (upload, worker start, reading)
export function stepEstimate(bytes) {
  const mb = bytes / MB;
  const reading = Math.max(3, mb * READ_S_PER_MB);
  const total = mb * UPLOAD_S_PER_MB + (isLargeStep(bytes) ? WORKER_START_S : 0) + reading;
  return { reading, total };
}

// Texts as translation keys + values (offerBuilder.step.time.*), so the
// page can show them in English or German.
export function durationText(seconds) {
  if (seconds < 60) return { key: "underMinute", vars: {} };
  return { key: "minutes", vars: { n: Math.round(seconds / 60) } };
}

export function rangeText(seconds) {
  if (seconds * HIGH < 60) return { key: "underMinute", vars: {} };
  const low = Math.max(1, Math.round((seconds * LOW) / 60));
  const high = Math.max(low + 1, Math.round((seconds * HIGH) / 60));
  return { key: "minuteRange", vars: { low, high } };
}

export function sizeText(bytes) {
  const mb = bytes / MB;
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Bar position: steady towards `to` over the expected time, then creeping
// on towards 97 % - it never sits still, and never claims to be done.
export function towards(elapsed, expected, from, to) {
  if (elapsed <= expected) return from + ((to - from) * elapsed) / expected;
  return to + (97 - to) * (1 - Math.exp(-(elapsed - expected) / expected));
}
