import asyncio
import hmac
import json
import os
import shutil
import tempfile
import zlib
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from urllib.parse import quote

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, File, Form, Header, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel

from services import documents_repo, eightd_reports_repo, emails_repo, gcs_storage, kb_repo, norm_catalog, production_repo, test_reports_repo
from services.db import close_db, get_pool, init_db
from services.memo import TTLCache
from services.email_extraction import email_images, extract_calculation_from_email, read_email_parts
from services.email_files import FilesTooBig, email_files
from services.step_name import step_part_name
from services import step_guard, step_jobs, step_models
from services.email_processing import detect_email_kind, parse_email_buffer
from services.kb_db import init_kb_schema
from services.openai_client import describe_extraction_error, extract_drawing_info, read_enquiry_from_email
from services.file_processing import convert_to_image_pages, detect_file_kind
from services.test_reports_db import init_test_reports_schema
from services.eightd_reports_db import init_eightd_reports_schema
from services.production_db import init_production_schema

MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024  # 30 MB, same cap as the Node backend's multer config
MAX_IMAGE_SLOTS = 8  # keep in sync with frontend/src/pages/Documents.jsx's MAX_IMAGES


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    # Standards/document knowledge base — fully separate schema (see
    # services/kb_db.py). Read-only from the web app's side (the
    # /api/kb/lookup route below, which the Specification feature depends
    # on); its data was extracted and saved out-of-band, via a standalone
    # CLI that's since been removed along with the browsing page it
    # supported — never through HTTP either way.
    await init_kb_schema()
    # Test Report records (see services/test_reports_db.py) — references
    # documents(id), so this runs after init_db() has created that table.
    await init_test_reports_schema()
    # 8D Report records (see services/eightd_reports_db.py) - standalone
    # table, no foreign keys.
    await init_eightd_reports_schema()
    # Production View data - the daily "Auswertungen" workbook (see
    # services/production_db.py). Standalone tables, no foreign keys out.
    await init_production_schema()
    # Load the dashboard's data into memory now, so the first visitor
    # doesn't pay the database round trips (production_repo._cache).
    await production_repo.warm_cache()
    # Same for the Norm Library list (~0.9-1.5 s to build) - in the
    # background, so startup doesn't wait for it.
    norms_warmup = asyncio.create_task(list_norms())
    # Coating-norm catalogue for non-VW customers (services/norm_catalog.py):
    # creates its own two tables and loads backend/data/norm_catalog.json only
    # when that file has changed. It never raises - if it cannot run, the
    # lookup answers from the JSON file directly, so startup never depends on it.
    print("norm_catalog:", await norm_catalog.init_and_sync())
    # 3D models of STEP files are kept for 30 days (services/step_models.py)
    models_sweep = asyncio.create_task(step_models.sweep_loop())
    yield
    norms_warmup.cancel()
    models_sweep.cancel()
    await close_db()


app = FastAPI(lifespan=lifespan)
# JSON lists (backlog series, upload history) shrink ~5x compressed.
app.add_middleware(GZipMiddleware, minimum_size=1000)

_allowed_origins = [origin.strip() for origin in os.environ.get("ALLOWED_ORIGINS", "").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    # No ALLOWED_ORIGINS configured -> local dev default, allow any origin —
    # same fallback the Node backend uses.
    allow_origins=_allowed_origins or ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health():
    return {
        "ok": True,
        "apiKeyConfigured": bool(os.environ.get("OPENAI_API_KEY")),
        "databaseConfigured": bool(os.environ.get("DATABASE_URL")),
    }


# Deliberately separate from /api/health above, which only checks env vars
# and never touches the database — pinging that alone keeps the Render web
# service awake (see .github/workflows/keep-backend-warm.yml) but does
# nothing for Neon's own serverless Postgres compute, which independently
# suspends after its own idle period. This runs one trivial query so a
# scheduled ping here keeps that compute warm too — the actual fix for the
# 1-2s delay on "Open in Workspace" after a few idle minutes (that delay is
# Neon's compute waking back up on the first real query, not anything in
# this app's own code).
@app.get("/api/health/db")
async def health_db():
    pool = await get_pool()
    await pool.fetchval("SELECT 1")
    return {"ok": True}


async def _read_and_check_size(upload: UploadFile) -> bytes:
    data = await upload.read()
    if len(data) > MAX_FILE_SIZE_BYTES:
        raise ValueError(f"'{upload.filename}' exceeds the 30 MB upload limit.")
    return data


def _content_disposition(filename: str) -> str:
    ascii_fallback = filename.encode("ascii", "ignore").decode("ascii") or "download"
    return f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quote(filename)}'


# Files this size are still read right here; bigger ones go to the STEP
# worker (services/step_jobs.py). Memory is watched either way
# (services/step_guard.py): how much a reading needs depends on the part,
# not the file size (43 MB -> 0.95 GB, an 80 MB part with many holes -> 3 GB).
# Keep in sync with MAX_DIRECT_MB in frontend/src/components/Upload/extractStep.js.
MAX_STEP_FILE_BYTES = 80 * 1024 * 1024


def _step_error(code: str) -> JSONResponse:
    status = {"too_big": 413, "unavailable": 503, "wrong_type": 400}.get(code, 422)
    return JSONResponse(status_code=status, content={"error": code})


# A 3D STEP file -> exact surface, volume, measured sheet thickness, size,
# part name and a mesh for the 3D view (services/step_reader.py). Computed
# from the geometry: no AI, no OpenAI cost. Plain `def`, so FastAPI runs
# the slow OpenCascade work in a worker thread instead of blocking every
# other request; the reading itself runs in a watched child process, so a
# part too heavy for this server's memory answers too_complex instead of
# restarting the server. Errors are codes the page translates (wrong_type,
# too_big, too_complex, not_readable, no_geometry, unavailable).
@app.post("/api/extract-step")
def extract_step(file: UploadFile | None = File(None), gzipped: bool = Form(False)):
    if not file or not file.filename:
        return _step_error("wrong_type")
    name = file.filename
    if name.rsplit(".", 1)[-1].lower() not in ("step", "stp"):
        return _step_error("wrong_type")

    tmp_dir = Path(tempfile.mkdtemp(prefix="osteks_step_"))
    try:
        path = tmp_dir / "upload.step"
        # The page sends STEP files gzip-compressed (Cloud Run refuses any
        # request over 32 MB, STEP text shrinks ~4x); unpacked in pieces
        # straight to disk, so a forged file can't grow past the limit.
        try:
            size = step_guard.save_upload(file.file, path, MAX_STEP_FILE_BYTES, gzipped)
        except (OSError, EOFError, zlib.error):
            return _step_error("not_readable")
        if size > MAX_STEP_FILE_BYTES:
            return _step_error("too_big")
        try:
            result = step_guard.read_step(path)
        except step_guard.StepError as error:
            return _step_error(error.code)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
    result["uploadName"] = name
    result["uploadBytes"] = size
    return result


# --- STEP worker (big files; services/step_jobs.py, backend/step_job.py) ---
# The page asks whether a worker is set up, sends the compressed file in
# 16 MB pieces (Cloud Run refuses requests over 32 MB), starts the job,
# polls until it's done, fetches the answer and deletes the job. Without a
# worker, big files use /api/extract-step.


class StepJobBody(BaseModel):
    fileName: str = ""
    parts: int = 0


def _job_error(error: Exception) -> JSONResponse:
    code = getattr(error, "code", "unavailable")
    status = {"not_found": 404, "too_big": 413}.get(code, 503)
    return JSONResponse(status_code=status, content={"error": code})


@app.get("/api/step-jobs/config")
async def step_jobs_config():
    return {
        "available": step_jobs.available(),
        "directMb": MAX_STEP_FILE_BYTES // (1024 * 1024),
        "maxMb": step_jobs.MAX_JOB_STEP_BYTES // (1024 * 1024),
    }


@app.post("/api/step-jobs")
async def create_step_job(body: StepJobBody):
    if not step_jobs.available():
        return JSONResponse(status_code=503, content={"error": "unavailable"})
    if body.fileName.rsplit(".", 1)[-1].lower() not in ("step", "stp"):
        return _step_error("wrong_type")
    try:
        return {"jobId": await asyncio.to_thread(step_jobs.create_job, body.fileName[:300])}
    except Exception as error:  # noqa: BLE001
        print("Creating a STEP job failed:", repr(error))
        return _job_error(error)


@app.put("/api/step-jobs/{job_id}/parts/{index}")
async def put_step_job_part(job_id: str, index: int, request: Request):
    data = await request.body()
    try:
        await asyncio.to_thread(step_jobs.put_part, job_id, index, data)
        return {"ok": True}
    except Exception as error:  # noqa: BLE001
        print("Storing a STEP piece failed:", repr(error))
        return _job_error(error)


@app.post("/api/step-jobs/{job_id}/start")
async def start_step_job(job_id: str, body: StepJobBody):
    try:
        await asyncio.to_thread(step_jobs.start_job, job_id, body.parts)
        return {"state": "queued"}
    except Exception as error:  # noqa: BLE001
        print("Starting a STEP job failed:", repr(error))
        return _job_error(error)


@app.get("/api/step-jobs/{job_id}")
async def get_step_job(job_id: str):
    try:
        return await asyncio.to_thread(step_jobs.job_answer, job_id)
    except Exception as error:  # noqa: BLE001
        print("Reading a STEP job failed:", repr(error))
        return _job_error(error)


# The answer is passed on as the worker stored it (compressed, in 16 MB
# pieces); the page joins and unpacks it. "identity" keeps the server's
# gzip layer from compressing it a second time.
@app.get("/api/step-jobs/{job_id}/result/{index}")
async def get_step_job_result(job_id: str, index: int):
    try:
        data = await asyncio.to_thread(step_jobs.result_part, job_id, index)
    except Exception as error:  # noqa: BLE001
        print("Sending a STEP answer failed:", repr(error))
        return _job_error(error)
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={"Content-Encoding": "identity", "Cache-Control": "no-store"},
    )


@app.delete("/api/step-jobs/{job_id}")
async def finish_step_job(job_id: str):
    try:
        await asyncio.to_thread(step_jobs.finish_job, job_id)
        return {"ok": True}
    except Exception as error:  # noqa: BLE001
        print("Deleting a STEP job failed:", repr(error))
        return _job_error(error)


# --- Stored 3D models (services/step_models.py) ---
# The page stores the compressed geometry of each STEP file it read under an
# id of its own, so the 3D view opens again later - for 30 days.
_MODEL_STATUS = {"not_found": 404, "expired": 410, "too_big": 413, "damaged": 422}


def _model_error(error: Exception) -> JSONResponse:
    if isinstance(error, step_models.ModelError):
        return JSONResponse(status_code=_MODEL_STATUS[error.code], content={"error": error.code})
    # RuntimeError: no bucket / no Google login set up (services/gcs_storage.py);
    # everything else is the storage failing right now - worth another try
    if isinstance(error, RuntimeError):
        return JSONResponse(status_code=503, content={"error": "unavailable"})
    return JSONResponse(status_code=502, content={"error": "storage"})


@app.put("/api/step-models/{model_id}")
async def put_step_model(model_id: str, request: Request):
    # read in pieces, so an oversized body is refused before it fills memory
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > step_models.MAX_MODEL_BYTES:
            return _model_error(step_models.ModelError("too_big"))
    try:
        await asyncio.to_thread(step_models.save, model_id, bytes(data))
        return {"ok": True}
    except Exception as error:  # noqa: BLE001
        print("Storing a 3D model failed:", repr(error))
        return _model_error(error)


@app.get("/api/step-models/{model_id}")
async def get_step_model(model_id: str):
    try:
        data = await asyncio.to_thread(step_models.load, model_id)
    except Exception as error:  # noqa: BLE001
        print("Loading a 3D model failed:", repr(error))
        return _model_error(error)
    # as stored, the page unpacks it ("identity": not compressed again)
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={"Content-Encoding": "identity", "Cache-Control": "no-store"},
    )


class StepNameBody(BaseModel):
    productLine: str = ""
    fileName: str = ""


# The part name in a STEP file's product line ("9635347 ZB LI HALTER FPM BEV
# L 1 A ..." -> "HALTER FPM BEV L"), asked by the page right after each
# /api/extract-step - one file at a time. Always answers: without the AI
# the name is cut by rule (services/step_name.py).
@app.post("/api/step-name")
async def step_name(body: StepNameBody):
    return await step_part_name(body.productLine, body.fileName)


@app.post("/api/extract")
async def extract(file: UploadFile | None = File(None)):
    if not file or not file.filename:
        return JSONResponse(status_code=400, content={"error": "No file was uploaded. Attach a file under the 'file' field."})

    try:
        buffer = await _read_and_check_size(file)
    except ValueError as error:
        return JSONResponse(status_code=400, content={"error": f"Upload error: {error}"})

    kind = detect_file_kind(file.filename, file.content_type or "")
    if not kind:
        return JSONResponse(
            status_code=400,
            content={"error": "Unsupported file type. Upload a TIFF, PNG, JPG, JPEG, or PDF drawing."},
        )

    try:
        images = convert_to_image_pages(buffer, kind)
        summary = await extract_drawing_info(images)
        return {
            "summary": summary,
            "meta": {"fileName": file.filename, "fileKind": kind, "imagesAnalyzed": len(images)},
        }
    except Exception as error:  # noqa: BLE001
        print("Extraction failed:", repr(error))
        described = describe_extraction_error(error, "Could not extract information from this drawing.")
        status = 500 if described["is_config_error"] else 502
        return JSONResponse(status_code=status, content={"error": described["message"]})


# Shared plumbing for the two streaming extraction endpoints below
# (/api/extract-stream for drawings, /api/extract-email-stream for emails):
# runs `run(emit)` as a background task and answers as a newline-delimited
# JSON stream of REAL progress events (emit(...) puts an event on the
# stream), so the frontend's progress bar reflects what the server is
# actually doing rather than a timer. `run` emits events like
# {"type": "received"}, "converted", per-stage "start"/"done" + live
# "tokens" counts, and finally one {"type": "result", ...}. Any exception
# `run` raises becomes a final {"type": "error"} event with the same
# user-facing message the non-streaming endpoints return. A "tick" is sent
# every few seconds of silence purely as a keepalive so no proxy ever sees
# the connection as idle during the AI stages' long reasoning phase (no
# visible tokens are produced during that phase).
def _ndjson_stream(run, fallback_prefix: str) -> StreamingResponse:
    queue: asyncio.Queue = asyncio.Queue()

    async def pipeline():
        try:
            await run(queue.put_nowait)
        except Exception as error:  # noqa: BLE001
            print("Extraction failed:", repr(error))
            described = describe_extraction_error(error, fallback_prefix)
            queue.put_nowait({"type": "error", "error": described["message"]})
        finally:
            queue.put_nowait(None)

    async def event_stream():
        task = asyncio.create_task(pipeline())
        try:
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=5)
                except asyncio.TimeoutError:
                    yield json.dumps({"type": "tick"}) + "\n"
                    continue
                if event is None:
                    break
                yield json.dumps(event) + "\n"
        finally:
            # Client went away mid-extraction (closed the tab, navigated
            # off the page) — stop paying for an AI call nobody will read.
            if not task.done():
                task.cancel()

    return StreamingResponse(
        event_stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# Same extraction as /api/extract above (same validation, same conversion,
# same two-stage AI pipeline, same final summary) — answered as a stream of
# real progress events (see _ndjson_stream). Anything wrong with the upload
# itself is still an ordinary 4xx JSON response, before any streaming starts.
@app.post("/api/extract-stream")
async def extract_stream(file: UploadFile | None = File(None)):
    if not file or not file.filename:
        return JSONResponse(status_code=400, content={"error": "No file was uploaded. Attach a file under the 'file' field."})

    try:
        buffer = await _read_and_check_size(file)
    except ValueError as error:
        return JSONResponse(status_code=400, content={"error": f"Upload error: {error}"})

    kind = detect_file_kind(file.filename, file.content_type or "")
    if not kind:
        return JSONResponse(
            status_code=400,
            content={"error": "Unsupported file type. Upload a TIFF, PNG, JPG, JPEG, or PDF drawing."},
        )

    async def run(emit):
        emit({"type": "received", "bytes": len(buffer)})
        emit({"type": "converting"})
        # Worker thread so events/ticks keep flowing during a large PDF's
        # rendering instead of the event loop stalling on it.
        images = await asyncio.to_thread(convert_to_image_pages, buffer, kind)
        emit({"type": "converted", "images": len(images)})
        summary = await extract_drawing_info(images, on_event=emit)
        emit(
            {
                "type": "result",
                "summary": summary,
                "meta": {"fileName": file.filename, "fileKind": kind, "imagesAnalyzed": len(images)},
            }
        )

    return _ndjson_stream(run, "Could not extract information from this drawing.")


# Email-only calculation source: only ever called by the frontend when no
# drawing has been uploaded for this offer (see UploadFile.jsx's
# hasImageSource guard) — once any image exists, email stays storage/link
# only via /api/emails/upload below, same as before this endpoint existed.
@app.post("/api/extract-email")
async def extract_email_calculation(email: UploadFile = File(...), max_parts: int = Form(MAX_IMAGE_SLOTS)):
    if not email.filename:
        return JSONResponse(status_code=400, content={"error": "No email file was uploaded."})

    kind = detect_email_kind(email.filename, email.content_type or "")
    if not kind:
        return JSONResponse(status_code=400, content={"error": "Unsupported email format. Upload a .eml or .msg file."})

    try:
        buffer = await _read_and_check_size(email)
    except ValueError as error:
        return JSONResponse(status_code=400, content={"error": f"Upload error: {error}"})

    try:
        parsed = parse_email_buffer(buffer, is_msg=(kind == "msg"))
    except Exception as error:  # noqa: BLE001
        print("Email parsing failed:", repr(error))
        return JSONResponse(status_code=400, content={"error": "Could not parse this email file."})

    try:
        # An empty list is an answer, not an error: the page then stores the
        # email and reads its customer instead of dropping it.
        parts = await extract_calculation_from_email(parsed, max_parts=max(1, min(max_parts, MAX_IMAGE_SLOTS)))
        return {"parts": parts}
    except Exception as error:  # noqa: BLE001
        print("Email extraction failed:", repr(error))
        described = describe_extraction_error(error, "Could not extract information from this email.")
        status = 500 if described["is_config_error"] else 502
        return JSONResponse(status_code=status, content={"error": described["message"]})


# Same extraction as /api/extract-email above, answered as a stream of real
# progress events (see _ndjson_stream) — the final event is
# {"type": "result", "parts": [...]}, the same list the plain endpoint
# returns (empty when the email names no part to fill in).
@app.post("/api/extract-email-stream")
async def extract_email_stream(email: UploadFile = File(...), max_parts: int = Form(MAX_IMAGE_SLOTS)):
    if not email.filename:
        return JSONResponse(status_code=400, content={"error": "No email file was uploaded."})

    kind = detect_email_kind(email.filename, email.content_type or "")
    if not kind:
        return JSONResponse(status_code=400, content={"error": "Unsupported email format. Upload a .eml or .msg file."})

    try:
        buffer = await _read_and_check_size(email)
    except ValueError as error:
        return JSONResponse(status_code=400, content={"error": f"Upload error: {error}"})

    async def run(emit):
        emit({"type": "received", "bytes": len(buffer)})
        emit({"type": "converting"})
        try:
            parsed = parse_email_buffer(buffer, is_msg=(kind == "msg"))
        except Exception as error:  # noqa: BLE001
            print("Email parsing failed:", repr(error))
            emit({"type": "error", "error": "Could not parse this email file."})
            return
        parts = await extract_calculation_from_email(
            parsed, max_parts=max(1, min(max_parts, MAX_IMAGE_SLOTS)), on_event=emit
        )
        emit({"type": "result", "parts": parts})

    return _ndjson_stream(run, "Could not extract information from this email.")


# The drawings, STEP files and ZIP files inside an email (services/
# email_files.py), so Work Place runs them one by one like dropped files.
# No AI, nothing stored. Errors are codes the page explains: wrong_type,
# too_big, not_readable.
@app.post("/api/emails/files")
async def list_email_files(email: UploadFile = File(...)):
    kind = detect_email_kind(email.filename or "", email.content_type or "")
    if not kind:
        return JSONResponse(status_code=400, content={"error": "wrong_type"})
    try:
        buffer = await _read_and_check_size(email)
    except ValueError:
        return JSONResponse(status_code=413, content={"error": "too_big"})
    try:
        return await asyncio.to_thread(email_files, buffer, kind == "msg")
    except FilesTooBig:
        return JSONResponse(status_code=413, content={"error": "files_too_big"})
    except Exception as error:  # noqa: BLE001
        print("Reading the email's files failed:", repr(error))
        return JSONResponse(status_code=422, content={"error": "not_readable"})


# --- Documents (Neon-backed) ------------------------------------------------
# A document row is created right after /api/extract succeeds (see the
# frontend's Documents.jsx), not when Calculation's Save is clicked — Save
# only updates the pricing/offer fields on that same row.


class CreateDocumentBody(BaseModel):
    fileName: str
    fileKind: str | None = None
    extractionSummary: str | None = None
    # Set when this is image 2 or 3 of an offer that already has a first
    # (parent) image — see services/documents_repo.py's self-referencing
    # parent_document_id column.
    parentDocumentId: int | None = None
    imageSlot: int = 1


class UpdateDocumentBody(BaseModel):
    fileName: str | None = None
    fileKind: str | None = None
    extractionSummary: str | None = None
    norm: str | None = None
    customerName: str | None = None
    customerNumber: str | None = None
    pricePerStk: float | None = None
    annualQuantity: float | None = None
    firmaInfo: dict | None = None
    calculationData: dict | None = None
    offerDetailsRows: list | None = None
    offerDetailsValues: dict | None = None
    parentDocumentId: int | None = None
    imageSlot: int | None = None
    kbSpecification: dict | None = None


class UpdateStatusBody(BaseModel):
    status: str


class SetKbSpecificationBody(BaseModel):
    kbSpecification: dict | None = None


@app.get("/api/documents")
async def list_documents():
    return await documents_repo.list_documents()


@app.get("/api/documents/{document_id}")
async def get_document(document_id: int):
    document = await documents_repo.get_document_with_images(document_id)
    if document is None:
        return JSONResponse(status_code=404, content={"error": "Document not found."})
    return document


@app.post("/api/documents")
async def create_document(body: CreateDocumentBody):
    if body.imageSlot < 1 or body.imageSlot > MAX_IMAGE_SLOTS:
        return JSONResponse(status_code=400, content={"error": f"imageSlot must be between 1 and {MAX_IMAGE_SLOTS}."})

    if body.parentDocumentId is not None:
        parent = await documents_repo.get_document(body.parentDocumentId)
        if parent is None or parent.get("parentDocumentId") is not None:
            return JSONResponse(status_code=400, content={"error": "parentDocumentId must reference an existing top-level document."})
        siblings = await documents_repo.get_document_with_images(body.parentDocumentId)
        if len(siblings["images"]) >= MAX_IMAGE_SLOTS:
            return JSONResponse(status_code=400, content={"error": f"An offer can have at most {MAX_IMAGE_SLOTS} images."})

    return await documents_repo.create_document(
        body.fileName, body.fileKind, body.extractionSummary, body.parentDocumentId, body.imageSlot
    )


@app.patch("/api/documents/{document_id}")
async def update_document(document_id: int, body: UpdateDocumentBody):
    return await documents_repo.update_document(document_id, body.model_dump())


@app.patch("/api/documents/{document_id}/status")
async def update_document_status(document_id: int, body: UpdateStatusBody):
    updated = await documents_repo.update_status(document_id, body.status)
    if updated is None:
        return JSONResponse(status_code=404, content={"error": "Document not found."})
    return updated


# Narrow write path, separate from the general PATCH above — persists the
# Standards-KB lookup result the moment it resolves after extraction,
# before the user has necessarily clicked Save (see documents_repo.py's
# set_kb_specification for why this can't just reuse update_document).
@app.patch("/api/documents/{document_id}/specification")
async def set_document_kb_specification(document_id: int, body: SetKbSpecificationBody):
    updated = await documents_repo.set_kb_specification(document_id, body.kbSpecification)
    if updated is None:
        return JSONResponse(status_code=404, content={"error": "Document not found."})
    return updated


@app.delete("/api/documents/{document_id}")
async def delete_document(document_id: int):
    deleted = await documents_repo.delete_document(document_id)
    if not deleted:
        return JSONResponse(status_code=404, content={"error": "Document not found."})
    return {"ok": True}


# --- Emails (stored + linked without AI; only /enquiry below reads one) ----


# `replace`: Work Place sends a new email for an offer that already has one
# - it takes the old one's place (user's decision, 2026-12-05) instead of
# being refused, so a re-upload is read again.
@app.post("/api/emails/upload")
async def upload_email(email: UploadFile = File(...), document_id: int = Form(...), replace: bool = Form(False)):
    if not email.filename:
        return JSONResponse(status_code=400, content={"error": "No email file was uploaded."})

    kind = detect_email_kind(email.filename, email.content_type or "")
    if not kind:
        return JSONResponse(status_code=400, content={"error": "Unsupported email format. Upload a .eml or .msg file."})

    try:
        buffer = await _read_and_check_size(email)
    except ValueError as error:
        return JSONResponse(status_code=400, content={"error": f"Upload error: {error}"})

    document = await documents_repo.get_document(document_id)
    if document is None:
        return JSONResponse(status_code=404, content={"error": "The linked document was not found."})

    try:
        parsed = parse_email_buffer(buffer, is_msg=(kind == "msg"))
    except Exception as error:  # noqa: BLE001
        print("Email parsing failed:", repr(error))
        return JSONResponse(status_code=400, content={"error": "Could not parse this email file."})

    try:
        return await emails_repo.create_email(
            document_id,
            email.filename,
            kind,
            parsed,
            buffer,
            email.content_type or "application/octet-stream",
            replace=replace,
        )
    except Exception as error:  # noqa: BLE001
        print("Email storage failed:", repr(error))
        if "unique" in str(error).lower():
            return JSONResponse(
                status_code=409, content={"error": "This document already has an email attached. Remove it first."}
            )
        return JSONResponse(status_code=500, content={"error": "Could not store this email."})


@app.get("/api/emails/{email_id}")
async def get_email(email_id: int):
    result = await emails_repo.get_email(email_id)
    if result is None:
        return JSONResponse(status_code=404, content={"error": "Email not found."})
    return result


class EmailEnquiryRequest(BaseModel):
    language: str = "de"
    # False when the email itself already filled the parts (email-only
    # upload) - then only the customer is read, nothing twice
    parts: bool = True


# Work Place fills "Customer & offer" (company, contact person, address)
# and the parts (quantity, weight, thickness, material, coating ...) from
# the stored enquiry email - the one place an attached email is read by
# the AI (user's decision, 2026-11-27; parts and pictures 2026-12-03);
# storing it stays AI-free. Text and every picture in it, no other files.
# Two steps one after the other: the customer, then the parts with the
# same two-stage reader the email-only upload uses.
@app.post("/api/emails/{email_id}/enquiry")
async def read_email_enquiry(email_id: int, body: EmailEnquiryRequest):
    email = await emails_repo.get_email(email_id)
    if email is None:
        return JSONResponse(status_code=404, content={"error": "Email not found."})
    email_text = "\n".join(
        [
            f"Subject: {email.get('subject') or '(no subject)'}",
            f"From: {email.get('from') or '(unknown sender)'}",
            f"To: {email.get('to') or ''}",
            f"Cc: {email.get('cc') or ''}",
            f"Date: {email.get('date') or '(unknown date)'}",
            "",
            email.get("bodyText") or "(empty body)",
        ]
    )
    language = "en" if body.language == "en" else "de"
    try:
        result = await read_enquiry_from_email(email_text, language)
        result["emailParts"] = []
        result["imagesRead"] = 0
        if body.parts:
            raw = await emails_repo.get_email_raw(email_id)
            if raw and raw.get("data"):
                is_msg = (email.get("fileFormat") or "").lower() == "msg"
                parsed = parse_email_buffer(bytes(raw["data"]), is_msg=is_msg)
                images = email_images(bytes(raw["data"]), is_msg, parsed)
                result["imagesRead"] = len(images)
                result["emailParts"] = await read_email_parts(parsed, images)
        return result
    except Exception as error:  # noqa: BLE001
        print("Reading the enquiry email failed:", repr(error))
        described = describe_extraction_error(error, "Could not read this email.")
        return JSONResponse(status_code=502, content={"error": described["message"]})


@app.delete("/api/emails/{email_id}")
async def delete_email(email_id: int):
    deleted = await emails_repo.delete_email(email_id)
    if not deleted:
        return JSONResponse(status_code=404, content={"error": "Email not found."})
    return {"ok": True}


@app.get("/api/emails/{email_id}/download")
async def download_email(email_id: int):
    raw = await emails_repo.get_email_raw(email_id)
    if raw is None:
        return JSONResponse(status_code=404, content={"error": "Email not found."})
    return Response(
        content=bytes(raw["data"]),
        media_type=raw["mimetype"] or "application/octet-stream",
        headers={"Content-Disposition": _content_disposition(raw["file_name"])},
    )


@app.get("/api/emails/attachments/{attachment_id}/download")
async def download_attachment(attachment_id: int):
    attachment = await emails_repo.get_attachment(attachment_id)
    if attachment is None:
        return JSONResponse(status_code=404, content={"error": "Attachment not found."})
    return Response(
        content=bytes(attachment["data"]),
        media_type=attachment["content_type"] or "application/octet-stream",
        headers={"Content-Disposition": _content_disposition(attachment["file_name"])},
    )


# --- Standards/document knowledge base lookup -------------------------------
# See services/kb_repo.py / kb_db.py. Fully separate from the
# documents/emails tables above. The Standards DB browsing page (search/
# list/get-full-document) has been removed along with its routes — this is
# the one KB route still in use, since the main Specification feature
# depends on it. Data itself is unaffected: it's read-only against tables
# populated out-of-band by a now-removed standalone CLI, never through HTTP.


# Condensed lookup consumed by the image/email extraction workflow (see
# frontend/src/pages/Documents.jsx) — takes whatever free text was read off
# a drawing/email as the surface-treatment/spec designation (e.g.
# "VW 13750 - Ofl-x633 TL227") and returns only the handful of cost-relevant
# facts, or {"matched": false} when nothing in the KB matches.
# The knowledge base and the norm catalogue don't change while the server
# runs (the catalogue syncs at startup), so lookups and the Norm Library
# list are answered from memory after the first time - /api/norms is ~450 KB
# built from several queries, a lookup ~0.4 s of database round trips.
_kb_lookup_cache = TTLCache(ttl_seconds=3600, max_entries=1000)
_norms_cache = TTLCache(ttl_seconds=3600, max_entries=1)


@app.get("/api/kb/lookup")
async def kb_lookup(q: str = ""):
    query = q.strip()
    if not query:
        return {"matched": False}
    cached = _kb_lookup_cache.get(query)
    if cached is not None:
        return cached
    result = await kb_repo.lookup_specification(query)
    return _kb_lookup_cache.set(query, result or {"matched": False})


# Every known norm code with its requirements, for the Norm Library page:
# the VW 13750 codes from the knowledge base plus the other customers'
# catalogue. Read-only. `testReportCycles` is what the test-report prefill
# would take for that norm (only PV 1210-style cycles the wizard offers).
@app.get("/api/norms")
async def list_norms():
    cached = _norms_cache.get("all")
    if cached is not None:
        return cached
    rows = []
    kb_ok = False
    try:
        for norm in await kb_repo.list_vw_norms():
            norm["testReportCycles"] = norm_catalog.wizard_cycles(norm.pop("lookupFacts"))
            rows.append(norm)
        kb_ok = True
    except Exception as error:  # noqa: BLE001 - the catalogue half still answers
        print("list_vw_norms failed:", repr(error))
    for entry in await norm_catalog.all_entries():
        spec = norm_catalog.to_specification(entry, entry["designation"])
        rows.append(
            {
                "customer": entry["customer"],
                "system": entry["system"],
                "code": entry["code"],
                "designation": entry["designation"],
                "meaning": entry.get("meaning"),
                "thickness": spec["thickness"],
                "facts": spec["keyFacts"],
                "source_document": entry.get("source_document"),
                "coverage": entry.get("coverage"),
                "notes": entry.get("notes"),
                "testReportCycles": norm_catalog.wizard_cycles(spec["keyFacts"]),
            }
        )
    result = {"rows": rows, "count": len(rows)}
    # only keep a complete answer - if the KB half failed, try again next time
    if kb_ok:
        _norms_cache.set("all", result)
    return result


# --- 8D Reports (Neon-backed) ---------------------------------------------
# See services/eightd_reports_db.py / eightd_reports_repo.py. The wizard
# creates a row on its first download (PDF or Word) and PATCHes the whole
# wizardState snapshot on every later one; the 8D Report Overview lists,
# reopens and deletes them. The summary fields are copies of wizard values
# for the list, all plain text (dates may be calendar weeks, e.g. "KW34").


class EightDReportBody(BaseModel):
    reportNo: str | None = None
    customerReference: str | None = None
    partName: str | None = None
    customer: str | None = None
    complaintDate: str | None = None
    wizardState: dict | None = None


@app.get("/api/eightd-reports")
async def list_eightd_reports():
    return await eightd_reports_repo.list_reports()


@app.get("/api/eightd-reports/{report_id}")
async def get_eightd_report(report_id: int):
    report = await eightd_reports_repo.get_report(report_id)
    if report is None:
        return JSONResponse(status_code=404, content={"error": "8D report not found."})
    return report


@app.post("/api/eightd-reports")
async def create_eightd_report(body: EightDReportBody):
    return await eightd_reports_repo.create_report(body.model_dump())


@app.patch("/api/eightd-reports/{report_id}")
async def update_eightd_report(report_id: int, body: EightDReportBody):
    updated = await eightd_reports_repo.update_report(report_id, body.model_dump())
    if updated is None:
        return JSONResponse(status_code=404, content={"error": "8D report not found."})
    return updated


@app.delete("/api/eightd-reports/{report_id}")
async def delete_eightd_report(report_id: int):
    deleted = await eightd_reports_repo.delete_report(report_id)
    if not deleted:
        return JSONResponse(status_code=404, content={"error": "8D report not found."})
    return {"ok": True}


# --- Test Reports (Neon-backed, images in Google Cloud Storage) ------------
# See services/test_reports_db.py, test_reports_repo.py, gcs_storage.py.
# A report row is created as a draft the moment "Test erforderlich" is
# chosen in Document Preview (document_id set, prefilled wizardState from
# whatever the Standards-KB lookup + drawing extraction already resolved)
# — or from scratch via the sidebar's "Generate Report" (document_id None).
# The wizard's Save button PATCHes the whole wizardState snapshot back;
# Download stays a pure client-side export, untouched by any of this.


class CreateTestReportBody(BaseModel):
    documentId: int | None = None
    reportNo: str = ""
    testObject: str = ""
    norm: str = ""
    wizardState: dict = {}
    testDate: str | None = None


class UpdateTestReportBody(BaseModel):
    reportNo: str | None = None
    testObject: str | None = None
    norm: str | None = None
    wizardState: dict | None = None
    testDate: str | None = None
    status: str | None = None


@app.get("/api/test-reports")
async def list_test_reports():
    return await test_reports_repo.list_reports()


@app.get("/api/test-reports/{report_id}")
async def get_test_report(report_id: int):
    report = await test_reports_repo.get_report(report_id)
    if report is None:
        return JSONResponse(status_code=404, content={"error": "Test report not found."})
    return report


# Lets Document Preview's "Test erforderlich" checkbox reflect reality when
# a document is reopened from All Documents, instead of always resetting to
# unchecked — returns null (200, not 404) when no report is linked, since
# "no report yet" is an entirely normal, expected answer here.
@app.get("/api/test-reports/by-document/{document_id}")
async def get_test_report_by_document(document_id: int):
    return await test_reports_repo.get_report_by_document_id(document_id)


@app.post("/api/test-reports")
async def create_test_report(body: CreateTestReportBody):
    if body.documentId is not None:
        document = await documents_repo.get_document(body.documentId)
        if document is None:
            return JSONResponse(status_code=400, content={"error": "documentId must reference an existing document."})
    return await test_reports_repo.create_report(
        body.documentId, body.reportNo, body.testObject, body.norm, body.wizardState, body.testDate
    )


@app.patch("/api/test-reports/{report_id}")
async def update_test_report(report_id: int, body: UpdateTestReportBody):
    updated = await test_reports_repo.update_report(
        report_id, body.reportNo, body.testObject, body.norm, body.wizardState, body.testDate, body.status
    )
    if updated is None:
        return JSONResponse(status_code=404, content={"error": "Test report not found."})
    return updated


@app.delete("/api/test-reports/{report_id}")
async def delete_test_report(report_id: int):
    deleted = await test_reports_repo.delete_report(report_id)
    if not deleted:
        return JSONResponse(status_code=404, content={"error": "Test report not found."})
    return {"ok": True}


# One image per call — `slot` is a free-form key the wizard chooses for its
# own bookkeeping (e.g. "cycle5.before", "crosscut.corrosion.after") so the
# same generic endpoint covers every photo slot in the wizard without the
# backend needing to know its shape. Returns the object path only, never a
# URL — see gcs_storage.py's signed_url() for why reads are always signed
# fresh rather than a stored link ever being reused.
@app.post("/api/test-reports/{report_id}/images")
async def upload_test_report_image(report_id: int, file: UploadFile = File(...), slot: str = Form(...)):
    report = await test_reports_repo.get_report(report_id)
    if report is None:
        return JSONResponse(status_code=404, content={"error": "Test report not found."})

    try:
        data = await _read_and_check_size(file)
    except ValueError as error:
        return JSONResponse(status_code=400, content={"error": f"Upload error: {error}"})

    try:
        upload_result = gcs_storage.upload_image(report_id, slot, data, file.content_type, file.filename)
    except RuntimeError as error:
        # GCS_BUCKET_NAME not configured yet — a setup problem, not a
        # per-request one, so this is a 500 rather than a 400.
        return JSONResponse(status_code=500, content={"error": str(error)})

    return await test_reports_repo.record_image(report_id, slot, upload_result)


# Proxies the image back through the backend rather than issuing a signed
# URL — see gcs_storage.py's download_bytes() for why. Same downstream
# shape as GET /api/emails/attachments/{id}/download, just backed by GCS
# instead of a BYTEA column; the frontend treats it as a plain image URL
# either way (an <img src=...> pointed at this endpoint works as-is).
@app.get("/api/test-reports/{report_id}/images/{object_path:path}/url")
async def get_test_report_image(report_id: int, object_path: str):
    owns = await test_reports_repo.image_belongs_to_report(report_id, object_path)
    if not owns:
        return JSONResponse(status_code=404, content={"error": "Image not found on this report."})
    try:
        data, content_type = gcs_storage.download_bytes(object_path)
    except RuntimeError as error:
        return JSONResponse(status_code=500, content={"error": str(error)})
    return Response(content=data, media_type=content_type)


@app.delete("/api/test-reports/{report_id}/images/{object_path:path}")
async def delete_test_report_image(report_id: int, object_path: str):
    try:
        deleted = await test_reports_repo.delete_image(report_id, object_path)
    except RuntimeError as error:
        return JSONResponse(status_code=500, content={"error": str(error)})
    if not deleted:
        return JSONResponse(status_code=404, content={"error": "Image not found on this report."})
    return {"ok": True}


# --- Production View (daily "Auswertungen" workbook) ------------------------
# See services/production_import.py (parser), production_db.py (tables),
# production_repo.py. Upload is two-step: POST /import parses the file and
# returns a preview (nothing written yet), POST /import/{id}/commit writes
# it, DELETE /import/{id} drops the preview. The dashboard reads
# /backlog; /metrics lists everything stored.


# Every error below answers {"error": <English text>, "code": <stable id>} -
# the Upload page shows its own (translated) message per code.
def _production_error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": message, "code": code})


def _check_upload(file: UploadFile, content: bytes) -> JSONResponse | None:
    if not content:
        return _production_error(400, "empty_file", "The file is empty.")
    if len(content) > MAX_FILE_SIZE_BYTES:
        return _production_error(413, "too_large", "The file is larger than 30 MB.")
    if not (file.filename or "").lower().endswith((".xlsx", ".xlsm")):
        return _production_error(400, "wrong_type", "Please upload an Excel file (.xlsx).")
    return None


@app.post("/api/production/import")
async def preview_production_import(file: UploadFile = File(...)):
    content = await file.read()
    rejected = _check_upload(file, content)
    if rejected:
        return rejected
    file_name = file.filename or "upload.xlsx"
    try:
        return await production_repo.preview_import(content, file_name)
    except production_repo.ImportFileError as error:
        # a bad file is part of the history too, like the automatic feed's
        await production_repo.record_upload(file_name, content, "manual", "failed", {"error": error.message, "code": error.code})
        return _production_error(400, error.code, error.message)
    except Exception as error:
        print("production preview failed:", repr(error))
        return _production_error(500, "server_error", "The file could not be checked because of a server problem. Please try again.")


# The daily automatic feed: automation/osteks-sync/osteks-sync.ps1 runs on
# the machine that can see the \\cgn-fs01\Auswertungen share and posts the
# workbook here every morning. Guarded by a shared secret in the
# X-Import-Key header (PRODUCTION_IMPORT_KEY in the server's environment) -
# without that variable set, the endpoint is switched off. ?final=true marks
# the sender's last attempt of the morning (see production_repo.auto_import).
@app.post("/api/production/import/auto")
async def auto_production_import(
    file: UploadFile = File(...),
    final: bool = False,
    x_import_key: str | None = Header(default=None),
):
    expected = os.environ.get("PRODUCTION_IMPORT_KEY", "")
    if not expected:
        return JSONResponse(status_code=503, content={"error": "Automatic import is not configured on this server."})
    if not x_import_key or not hmac.compare_digest(x_import_key.encode(), expected.encode()):
        print("auto import: rejected a request with a wrong or missing key")
        return JSONResponse(status_code=401, content={"error": "Invalid import key."})
    content = await file.read()
    rejected = _check_upload(file, content)
    if rejected:
        return rejected
    try:
        result = await production_repo.auto_import(content, file.filename or "auto.xlsx", final)
    except Exception as error:  # database / server problem - the sender retries
        print("auto import failed:", repr(error))
        return _production_error(500, "server_error", "Server problem while importing - will be retried.")
    print(f"auto import: {file.filename} -> {result['status']}")
    return JSONResponse(status_code=422 if result["status"] == "failed" else 200, content=result)


@app.get("/api/production/import/pending")
async def pending_production_import():
    return {"upload": await production_repo.latest_pending_preview()}


@app.post("/api/production/import/{upload_id}/commit")
async def commit_production_import(upload_id: int):
    try:
        upload = await production_repo.commit_import(upload_id)
    except ValueError as error:
        return _production_error(409, "already_processed", str(error))
    except Exception as error:
        # the save runs in one transaction - on any failure nothing is written
        print("production commit failed:", repr(error))
        return _production_error(500, "save_failed", "Saving failed - nothing was changed. Please try again.")
    if upload is None:
        return _production_error(404, "not_found", "This upload no longer exists - please upload the file again.")
    return upload


@app.delete("/api/production/import/{upload_id}")
async def discard_production_import(upload_id: int):
    if not await production_repo.discard_import(upload_id):
        return JSONResponse(status_code=404, content={"error": "No pending preview with this id."})
    return {"ok": True}


@app.get("/api/production/uploads")
async def list_production_uploads():
    return await production_repo.list_uploads()


@app.get("/api/production/backlog")
async def production_backlog(date_from: str | None = None, date_to: str | None = None):
    try:
        start = date.fromisoformat(date_from) if date_from else None
        end = date.fromisoformat(date_to) if date_to else None
    except ValueError:
        return JSONResponse(status_code=400, content={"error": "Dates must be YYYY-MM-DD."})
    return await production_repo.backlog_series(start, end)


@app.get("/api/production/metrics")
async def production_metrics():
    return await production_repo.metric_coverage()


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    print("Unexpected server error:", repr(exc))
    return JSONResponse(status_code=500, content={"error": "Unexpected server error."})


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", 5001))
    if not os.environ.get("OPENAI_API_KEY"):
        print("OPENAI_API_KEY is not set — copy backend/.env.example to backend/.env and add your key.")
    if not os.environ.get("DATABASE_URL"):
        print("DATABASE_URL is not set — copy backend/.env.example to backend/.env and add your Neon connection string.")
    print(f"Extraction backend (Python) listening on http://localhost:{port}")
    uvicorn.run(app, host="0.0.0.0", port=port)
