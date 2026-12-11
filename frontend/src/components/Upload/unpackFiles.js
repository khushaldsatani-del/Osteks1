// What one drop really contains: the drawings and STEP files it holds -
// also those inside ZIP / 7z / RAR archives and inside the email
// (attachments, pictures in its text, archives attached to it) - so each
// one runs through the
// normal upload one at a time. Logos and social media icons in the email
// are left out by the server (services/email_files.py). Every problem is
// a { key, vars } message for the page (offerBuilder "unpack.*"), saying
// what went wrong and what to do.

export const DRAWING_EXTENSIONS = ["pdf", "png", "jpg", "jpeg", "tif", "tiff"];
export const EMAIL_EXTENSIONS = ["eml", "msg"];
export const STEP_EXTENSIONS = ["step", "stp"];
export const ZIP_EXTENSIONS = ["zip"];
// opened with 7-Zip (WebAssembly, loaded only when such a file comes)
export const ARCHIVE_EXTENSIONS = ["7z", "rar"];

// the server's limits (main.py: 30 MB per drawing)
const MAX_DRAWING_MB = 30;
// the STEP worker's limit (services/step_jobs.py); without a worker the
// server reads up to 80 MB and extractStep.js says "too big" above that
const MAX_STEP_MB = 500;
// an archive that unpacks to more than this is not opened in the browser
const MAX_UNZIPPED_MB = 500;

const MB = 1024 * 1024;
const MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", tif: "image/tiff", tiff: "image/tiff" };

export const extensionOf = (name) => (String(name).includes(".") ? String(name).split(".").pop().toLowerCase() : "");
const baseName = (path) => String(path).split("/").pop();

export function kindOf(name) {
  const ext = extensionOf(name);
  if (DRAWING_EXTENSIONS.includes(ext)) return "drawing";
  if (EMAIL_EXTENSIONS.includes(ext)) return "email";
  if (STEP_EXTENSIONS.includes(ext)) return "step";
  if (ZIP_EXTENSIONS.includes(ext)) return "zip";
  if (ARCHIVE_EXTENSIONS.includes(ext)) return "archive";
  return null;
}

// "a.pdf, b.pdf, c.pdf and 4 more" - a message stays readable
export function nameList(names, shown = 4) {
  const list = names.slice(0, shown).join(", ");
  return names.length > shown ? `${list} (+${names.length - shown})` : list;
}

// Where a file of this drop came from, for the list before "Confirm"
const origins = new WeakMap();
export const originOf = (file) => origins.get(file) ?? null;

const fileFrom = (bytes, name, origin) => {
  const file = new File([bytes], name, { type: MIME[extensionOf(name)] ?? "application/octet-stream" });
  origins.set(file, origin);
  return file;
};

const isPacked = (kind) => kind === "zip" || kind === "archive";

// One ZIP (and an archive inside it) -> its drawings and STEP files, in order.
export async function unzipFile(file, { depth = 0, openInner = openPacked } = {}) {
  const found = { files: [], ignored: [], problems: [] };
  let zip;
  try {
    const { default: JSZip } = await import("jszip");
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    found.problems.push({ key: "unpack.zipDamaged", vars: { file: file.name } });
    return found;
  }
  const entries = Object.values(zip.files).filter((entry) => {
    const name = baseName(entry.name);
    return !entry.dir && name && !name.startsWith(".") && !entry.name.startsWith("__MACOSX/");
  });
  const unpackedSize = entries.reduce((sum, entry) => sum + (entry._data?.uncompressedSize ?? 0), 0);
  if (unpackedSize > MAX_UNZIPPED_MB * MB) {
    found.problems.push({ key: "unpack.zipTooBig", vars: { file: file.name, max: MAX_UNZIPPED_MB } });
    return found;
  }
  for (const entry of entries) {
    const name = baseName(entry.name);
    const kind = kindOf(name);
    if (kind !== "drawing" && kind !== "step" && !(isPacked(kind) && depth === 0)) {
      found.ignored.push(name);
      continue;
    }
    let bytes;
    try {
      // eslint-disable-next-line no-await-in-loop
      bytes = await entry.async("uint8array");
    } catch {
      found.problems.push({ key: "unpack.zipDamaged", vars: { file: file.name } });
      return found;
    }
    const inner = fileFrom(bytes, name, { zip: file.name, email: originOf(file)?.email ?? null });
    if (isPacked(kind)) {
      // eslint-disable-next-line no-await-in-loop
      const nested = await openInner(inner, { depth: depth + 1 });
      found.files.push(...nested.files);
      found.ignored.push(...nested.ignored);
      found.problems.push(...nested.problems);
    } else {
      found.files.push(inner);
    }
  }
  if (!found.files.length && !found.problems.length) found.problems.push({ key: "unpack.zipEmpty", vars: { file: file.name } });
  return found;
}

// 7-Zip for .7z and .rar. The WebAssembly file (1.6 MB) is fetched only
// when an archive like that is dropped; the tests pass their own loader.
async function loadSevenZip(options) {
  const [{ default: SevenZip }, { default: wasmUrl }] = await Promise.all([import("7z-wasm"), import("7z-wasm/7zz.wasm?url")]);
  return SevenZip({ ...options, locateFile: () => wasmUrl });
}

// Archives are opened without a password; a protected one fails instead of
// waiting for input that never comes.
const NO_PASSWORD = "-pOSTEKS-NO-PASSWORD";

// One 7-Zip command in its own fresh instance (7-Zip keeps state between
// runs); what it printed tells what went wrong.
async function sevenZip(load, archive, args) {
  const lines = [];
  const tool = await load({ print: (line) => lines.push(line), printErr: (line) => lines.push(line) });
  tool.FS.writeFile("/archive", archive);
  let crashed = false;
  try {
    tool.callMain(args);
  } catch {
    crashed = true; // 7-Zip stops this way on an encrypted file list
  }
  return { tool, lines, crashed };
}

const listedFiles = (lines) => {
  // "l -slt" prints the archive itself, a "----------" line, then one
  // block per file
  const files = lines.join("\n").split(/^-{10}$/m)[1] ?? "";
  const blocks = files.split(/\n(?=Path = )/).filter((block) => block.includes("Path = "));
  return blocks.map((block) => ({
    size: Number(block.match(/^Size = (\d+)/m)?.[1] ?? 0),
    encrypted: /^Encrypted = \+/m.test(block),
  }));
};

const filesIn = (fs, dir) =>
  fs
    .readdir(dir)
    .filter((name) => name !== "." && name !== "..")
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .flatMap((name) => {
      const path = `${dir}/${name}`;
      return fs.isDir(fs.stat(path).mode) ? filesIn(fs, path) : [path];
    });

// One 7z / RAR archive (and a ZIP or archive inside it) -> its drawings and
// STEP files, in order.
export async function openArchive(file, { depth = 0, load = loadSevenZip, openInner = openPacked } = {}) {
  const found = { files: [], ignored: [], problems: [] };
  const problem = (key, vars = {}) => found.problems.push({ key, vars: { file: file.name, ...vars } });
  const archive = new Uint8Array(await file.arrayBuffer());

  let listing;
  try {
    listing = await sevenZip(load, archive, ["l", "-slt", NO_PASSWORD, "/archive"]);
  } catch {
    problem("unpack.archiveNoReader");
    return found;
  }
  const unreadable = listing.lines.some((line) => /Cannot open the file as archive|Can not open the file as archive/i.test(line));
  if (unreadable) {
    problem("unpack.archiveDamaged");
    return found;
  }
  const entries = listedFiles(listing.lines);
  // an encrypted file list cannot even be listed without the password
  if (listing.crashed || entries.some((entry) => entry.encrypted)) {
    problem("unpack.archivePassword");
    return found;
  }
  const unpackedSize = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (unpackedSize > MAX_UNZIPPED_MB * MB) {
    problem("unpack.zipTooBig", { max: MAX_UNZIPPED_MB });
    return found;
  }

  let unpacked;
  try {
    unpacked = await sevenZip(load, archive, ["x", "/archive", "-o/out", "-y", NO_PASSWORD]);
  } catch {
    problem("unpack.archiveNoReader");
    return found;
  }
  let paths = [];
  try {
    paths = filesIn(unpacked.tool.FS, "/out");
  } catch {
    paths = []; // nothing came out at all
  }
  const failed = unpacked.crashed || unpacked.lines.some((line) => /^ERROR|Data Error|CRC Failed|Wrong password|Unexpected end/i.test(line.trim()));

  for (const path of paths) {
    const name = baseName(path);
    if (name.startsWith(".") || path.includes("/__MACOSX/")) continue;
    const kind = kindOf(name);
    if (kind !== "drawing" && kind !== "step" && !(isPacked(kind) && depth === 0)) {
      found.ignored.push(name);
      continue;
    }
    const inner = fileFrom(unpacked.tool.FS.readFile(path), name, { zip: file.name, email: originOf(file)?.email ?? null });
    if (isPacked(kind)) {
      // eslint-disable-next-line no-await-in-loop
      const nested = await openInner(inner, { depth: depth + 1 });
      found.files.push(...nested.files);
      found.ignored.push(...nested.ignored);
      found.problems.push(...nested.problems);
    } else {
      found.files.push(inner);
    }
  }

  if (failed) problem(found.files.length ? "unpack.archivePartly" : "unpack.archiveDamaged");
  else if (!found.files.length && !found.problems.length) problem("unpack.zipEmpty");
  return found;
}

// A ZIP is opened with JSZip (small, fast), 7z / RAR with 7-Zip
export function openPacked(file, options = {}) {
  return kindOf(file.name) === "zip" ? unzipFile(file, options) : openArchive(file, options);
}

const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

// The drawings, STEP files and ZIP files inside an email, read by the
// server (no AI). A server without this route (an older deployment) just
// means the email is used as before.
export async function filesFromEmail(email) {
  const found = { files: [], problems: [] };
  // loaded here, not at the top: the tests run these helpers outside Vite
  const { BACKEND_URL } = await import("../../config");
  const body = new FormData();
  body.append("email", email);
  let response;
  try {
    response = await fetch(`${BACKEND_URL}/api/emails/files`, { method: "POST", body });
  } catch {
    found.problems.push({ key: "unpack.emailOffline", vars: { file: email.name } });
    return found;
  }
  if (response.status === 404 || response.status === 405) return found;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = { too_big: "emailTooBig", files_too_big: "emailFilesTooBig" }[data.error] ?? "emailNotReadable";
    found.problems.push({ key: `unpack.${code}`, vars: { file: email.name } });
    return found;
  }
  found.files = (Array.isArray(data.files) ? data.files : []).map((f) => fileFrom(fromBase64(f.data), f.name, { email: email.name }));
  // attachments like Excel or Word lists - named so nobody looks for them
  found.ignored = Array.isArray(data.ignored) ? data.ignored : [];
  return found;
}

// Everything one drop holds, sorted: drawings, STEP files (dropped ones
// first, then those from ZIP files and the email), the email, the files
// that cannot be used, and the problems found on the way.
// Files with the very same bytes, the first one kept. The name alone is
// not enough: a saved attachment often has a different name than in the
// email, and two different drawings can share one name.
async function withoutCopies(files) {
  const kept = [];
  for (const file of files) {
    const sameSize = kept.filter((k) => k.size === file.size);
    let copy = false;
    for (const k of sameSize) {
      // eslint-disable-next-line no-await-in-loop
      if (await sameBytes(k, file)) {
        copy = true;
        break;
      }
    }
    if (!copy) kept.push(file);
  }
  return kept;
}

async function sameBytes(a, b) {
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  if (u.length !== v.length) return false;
  for (let i = 0; i < u.length; i += 1) if (u[i] !== v[i]) return false;
  return true;
}

export async function collectUpload(input, { readEmail = filesFromEmail, unpack = openPacked } = {}) {
  const out = { drawings: [], steps: [], email: null, ignored: [], problems: [] };
  const zips = [];
  const emails = [];
  const tooBig = [];

  const take = (file) => {
    const kind = kindOf(file.name);
    if (kind === "drawing") {
      if (file.size > MAX_DRAWING_MB * MB) tooBig.push({ file: file.name, max: MAX_DRAWING_MB });
      else out.drawings.push(file);
    } else if (kind === "step") {
      if (file.size > MAX_STEP_MB * MB) tooBig.push({ file: file.name, max: MAX_STEP_MB });
      else out.steps.push(file);
    } else if (isPacked(kind)) zips.push(file);
    else if (kind === "email") emails.push(file);
    else out.ignored.push(file.name);
  };

  Array.from(input || []).forEach(take);
  out.email = emails[0] ?? null;
  if (emails.length > 1) out.problems.push({ key: "unpack.oneEmail", vars: { files: nameList(emails.slice(1).map((f) => f.name)) } });

  // one after another - a big archive is opened while nothing else runs
  const open = async (zip) => {
    const found = await unpack(zip);
    found.files.forEach(take);
    out.ignored.push(...found.ignored);
    out.problems.push(...found.problems);
  };
  for (const zip of zips) {
    // eslint-disable-next-line no-await-in-loop
    await open(zip);
  }

  if (out.email) {
    const found = await readEmail(out.email);
    out.problems.push(...found.problems);
    out.ignored.push(...(found.ignored ?? []));
    for (const file of found.files) {
      // eslint-disable-next-line no-await-in-loop
      if (isPacked(kindOf(file.name))) await open(file);
      else take(file);
    }
  }

  // the same drawing / STEP file dropped and also attached to the email
  // (or in a ZIP as well) is read once - not two parts, not two AI calls
  out.drawings = await withoutCopies(out.drawings);
  out.steps = await withoutCopies(out.steps);

  tooBig.forEach((vars) => out.problems.push({ key: "unpack.fileTooBig", vars }));
  if (out.ignored.length) out.problems.push({ key: "unpack.ignored", vars: { files: nameList(out.ignored) } });
  return out;
}

// Whether opening this drop takes a moment (a ZIP or an email to read)
export const needsUnpacking = (input) => Array.from(input || []).some((f) => ["zip", "archive", "email"].includes(kindOf(f.name)));
