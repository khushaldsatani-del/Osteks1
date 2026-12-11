// What one drop contains once its ZIP files and its email are opened:
// every drawing and STEP file, in order, and a clear message for anything
// that could not be used.
import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import SevenZip from "7z-wasm";
import { collectUpload, kindOf, nameList, openArchive, openPacked, originOf, unzipFile } from "../src/components/Upload/unpackFiles.js";

// each file its own bytes (its name), like real drawings - equal bytes
// mean the same file
const file = (name, size = 10) => new File([new TextEncoder().encode(name.padEnd(size, " "))], name);
const zipOf = async (name, entries) => {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(entries)) zip.file(path, content);
  return new File([await zip.generateAsync({ type: "uint8array" })], name);
};
const noEmail = async () => ({ files: [], problems: [] });
const names = (list) => list.map((f) => f.name);

test("file kinds by extension", () => {
  assert.equal(kindOf("a.PDF"), "drawing");
  assert.equal(kindOf("a.tif"), "drawing");
  assert.equal(kindOf("a.stp"), "step");
  assert.equal(kindOf("a.msg"), "email");
  assert.equal(kindOf("a.zip"), "zip");
  assert.equal(kindOf("a.docx"), null);
  assert.equal(nameList(["a", "b", "c", "d", "e", "f"]), "a, b, c, d (+2)");
});

test("a ZIP of STEP files: each one comes out on its own, other files are named", async () => {
  const zip = await zipOf("parts.zip", {
    "parts/5Q0802123.stp": "ISO-10303-21; 123",
    "parts/5Q0802124.step": "ISO-10303-21; 124",
    "parts/readme.txt": "hello",
    "__MACOSX/parts/._5Q0802123.stp": "x",
  });
  const found = await collectUpload([zip], { readEmail: noEmail });
  assert.deepEqual(names(found.steps), ["5Q0802123.stp", "5Q0802124.step"]);
  assert.deepEqual(originOf(found.steps[0]), { zip: "parts.zip", email: null });
  assert.deepEqual(found.problems, [{ key: "unpack.ignored", vars: { files: "readme.txt" } }]);
});

test("a ZIP inside a ZIP is opened too", async () => {
  const inner = await zipOf("inner.zip", { "a.stp": "x", "b.pdf": "%PDF" });
  const outer = await zipOf("outer.zip", { "inner.zip": new Uint8Array(await inner.arrayBuffer()) });
  const found = await collectUpload([outer], { readEmail: noEmail });
  assert.deepEqual(names(found.steps), ["a.stp"]);
  assert.deepEqual(names(found.drawings), ["b.pdf"]);
});

test("a damaged or empty ZIP gives a message that says what to do", async () => {
  const damaged = await unzipFile(file("broken.zip", 50));
  assert.deepEqual(damaged.problems, [{ key: "unpack.zipDamaged", vars: { file: "broken.zip" } }]);
  const empty = await unzipFile(await zipOf("docs.zip", { "terms.docx": "x" }));
  assert.deepEqual(empty.problems, [{ key: "unpack.zipEmpty", vars: { file: "docs.zip" } }]);
});

test("the email's drawings and ZIP of STEP files are taken, after the dropped ones", async () => {
  const stepZip = await zipOf("steps.zip", { "x.stp": "x", "y.stp": "y" });
  const readEmail = async () => ({ files: [file("drawing.png"), stepZip], problems: [] });
  const found = await collectUpload([file("own.pdf"), file("Anfrage.msg"), file("own.stp")], { readEmail });
  assert.equal(found.email.name, "Anfrage.msg");
  assert.deepEqual(names(found.drawings), ["own.pdf", "drawing.png"]);
  assert.deepEqual(names(found.steps), ["own.stp", "x.stp", "y.stp"]);
  assert.deepEqual(found.problems, []);
});

test("problems reading the email are passed on; the email itself is still used", async () => {
  const readEmail = async (email) => ({ files: [], problems: [{ key: "unpack.emailOffline", vars: { file: email.name } }] });
  const found = await collectUpload([file("Anfrage.eml")], { readEmail });
  assert.equal(found.email.name, "Anfrage.eml");
  assert.deepEqual(found.problems, [{ key: "unpack.emailOffline", vars: { file: "Anfrage.eml" } }]);
});

test("a second email, a file too big and unknown files are all reported", async () => {
  const big = file("huge.stp");
  Object.defineProperty(big, "size", { value: 501 * 1024 * 1024 }); // over the STEP worker's 500 MB
  const found = await collectUpload([file("a.eml"), file("b.msg"), big, file("list.xlsx")], { readEmail: noEmail });
  assert.equal(found.email.name, "a.eml");
  assert.deepEqual(found.steps, []);
  assert.deepEqual(
    found.problems.map((p) => p.key),
    ["unpack.oneEmail", "unpack.fileTooBig", "unpack.ignored"]
  );
});

// 7-Zip in node finds its WebAssembly file by itself
const load = (options) => SevenZip(options);
const unpack = (file, options = {}) => openPacked(file, { load, ...options, openInner: (inner, o) => unpack(inner, o) });
const sevenZipOf = async (name, entries, extra = []) => {
  const tool = await SevenZip({ print: () => {}, printErr: () => {} });
  tool.FS.mkdir("/in");
  for (const [path, content] of Object.entries(entries)) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      try { tool.FS.mkdir(`/in/${parts.slice(0, i).join("/")}`); } catch { /* exists */ }
    }
    tool.FS.writeFile(`/in/${path}`, content);
  }
  tool.FS.chdir("/in");
  tool.callMain(["a", "/out.7z", ...Object.keys(entries).map((p) => p.split("/")[0]).filter((v, i, a) => a.indexOf(v) === i), "-y", ...extra]);
  return new File([tool.FS.readFile("/out.7z")], name);
};

test("a 7z of STEP files (like Zeichnungen.7z): each one comes out on its own", async () => {
  const archive = await sevenZipOf("Zeichnungen.7z", {
    "Zeichnungen/9635345__L__1_A_5P.stp": "ISO-10303-21; 9635345",
    "Zeichnungen/5A66D28  N  1 A 5P.stp": "ISO-10303-21; 5A66D28",
    "Zeichnungen/liste.xlsx": "x",
  });
  const found = await collectUpload([archive], { readEmail: noEmail, unpack });
  assert.deepEqual(names(found.steps), ["5A66D28  N  1 A 5P.stp", "9635345__L__1_A_5P.stp"]);
  assert.deepEqual(originOf(found.steps[0]), { zip: "Zeichnungen.7z", email: null });
  assert.deepEqual(found.problems, [{ key: "unpack.ignored", vars: { files: "liste.xlsx" } }]);
});

test("a password-protected 7z says so - with or without a hidden file list", async () => {
  for (const extra of [["-psecret"], ["-psecret", "-mhe=on"]]) {
    const archive = await sevenZipOf("geheim.7z", { "a.stp": "x" }, extra);
    const found = await openArchive(archive, { load });
    assert.deepEqual(found.files, []);
    assert.deepEqual(found.problems, [{ key: "unpack.archivePassword", vars: { file: "geheim.7z" } }]);
  }
});

test("a damaged 7z, an empty one and a missing 7-Zip reader each get their own message", async () => {
  const damaged = await openArchive(file("kaputt.7z", 80), { load });
  assert.deepEqual(damaged.problems, [{ key: "unpack.archiveDamaged", vars: { file: "kaputt.7z" } }]);
  const empty = await openArchive(await sevenZipOf("docs.7z", { "terms.docx": "x" }), { load });
  assert.deepEqual(empty.problems, [{ key: "unpack.zipEmpty", vars: { file: "docs.7z" } }]);
  const offline = await openArchive(file("a.7z"), { load: async () => { throw new Error("no wasm"); } });
  assert.deepEqual(offline.problems, [{ key: "unpack.archiveNoReader", vars: { file: "a.7z" } }]);
});

test("a 7z inside a ZIP is opened too", async () => {
  const inner = await sevenZipOf("steps.7z", { "x.stp": "x" });
  const outer = await zipOf("outer.zip", { "steps.7z": new Uint8Array(await inner.arrayBuffer()) });
  const found = await collectUpload([outer], { readEmail: noEmail, unpack });
  assert.deepEqual(names(found.steps), ["x.stp"]);
});

test("the email's 7z is opened and its unused attachments are named", async () => {
  const archive = await sevenZipOf("Zeichnungen.7z", { "a.stp": "x", "b.stp": "y" });
  const readEmail = async () => ({ files: [archive], ignored: ["Zusammenfassung KTL.xlsx"], problems: [] });
  const found = await collectUpload([file("Preisanfrage.msg")], { readEmail, unpack });
  assert.deepEqual(names(found.steps), ["a.stp", "b.stp"]);
  assert.deepEqual(found.problems, [{ key: "unpack.ignored", vars: { files: "Zusammenfassung KTL.xlsx" } }]);
});

test("a file dropped and also attached to the email is read once", async () => {
  const drawing = new File(["%PDF drawing 1"], "A9613178209_3.tif");
  const step = new File(["ISO-10303-21; part"], "A9613178209_2.stp");
  const readEmail = async () => ({
    files: [new File(["%PDF drawing 1"], "A9613178209_3.tif"), new File(["%PDF drawing 2"], "A9613179309_2.tif"), new File(["ISO-10303-21; part"], "other name.stp")],
    problems: [],
  });
  const found = await collectUpload([drawing, step, file("Anfrage.msg")], { readEmail });
  assert.deepEqual(names(found.drawings), ["A9613178209_3.tif", "A9613179309_2.tif"]);
  assert.equal(found.drawings[0], drawing, "the dropped one is kept");
  assert.deepEqual(names(found.steps), ["A9613178209_2.stp"]);
  // same name, other content: two different files
  const twoOfOneName = await collectUpload([new File(["a"], "x.pdf"), new File(["b"], "x.pdf")], { readEmail: noEmail });
  assert.equal(twoOfOneName.drawings.length, 2);
});
