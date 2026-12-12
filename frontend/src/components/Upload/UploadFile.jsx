import React, { useEffect, useRef, useState } from "react";
import { UploadCloud, Image as ImageIcon, CircleHelp, Mail, X, Box } from "lucide-react";
import { useTranslation } from "../../i18n/LanguageContext";
import UploadInfoModal from "./UploadInfoModal";
import ExtractionProgressToast from "../Extraction/ExtractionProgressToast";
import { createExtractionProgress } from "../Extraction/extractionProgress";
import { streamExtract, streamExtractEmail, ExtractionNetworkError } from "../Extraction/streamExtract";
import { readStep, stepPartName } from "./extractStep";
import { STEP_PARALLEL, batchSecondsLeft, durationText, isLargeStep, rangeText, sizeText, stepEstimate, towards } from "./stepTime";
import { uploadMode } from "./uploadMode";
import { STEP_EXTENSIONS, collectUpload, extensionOf, nameList, needsUnpacking, originOf } from "./unpackFiles";
import "./upload.css";

const COMBINED_ACCEPT = ".pdf,.png,.jpg,.jpeg,.tif,.tiff,.eml,.msg,.step,.stp,.zip,.7z,.rar";
// 3D CAD files: read on the server without AI (exact surface, weight,
// thickness) - after the drawings / email of the same drop, so the part
// numbers the AI read can pair them (see Documents.jsx's handleStepResult)
const MAX_STEP_FILES = 15;
const isStep = (file) => STEP_EXTENSIONS.includes(extensionOf(file.name));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// One drop zone for both the drawing(s) and the related email — files are
// sorted by extension, not by which slot they landed in. Up to 8 drawings
// can be picked/dropped in one go (`maxFiles`, from Documents.jsx's
// remaining slot capacity) — they're still sent to the AI one at a time, in
// order, exactly like a single upload always was (see processDrawingFiles
// below), so extraction accuracy/behavior per image is unchanged; only the
// trigger (pick many at once vs. one at a time) is different. Each file's
// start/result/error is reported with its index within this batch
// (0, 1, 2…) via onExtractionStart/onExtractionResult/onExtractionError,
// and onBatchStart(count) fires once up front so Documents.jsx can create
// the right number of image slots before the first result comes back. The
// email is purely staged here (emailFile/onEmailFileChange are controlled
// by Documents.jsx) and only actually uploaded once the first (parent)
// drawing's extraction succeeds — see Documents.jsx's handleExtractionResult
// for that orchestration and the business rule it enforces: no successful
// extraction, no stored email, ever.
const UploadFile = ({
  onExtractionStart,
  onExtractionResult,
  onExtractionError,
  onExtractionSkip,
  onBatchStart,
  onStepBatch,
  onStepResult,
  onStepError,
  onUploadDone,
  onNotice,
  // true while a confirmed upload runs (Work Place's "Clear all" waits)
  onBusyChange,
  maxFiles = 3,
  hasPartSource = false,
  emailFile,
  onEmailFileChange,
  emailStatus = "idle",
  emailError = "",
} = {}) => {
  const { t } = useTranslation();
  const EMAIL_STATUS_LABEL = {
    linking: t("upload.emailLinking"),
    linked: t("upload.emailAttached"),
    error: t("upload.emailNotAttached"),
  };
  const inputRef = useRef(null);

  // Tracks the currently-processing (or just-finished) file in this drop
  // zone's own preview — independent of which image slot/tab is active, so
  // this component no longer needs to remount per slot to stay correct.
  const [file, setFile] = useState(null);
  const [status, setStatus] = useState("idle");
  const [dragging, setDragging] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);

  // Files picked/dropped but not yet confirmed — nothing here has been sent
  // to the AI yet. mode "drawings" holds one or more drawings (email, if any
  // came along, is already staged via onEmailFileChange since attaching it
  // is not itself an AI call); mode "emailOnly" holds a single email that
  // would become the calculation source. Replaced wholesale by picking/
  // dropping again before confirming, cleared entirely on Confirm or Cancel.
  const [pending, setPending] = useState(null);
  // an email or ZIP file of the drop is being opened (before "Confirm")
  const [unpacking, setUnpacking] = useState(false);

  // Drawings of the current batch whose extraction failed (e.g. a dropped
  // connection to the AI) - { file, index, total }. "Try again" sends each
  // one again, one at a time, into the same image slot (same batch index).
  const [failedDrawings, setFailedDrawings] = useState([]);

  // The bottom-right progress card. `progressRef` holds the live model for
  // the drawing currently being extracted (fed real events by
  // extractDrawing below); `toast` is what actually renders, refreshed on a
  // short interval while a run is active because part of the model is
  // time-based (see extractionProgress.js) and must keep advancing between
  // server events. Overall progress across a multi-drawing batch is each
  // finished drawing's full share plus the current drawing's own progress.
  const progressRef = useRef(null);
  const [toast, setToast] = useState(null);

  const buildToast = (state, extra = {}) => {
    const run = progressRef.current;
    if (!run) return null;
    const filePercent = run.model.percent();
    return {
      state,
      percent: ((run.index * 100 + filePercent) / run.total),
      fileIndex: run.index,
      fileCount: run.total,
      fileName: run.fileName,
      stage: run.model.stage(),
      ...(run.stageLabel ? { stageLabel: run.stageLabel, fileOfLabel: run.fileOfLabel } : {}),
      ...(run.details ? { detailLines: run.details() } : {}),
      indeterminate: run.model.indeterminate(),
      ...extra,
    };
  };

  useEffect(() => {
    if (!toast || toast.state !== "running") return undefined;
    const interval = setInterval(() => setToast((current) => (current?.state === "running" ? buildToast("running") : current)), 250);
    return () => clearInterval(interval);
    // buildToast only reads progressRef, so re-creating the interval when
    // toast.state changes is all that's needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast?.state]);

  useEffect(() => {
    if (toast?.state !== "done" && toast?.state !== "error") return undefined;
    const timer = setTimeout(() => setToast(null), toast.state === "done" ? 2500 : 8000);
    return () => clearTimeout(timer);
  }, [toast?.state]);

  const extractDrawing = async (selectedFile, index, total = 1) => {
    setStatus("loading");
    onExtractionStart?.(selectedFile.name, index);

    const model = createExtractionProgress("drawing");
    progressRef.current = { model, index, total, fileName: selectedFile.name };
    setToast(buildToast("running"));

    try {
      const data = await streamExtract(selectedFile, {
        onUploadProgress: (loaded, size) => model.handleUploadProgress(loaded, size),
        onEvent: (event) => model.handleEvent(event),
      });

      setStatus("success");
      setFailedDrawings((prev) => prev.filter((item) => item.index !== index));
      const handled = onExtractionResult?.(data.summary, data.meta, index);
      // 100% only now — the extracted details have just been applied to the
      // slot (onExtractionResult's synchronous part sets its extraction
      // state to "success"), so the bar hitting 100 and the details
      // appearing are the same moment. Between drawings of a batch the card
      // simply carries on into the next one.
      model.finish();
      setToast(buildToast(index + 1 >= total ? "done" : "running"));
      // The next drawing starts only once this one is fully handled - that
      // can include the AI reading the attached email's customer, and AI
      // requests run one at a time. Its own errors are handled there.
      await Promise.resolve(handled).catch(() => {});
    } catch (error) {
      const isNetworkError = error instanceof ExtractionNetworkError;
      const message = isNetworkError ? t("upload.errorBackendUnreachable") : error.message;
      setStatus("error");
      setFailedDrawings((prev) => [...prev.filter((item) => item.index !== index), { file: selectedFile, index, total }]);
      onExtractionError?.(message, index);
      setToast(buildToast("error", { errorMessage: message }));
    }
  };

  // Drawings are extracted strictly one at a time, in order — the same
  // proven single-image pipeline just run in sequence, never in parallel,
  // so a drawing's accuracy never depends on how many others were picked
  // alongside it.
  const processDrawingFiles = async (drawings) => {
    setFailedDrawings([]);
    onBatchStart?.(drawings.length);
    for (let index = 0; index < drawings.length; index += 1) {
      setFile(drawings[index]);
      // eslint-disable-next-line no-await-in-loop
      await extractDrawing(drawings[index], index, drawings.length);
    }
  };

  const retryFailedDrawings = async () => {
    const retry = failedDrawings;
    setFailedDrawings([]);
    for (const item of retry) {
      setFile(item.file);
      // eslint-disable-next-line no-await-in-loop
      await extractDrawing(item.file, item.index, item.total);
    }
  };

  // STEP files of one drop. Big ones (over 25 MB) are read on the STEP
  // worker up to STEP_PARALLEL at the same time - each its own machine -
  // while small ones take turns on the main server. The results still reach
  // the offer in file order, and the AI part name is asked one file at a
  // time. `withSources`: drawings or an email came in the same drop, so a
  // STEP can pair with the part they filled. The progress card says in words
  // what is happening: size, time left, a note for large files.
  const timeText = ({ key, vars }) => t(`offerBuilder.step.time.${key}`, vars);
  const processStepFiles = async (steps, withSources) => {
    if (!steps.length) return;
    onStepBatch?.(steps.length, { withSources });
    setFile(steps[0]);
    setStatus("loading");
    const seconds = (since) => (Date.now() - since) / 1000;
    const files = steps.map((file) => ({
      file,
      estimate: stepEstimate(file.size),
      large: isLargeStep(file.size),
      // waiting | reading | done | failed
      state: "waiting",
      phase: { name: "wait", since: Date.now(), upload: 0 },
      started: 0,
    }));
    const single = files.length === 1;
    const totalBytes = files.reduce((sum, f) => sum + f.file.size, 0);
    const anyLarge = files.some((f) => f.large);
    const batchEstimate = batchSecondsLeft(files.map((f) => ({ left: f.estimate.total, large: f.large })));

    // a file read by the STEP worker reports its phase: sent in pieces,
    // worker starting, reading; on the main server: waiting its turn, reading
    const percentOf = (f) => {
      if (f.state === "done" || f.state === "failed") return 100;
      const { name, since, upload } = f.phase;
      if (f.state === "waiting" || name === "wait") return 0;
      if (name === "upload") return 20 * upload;
      if (name === "queued") return 22;
      if (name === "running") return towards(seconds(since), f.estimate.reading, 25, 90);
      return towards(seconds(since), f.estimate.total, 0, 90);
    };
    const leftOf = (f) => {
      if (f.state === "done" || f.state === "failed") return 0;
      if (f.state === "waiting" || f.phase.name === "wait") return f.estimate.total;
      const since = f.phase.name === "direct" ? f.phase.since : f.started;
      return f.estimate.total - seconds(since);
    };
    const active = () => files.filter((f) => f.state === "reading" && f.phase.name !== "wait");
    // all read: only the part names and adding them to the offer are left
    const allRead = () => files.every((f) => f.state === "done" || f.state === "failed");
    const phaseLabel = (f) => t(`offerBuilder.step.phase_${f.phase.name}`, { percent: Math.round(f.phase.upload * 100) });
    const leftLine = (bytes, left) =>
      `${sizeText(bytes)} · ${
        left > 0 ? t("offerBuilder.step.time.left", { time: timeText(durationText(left)) }) : t("offerBuilder.step.time.over")
      }`;

    progressRef.current = {
      model: {
        percent: () => files.reduce((sum, f) => sum + percentOf(f), 0) / files.length,
        stage: () => "step",
        indeterminate: () => false,
      },
      // the whole drop is one bar: files run side by side, not one after another
      index: 0,
      total: 1,
      get fileName() {
        if (single) return files[0].file.name;
        const done = files.filter((f) => f.state === "done" || f.state === "failed").length;
        const names = active().map((f) => f.file.name).join(", ");
        const count = t("offerBuilder.step.doneOf", { done, total: files.length });
        return names ? `${count} · ${names}` : count;
      },
      get stageLabel() {
        if (allRead()) return t("offerBuilder.step.finishing");
        const now = active();
        if (now.length > 1) return t("offerBuilder.step.parallel", { count: now.length });
        if (now.length === 1) return phaseLabel(now[0]);
        return t(single ? "offerBuilder.step.progress" : "offerBuilder.step.preparing");
      },
      details: () => {
        if (allRead()) return [];
        if (single) {
          const lines = [leftLine(totalBytes, leftOf(files[0]))];
          if (anyLarge) lines.push(t("offerBuilder.step.time.large", { time: timeText(rangeText(batchEstimate)) }));
          return lines;
        }
        // the files being read hold their lanes, the waiting ones follow
        const order = [...files.filter((f) => f.state === "reading"), ...files.filter((f) => f.state === "waiting")];
        const left = batchSecondsLeft(order.map((f) => ({ left: Math.max(1, leftOf(f)), large: f.large })));
        const overdue = active().some((f) => leftOf(f) <= 0);
        const lines = [leftLine(totalBytes, overdue && left <= 1 ? 0 : left)];
        if (anyLarge) lines.push(t("offerBuilder.step.time.largeMany", { time: timeText(rangeText(batchEstimate)) }));
        return lines;
      },
    };
    setToast(buildToast("running"));

    const results = files.map(() => {
      let resolve;
      const promise = new Promise((done) => {
        resolve = done;
      });
      return { promise, resolve };
    });
    const retry = [];
    const readOne = async (index, allowRetry) => {
      const f = files[index];
      f.state = "reading";
      f.started = Date.now();
      f.phase = { name: f.large ? "upload" : "wait", since: Date.now(), upload: 0 };
      try {
        const data = await readStep(f.file, ({ phase: name, percent = 0 }) => {
          if (name !== f.phase.name) f.phase.since = Date.now();
          f.phase.name = name;
          f.phase.upload = percent / 100;
        });
        f.state = "done";
        results[index].resolve({ data });
      } catch (error) {
        // Google may refuse one more worker machine for a moment (quota):
        // the file is read again once the others are done
        if (allowRetry && error?.code === "unavailable") {
          f.state = "waiting";
          retry.push(index);
          return;
        }
        f.state = "failed";
        results[index].resolve({ error });
      }
    };
    const big = files.map((f, index) => index).filter((index) => files[index].large);
    const small = files.map((f, index) => index).filter((index) => !files[index].large);
    let nextBig = 0;
    const bigLane = async () => {
      while (nextBig < big.length) {
        nextBig += 1;
        // eslint-disable-next-line no-await-in-loop
        await readOne(big[nextBig - 1], true);
      }
    };
    const smallLane = async () => {
      for (const index of small) {
        // eslint-disable-next-line no-await-in-loop
        await readOne(index, false);
      }
    };
    const reading = Promise.all([...Array.from({ length: Math.min(STEP_PARALLEL, big.length) }, bigLane), smallLane()]).then(
      async () => {
        for (const index of retry) {
          // eslint-disable-next-line no-await-in-loop
          await readOne(index, false);
        }
      }
    );

    // in file order: name (AI, one at a time), then into the offer
    let lastError = null;
    let failed = 0;
    const handling = (async () => {
      for (let index = 0; index < files.length; index += 1) {
        // eslint-disable-next-line no-await-in-loop
        const { data, error } = await results[index].promise;
        const fileName = files[index].file.name;
        if (data) {
          // eslint-disable-next-line no-await-in-loop
          data.clean_name = await stepPartName(data.part_name || data.product_id, fileName);
          // eslint-disable-next-line no-await-in-loop
          await Promise.resolve(onStepResult?.(data, fileName, index)).catch(() => {});
        } else {
          const code = error?.code ?? "not_readable";
          failed += 1;
          lastError = t(`offerBuilder.step.err.${code}`);
          onStepError?.(code, { fileName });
        }
      }
    })();
    await Promise.all([reading, handling]);

    // as before: the upload box ends on the drop's last file
    setFile(steps[steps.length - 1]);
    if (failed === files.length) {
      setStatus("error");
      setToast(buildToast("error", { errorMessage: lastError }));
    } else {
      setStatus("success");
      setToast(buildToast("done"));
    }
  };

  // Email-only calculation source (no drawing uploaded for this offer) —
  // reuses the exact same onBatchStart/onExtractionStart/onExtractionResult
  // contract Documents.jsx already wired up for images, so its slot
  // assignment logic needs zero changes to also work here.
  //
  // Unlike drawings, the true part count isn't known until the single
  // backend call actually returns (the email may describe 1-8 distinct
  // components) — but that call itself can take a while (a full two-stage
  // AI pass over the email + every embedded image), and during that wait
  // the images path already shows its per-tab loading/ExtractionSteps
  // animation for real. Claiming slot 1 with a provisional count of 1
  // *before* the fetch starts gives the email path that exact same live
  // feedback instead of a blank drop zone until everything resolves at
  // once. If the response turns out to describe more than one part,
  // onBatchStart is called again with the real count and
  // { reuseActiveSlot: true } so slot 1 keeps its place as part 0 instead
  // of being abandoned — see handleBatchStart's own comment in
  // Documents.jsx for why that option exists.
  const processEmailOnlyFile = async (selectedEmail) => {
    setFile(selectedEmail);
    setStatus("loading");

    onBatchStart?.(1, { reuseActiveSlot: true });
    onExtractionStart?.(selectedEmail.name, 0);

    // Same bottom-right progress card as drawings, fed by the email
    // endpoint's own real events (see extractionProgress.js's "email"
    // profile). One email is one unit of progress, however many parts it
    // turns out to describe.
    const model = createExtractionProgress("email");
    progressRef.current = { model, index: 0, total: 1, fileName: selectedEmail.name };
    setToast(buildToast("running"));

    try {
      const data = await streamExtractEmail(selectedEmail, Math.max(1, maxFiles), {
        onUploadProgress: (loaded, size) => model.handleUploadProgress(loaded, size),
        onEvent: (event) => model.handleEvent(event),
      });

      const parts = data.parts;
      if (parts.length === 0) {
        // No part with anything to fill in - the email is still the
        // enquiry: it is stored and read for the customer (and any part it
        // names) like an email next to other files, instead of being
        // thrown away with its details.
        onExtractionSkip?.(0);
        setStatus("success");
        model.finish();
        setToast(buildToast("done"));
        return "noParts";
      }

      if (parts.length > 1) {
        onBatchStart?.(parts.length, { reuseActiveSlot: true });
      }
      for (let index = 0; index < parts.length; index += 1) {
        if (index > 0) {
          onExtractionStart?.(parts[index].meta?.fileName || selectedEmail.name, index);
          // eslint-disable-next-line no-await-in-loop
          await sleep(500);
        }
        // Documents.jsx's onExtractionResult creates that slot's document
        // row and, for slot 2+, links it to slot 1 via parentDocumentId —
        // read from a ref that's only updated once slot 1's own document
        // creation has actually completed. Awaiting each call here
        // (matching how the image path's processDrawingFiles awaits
        // extractDrawing) guarantees that ref is populated before the
        // NEXT part starts — without it, a multi-part email's later slots
        // can race ahead of an earlier slot's still-in-flight document
        // creation and get persisted as orphaned top-level documents
        // instead of proper child slots of the same offer (confirmed: a
        // real 4-part upload left slot 2 with no parentDocumentId at all).
        // eslint-disable-next-line no-await-in-loop
        await onExtractionResult?.(parts[index].summary, parts[index].meta, index);
        // Each part's own document is created one after another — the last
        // 5% of the bar advances as they land, and 100% only once every
        // part's details have actually been applied.
        model.setApplied((index + 1) / parts.length);
        setToast(buildToast("running"));
      }

      setStatus("success");
      model.finish();
      setToast(buildToast("done"));
      return "parts";
    } catch (error) {
      const isNetworkError = error instanceof ExtractionNetworkError;
      const message = isNetworkError ? t("upload.errorBackendUnreachable") : error.message;
      setStatus("error");
      onExtractionError?.(message, 0);
      setToast(buildToast("error", { errorMessage: message }));
      // No successful extraction, no stored email — un-stage it (see
      // confirmPending) so a failed email-only upload can't leave its email
      // waiting to attach itself to whatever drawing is uploaded next.
      onEmailFileChange?.(null);
      return "failed";
    }
  };

  // One shared entry point for both drag-drop and the file picker — sorts
  // whatever came in (drawing(s), optionally with an email, picked/dropped
  // together) by extension. Unrecognized files are reported as an error
  // only when nothing usable was found at all, so an email-only drop
  // (staging ahead of the drawing) never looks like a failure. Drawings
  // beyond `maxFiles` are silently dropped — Documents.jsx already has no
  // room left for them (at most 8 images per offer).
  //
  // Which way a drop goes is decided in uploadMode.js: the email is the
  // offer's own source only when nothing else (drawing, STEP file) is in
  // the drop or the offer; otherwise it is stored and read after the
  // other files and fills the parts they made.
  //
  // Nothing here calls the AI — or stages the email — until Confirm. A
  // pick/drop only fills `pending` for review; confirmPending() below is
  // the only path that starts processDrawingFiles/processEmailOnlyFile
  // AND the only path that calls onEmailFileChange for an email riding
  // along with drawings. Deferring the email this way (rather than
  // staging it immediately on drop, as this used to do) is what makes
  // Cancel actually cancel the whole batch — previously the email had
  // already been pushed up to Documents.jsx before Cancel ever ran, so it
  // stayed behind even after the drawings were cleared. The one exception
  // is an email dropped alongside an already-existing image source (last
  // branch): attaching it is pure storage, never an AI call, so there is
  // nothing to confirm there and it stages immediately as before.
  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0 || unpacking) return;

    // ZIP files and the email's own files (attachments, pictures in its
    // text, ZIP files in it) are opened first, so every drawing and STEP
    // file is listed for "Confirm" and then read one at a time
    setUnpacking(needsUnpacking(files));
    let found;
    try {
      found = await collectUpload(files);
    } finally {
      setUnpacking(false);
    }

    const problems = [...found.problems];
    const room = Math.max(1, maxFiles);
    const drawings = found.drawings.slice(0, room);
    if (found.drawings.length > room) {
      problems.push({ key: "unpack.tooManyDrawings", vars: { max: room, files: nameList(found.drawings.slice(room).map((f) => f.name)) } });
    }
    const steps = found.steps.slice(0, MAX_STEP_FILES);
    if (found.steps.length > MAX_STEP_FILES) {
      problems.push({ key: "unpack.tooManySteps", vars: { max: MAX_STEP_FILES, files: nameList(found.steps.slice(MAX_STEP_FILES).map((f) => f.name)) } });
    }
    if (problems.length) onNotice?.(problems);

    const mode = uploadMode({ drawings, email: found.email, steps, hasPartSource });
    if (mode) setPending({ mode, drawings, email: found.email, steps });
    else if (!problems.length) onExtractionError?.(t("upload.errorUnsupportedFile"), 0);
  };

  const confirmPending = async () => {
    if (!pending) return;
    const { mode, drawings, email, steps = [] } = pending;
    setPending(null);
    onBusyChange?.(true);
    try {
      if (mode === "steps" || mode === "emailAttach") {
        if (email) onEmailFileChange?.(email);
        await processStepFiles(steps, false);
        // the email of this drop is stored and read once the files are in
        if (email) await onUploadDone?.({ email, requireRecord: false });
      } else if (mode === "drawings") {
        if (email) onEmailFileChange?.(email);
        await processDrawingFiles(drawings);
        await processStepFiles(steps, true);
        // stored with the first drawing already, or (offer had a drawing
        // before) now - never when every drawing of the drop failed
        if (email) await onUploadDone?.({ email, requireRecord: true });
      } else if (mode === "emailOnly") {
        // The email is the calculation source here, but it must ALSO be stored
        // and linked to the first document it creates — that link is what the
        // Mail column in All Documents reads. Staging it (exactly like an
        // email dropped alongside drawings) is what lets Documents.jsx's
        // handleExtractionResult attach it once slot 1's document exists;
        // without this the email was extracted but never stored, so its Mail
        // cell stayed "—". processEmailOnlyFile un-stages it again if the
        // extraction fails.
        onEmailFileChange?.(email);
        const outcome = await processEmailOnlyFile(email);
        if (outcome === "noParts") await onUploadDone?.({ email, requireRecord: false });
      }
    } finally {
      onBusyChange?.(false);
    }
  };

  // Nothing was staged anywhere outside this component yet (see above), so
  // clearing `pending` alone is enough to make Cancel drop everything —
  // drawings and email alike.
  const cancelPending = () => setPending(null);

  // Once there's anything to show below it (pending confirmation, an
  // in-progress/finished drawing, or a staged email), the big drop-zone
  // prompt collapses to a slim bar — freeing up the room that content
  // needs so the whole card can still fit within the height the Uploaded
  // Files table already stretches it to (see upload.css), rather than the
  // card growing taller than the table every time there's more to show.
  const isCompactDropZone = Boolean(pending || file || emailFile || unpacking);

  // "from the email" / "from parts.zip" next to a file that was inside one
  const originText = (f) => {
    const origin = originOf(f);
    if (origin?.zip) return t("offerBuilder.unpack.fromZip", { file: origin.zip });
    if (origin?.email) return t("offerBuilder.unpack.fromEmail");
    return "";
  };

  const handleInputChange = (event) => {
    handleFiles(event.target.files);
    // Allows selecting the same file(s) again
    event.target.value = "";
  };

  const openFilePicker = () => {
    inputRef.current?.click();
  };

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();

    setDragging(false);
    handleFiles(event.dataTransfer.files);
  };

  const formatFileSize = (bytes) => {
    if (!bytes) return "0 KB";

    const mb = bytes / (1024 * 1024);

    if (mb >= 1) {
      return `${mb.toFixed(1)} MB`;
    }

    return `${Math.round(bytes / 1024)} KB`;
  };

  return (
    <div className="upload-file-card">

      {/* How-upload-works trigger — fixed top-right of the card */}
      <button
        type="button"
        className="upload-info-trigger"
        onClick={() => setInfoOpen(true)}
        aria-label={t("upload.howUploadWorks")}
        title={t("upload.howUploadWorks")}
      >
        <CircleHelp size={18} />
      </button>

      {/* Section Label */}
      <div className="upload-file-title">
        <span className="upload-title-icon">
          <UploadCloud size={16} />
        </span>
        {t("upload.title")}
      </div>

      {/* Hidden File Input — accepts the drawing and/or the email together,
          sorted by extension in handleFiles(). */}
      <input
        ref={inputRef}
        type="file"
        hidden
        multiple
        accept={COMBINED_ACCEPT}
        onChange={handleInputChange}
      />

      {/* Everything below the title lives in one scrollable area with a
          bounded height (see upload.css) — so no matter how much is
          stacked here (a compact drop zone + a 3-file confirm panel + a
          staged email, say), the card itself never grows past the height
          Uploaded Files' table already stretches it to; it scrolls
          internally instead once content genuinely doesn't fit. */}
      <div className="upload-file-scroll-area">
        {/* DROP AREA — collapses to a slim bar once there's a pending
            selection, an active/finished drawing, or a staged email to
            show below it (see isCompactDropZone); still a full drop
            target either way. */}
        <div
          className={`upload-drop-zone ${dragging ? "dragging" : ""} ${isCompactDropZone ? "upload-drop-zone--compact" : ""}`}
          onClick={openFilePicker}
          onDragEnter={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setDragging(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setDragging(false);
          }}
          onDrop={handleDrop}
        >
          {isCompactDropZone ? (
            <button
              type="button"
              className="upload-add-more-btn"
              onClick={(event) => {
                event.stopPropagation();
                openFilePicker();
              }}
            >
              <UploadCloud size={14} />
              {t("upload.addMoreFiles")}
            </button>
          ) : (
            <>
              {/* Cloud Upload Icon */}
              <div className="upload-cloud-icon">
                <svg
                  width="38"
                  height="38"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M17.5 19H9a7 7 0 1 1 6.71-9" />

                  <path d="M16 16l3-3 3 3" />

                  <path d="M19 13v7" />
                </svg>
              </div>

              <div className="upload-title">{t("upload.dropTitle")}</div>

              <div className="upload-description">
                {t("upload.dropDescLine1")}
                <br />
                {t("upload.dropDescLine2")}
                <br />
                {t("offerBuilder.step.dropLine")}
              </div>

              {/* Browse Button */}
              <button
                type="button"
                className="browse-button"
                onClick={(event) => {
                  event.stopPropagation();
                  openFilePicker();
                }}
              >
                {t("upload.browseFiles")}
              </button>
            </>
          )}
        </div>

        {unpacking && (
          <div className="upload-unpacking" role="status">
            <span className="status-spinner" />
            {t("offerBuilder.unpack.opening")}
          </div>
        )}

        {/* PENDING CONFIRMATION — shown after a pick/drop, before anything is
            sent to the AI. Replaced by the normal processing preview below
            the moment confirmPending() runs. */}
        {pending && (
        <div className="upload-confirm-panel">
          <div className="upload-confirm-title">
            {t("upload.confirmTitle", {
              count:
                pending.drawings.length + (pending.email ? 1 : 0) + (pending.steps?.length ?? 0),
            })}
          </div>

          <ul className="upload-confirm-file-list">
            {(pending.mode === "drawings" ? pending.drawings : []).map((f, index) => (
              <li className="upload-confirm-file-row" key={`${f.name}-${index}`}>
                <ImageIcon size={14} color="#14b8a6" />
                <span className="upload-confirm-file-name" title={f.name}>
                  {f.name}
                </span>
                {originText(f) && <span className="upload-confirm-file-origin">{originText(f)}</span>}
                <span className="upload-confirm-file-size">{formatFileSize(f.size)}</span>
              </li>
            ))}
            {/* The email (drawings mode: riding along; emailOnly mode: the
                calculation source itself) is listed here too — so
                everything this Confirm click will act on is visible
                up front, not just the drawings. */}
            {(pending.email ? [pending.email] : []).map(
              (f) => (
                <li className="upload-confirm-file-row" key={f.name}>
                  <Mail size={14} color="#14b8a6" />
                  <span className="upload-confirm-file-name" title={f.name}>
                    {f.name}
                  </span>
                  <span className="upload-confirm-file-size">{formatFileSize(f.size)}</span>
                </li>
              )
            )}
            {(pending.steps ?? []).map((f, index) => (
              <li className="upload-confirm-file-row" key={`step-${f.name}-${index}`}>
                <Box size={14} color="#14b8a6" />
                <span className="upload-confirm-file-name" title={f.name}>
                  {f.name}
                </span>
                {originText(f) && <span className="upload-confirm-file-origin">{originText(f)}</span>}
                <span className="upload-confirm-file-size">{formatFileSize(f.size)}</span>
              </li>
            ))}
          </ul>
        </div>
        )}

        {/* Confirm/Cancel — deliberately outside .upload-confirm-panel (a
            sibling below it, not a child inside its box), per request. */}
        {pending && (
          <div className="upload-confirm-actions">
            <button type="button" className="upload-confirm-cancel" onClick={cancelPending}>
              {t("common.cancel")}
            </button>
            <button type="button" className="upload-confirm-btn" onClick={confirmPending}>
              {t("upload.confirmAndProcess")}
            </button>
          </div>
        )}

      {/* SELECTED DRAWING */}
      {file && (
        <div className="upload-file-preview">

          {/* File Icon */}
          <div className="pdf-icon">
            {isStep(file) ? <Box size={20} color="#14b8a6" /> : <ImageIcon size={20} color="#14b8a6" />}
          </div>

          {/* File Information */}
          <div className="uploaded-file-info">
            <div className="uploaded-file-name">
              {file.name}
            </div>

            <div className="uploaded-file-meta">
              {formatFileSize(file.size)}

              <span>•</span>

              {new Date().toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
          </div>

          {/* Status — spins while the drawing extraction is still running,
              switches to the checkmark only once it actually succeeds. */}
          {status === "success" ? (
            <div className="uploaded-status">
              <span className="status-check">
                ✓
              </span>

              {t("upload.statusUploaded")}
            </div>
          ) : status === "error" ? (
            <div className="uploaded-status uploaded-status--error">
              <span className="status-check status-check--error">
                !
              </span>

              {t("upload.statusFailed")}
              {failedDrawings.length > 0 && (
                <button type="button" className="upload-retry" onClick={retryFailedDrawings}>
                  {failedDrawings.length > 1 ? t("upload.retryFailedCount", { count: failedDrawings.length }) : t("upload.retryFailed")}
                </button>
              )}
            </div>
          ) : (
            <div className="uploaded-status uploaded-status--pending">
              <span className="status-spinner" />
              {t("upload.statusUploading")}
            </div>
          )}
        </div>
      )}

      {/* SELECTED EMAIL — only appears once one has been dropped/picked
          alongside (or separately from) the drawing above; nothing to show
          when none was included, since it's optional. */}
      {emailFile && (
        <div className="upload-email-section">
          <div className={`upload-email-pill upload-email-pill--${emailStatus}`}>
            <Mail size={12} />
            <span className="upload-email-pill-text" title={emailFile.name}>
              {emailFile.name}
            </span>
            {emailStatus !== "idle" && (
              <span className="upload-email-pill-status">{EMAIL_STATUS_LABEL[emailStatus] || ""}</span>
            )}
            {emailStatus !== "linking" && (
              <button
                type="button"
                className="upload-email-remove"
                onClick={() => onEmailFileChange?.(null)}
                aria-label={t("upload.removeSelectedEmail")}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {emailStatus === "error" && emailError && <div className="upload-email-error">{emailError}</div>}
        </div>
      )}
      </div>

      {infoOpen && <UploadInfoModal onClose={() => setInfoOpen(false)} />}

      <ExtractionProgressToast toast={toast} />
    </div>
  );
};

export default UploadFile;
