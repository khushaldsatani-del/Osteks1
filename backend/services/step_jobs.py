# Big STEP files are read by the STEP worker - a Cloud Run Job with much
# more memory than the main server, started per file and off otherwise -
# instead of on the main server, so a heavy part can never restart the
# server for everyone else. Everything a job needs lives in the storage
# bucket under step-jobs/<id>/ and is deleted once the page has its answer:
#   part-000.gz ...  the compressed file in 16 MB pieces (Cloud Run refuses
#                    requests over 32 MB), joined into upload.step.gz
#   status.json      {"state": queued | running | done | failed, ...}
#   result.json.gz   the step_reader answer, once done. The page fetches it
#                    in 16 MB pieces as it is and unpacks it itself: the
#                    main server never unpacks it - a 70 MB answer turned
#                    into ~1 GB of Python objects there and failed
# The worker itself is backend/step_job.py (same image as the main server).
# With STEP_JOB_LOCAL=1 the same files live in a temporary folder instead.
import gzip
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from services import gcs_storage

PREFIX = "step-jobs"
MAX_PART_BYTES = 17 * 1024 * 1024  # the page sends 16 MB pieces
MAX_PARTS = 32  # what one storage "compose" joins - 512 MB compressed
# the biggest STEP file the worker unpacks (~4x the compressed size)
MAX_JOB_STEP_BYTES = 500 * 1024 * 1024
# pieces of the compressed answer, one response each (Cloud Run: max 32 MB)
RESULT_PART_BYTES = 16 * 1024 * 1024
# A job that never started (no worker, quota) or died without a word ends
# as failed after this long, so the page doesn't wait forever.
QUEUED_TIMEOUT_S = 15 * 60
RUNNING_TIMEOUT_S = 70 * 60
BACKEND_DIR = Path(__file__).resolve().parent.parent

_ID = re.compile(r"^[0-9a-f]{32}$")


class JobError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _local() -> bool:
    return os.environ.get("STEP_JOB_LOCAL") == "1"


def available() -> bool:
    """A worker is set up: STEP_JOB_NAME (the Cloud Run Job, files in the
    bucket) or STEP_JOB_LOCAL=1 (step_job.py on this machine, files in a
    temporary folder - for local testing, no Google login needed)."""
    return _local() or (bool(os.environ.get("STEP_JOB_NAME")) and bool(os.environ.get("GCS_BUCKET_NAME")))


def _bucket():
    return gcs_storage._get_client().bucket(gcs_storage._bucket_name())


class _LocalBlob:
    """The few storage calls the jobs use, on a folder - STEP_JOB_LOCAL only."""

    root = Path(tempfile.gettempdir()) / "osteks-step-jobs"

    def __init__(self, name: str):
        self.path = self.root / name
        self.name = name
        self.time_created = datetime.fromtimestamp(self.path.stat().st_mtime, timezone.utc) if self.path.exists() else None

    def upload_from_string(self, data, content_type=None):  # noqa: ARG002
        self.path.parent.mkdir(parents=True, exist_ok=True)
        part = self.path.with_suffix(".part")
        part.write_bytes(data.encode() if isinstance(data, str) else data)
        part.replace(self.path)

    def download_as_bytes(self, start=None, end=None):
        # like the bucket's: end is the last byte, included
        with self.path.open("rb") as f:
            f.seek(start or 0)
            return f.read() if end is None else f.read(end - (start or 0) + 1)

    def open(self, mode="rb"):
        return self.path.open(mode)

    def delete(self):
        self.path.unlink(missing_ok=True)

    def compose(self, sources):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.path.open("wb") as out:
            for source in sources:
                out.write(source.path.read_bytes())

    @classmethod
    def list(cls, prefix: str):
        return [cls(str(p.relative_to(cls.root))) for p in cls.root.glob("**/*") if p.is_file() and str(p.relative_to(cls.root)).startswith(prefix)]


def _list(prefix: str):
    return _LocalBlob.list(prefix) if _local() else list(_bucket().list_blobs(prefix=prefix))


def _blob(job_id: str, name: str):
    if not _ID.match(job_id):
        raise JobError("not_found")
    key = f"{PREFIX}/{job_id}/{name}"
    return _LocalBlob(key) if _local() else _bucket().blob(key)


def _now() -> float:
    return time.time()


def write_status(job_id: str, **status) -> None:
    status["updatedAt"] = _now()
    _blob(job_id, "status.json").upload_from_string(json.dumps(status), content_type="application/json")


def read_status(job_id: str) -> dict | None:
    blob = _blob(job_id, "status.json")
    try:
        return json.loads(blob.download_as_bytes())
    except Exception:  # noqa: BLE001 - missing or half-written
        return None


def _delete_job(job_id: str) -> None:
    for blob in _list(f"{PREFIX}/{job_id}/"):
        blob.delete()


def _delete_old_jobs() -> None:
    # leftovers of pages closed while a job ran - nothing older than a day
    cutoff = datetime.now(timezone.utc) - timedelta(days=1)
    for blob in _list(f"{PREFIX}/"):
        if blob.time_created and blob.time_created < cutoff:
            blob.delete()


def create_job(file_name: str) -> str:
    _delete_old_jobs()
    job_id = uuid.uuid4().hex
    write_status(job_id, state="uploading", fileName=file_name, createdAt=_now())
    return job_id


def put_part(job_id: str, index: int, data: bytes) -> None:
    if not 0 <= index < MAX_PARTS:
        raise JobError("too_big")
    if len(data) > MAX_PART_BYTES:
        raise JobError("too_big")
    if read_status(job_id) is None:
        raise JobError("not_found")
    _blob(job_id, f"part-{index:03d}.gz").upload_from_string(data, content_type="application/gzip")


def start_job(job_id: str, parts: int) -> None:
    status = read_status(job_id)
    if status is None:
        raise JobError("not_found")
    if not 1 <= parts <= MAX_PARTS:
        raise JobError("too_big")
    sources = [_blob(job_id, f"part-{i:03d}.gz") for i in range(parts)]
    target = _blob(job_id, "upload.step.gz")
    target.compose(sources)
    for blob in sources:
        blob.delete()
    write_status(job_id, state="queued", fileName=status.get("fileName", ""), createdAt=status.get("createdAt", _now()))
    try:
        _run_worker(job_id)
    except Exception as error:  # noqa: BLE001
        print("Starting the STEP worker failed:", repr(error), flush=True)
        write_status(job_id, state="failed", error="unavailable", fileName=status.get("fileName", ""))


def _run_worker(job_id: str) -> None:
    job_name = os.environ.get("STEP_JOB_NAME")
    if job_name:
        # one execution of the Cloud Run Job, told which upload to read
        import google.auth
        from google.auth.transport.requests import AuthorizedSession

        credentials, project = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
        project = os.environ.get("GOOGLE_CLOUD_PROJECT") or project
        region = os.environ.get("STEP_JOB_REGION", "europe-west1")
        url = f"https://run.googleapis.com/v2/projects/{project}/locations/{region}/jobs/{job_name}:run"
        body = {"overrides": {"containerOverrides": [{"env": [{"name": "STEP_JOB_ID", "value": job_id}]}]}}
        response = AuthorizedSession(credentials).post(url, json=body, timeout=30)
        if response.status_code >= 300:
            raise RuntimeError(f"Cloud Run Job answered {response.status_code}: {response.text[:300]}")
    elif os.environ.get("STEP_JOB_LOCAL") == "1":
        subprocess.Popen([sys.executable, "step_job.py"], cwd=BACKEND_DIR, env={**os.environ, "STEP_JOB_ID": job_id})
    else:
        raise RuntimeError("No STEP worker configured (STEP_JOB_NAME).")


def save_result(job_id: str, result: dict) -> int:
    """The worker's answer, compressed (~6x smaller); returns its size."""
    packed = gzip.compress(json.dumps(result).encode(), 6)
    _blob(job_id, "result.json.gz").upload_from_string(packed, content_type="application/gzip")
    return len(packed)


def job_answer(job_id: str) -> dict:
    """What the page polls: {state}; once done how many answer pieces to
    fetch (the job is deleted when the page says it has them - a failed
    fetch can be tried again), once failed the error code."""
    status = read_status(job_id)
    if status is None:
        raise JobError("not_found")
    state = status.get("state")
    age = _now() - float(status.get("updatedAt", _now()))
    if state in ("uploading", "queued") and age > QUEUED_TIMEOUT_S:
        state, status["error"] = "failed", "unavailable"
    if state == "running" and age > RUNNING_TIMEOUT_S:
        state, status["error"] = "failed", "too_slow"
    if state == "done":
        size = int(status.get("resultBytes") or 0)
        return {"state": "done", "parts": max(1, -(-size // RESULT_PART_BYTES))}
    if state == "failed":
        _delete_job(job_id)
        return {"state": "failed", "error": status.get("error") or "not_readable"}
    return {"state": state}


def result_part(job_id: str, index: int) -> bytes:
    """One piece of the compressed answer, passed on untouched."""
    status = read_status(job_id)
    if status is None or status.get("state") != "done":
        raise JobError("not_found")
    size = int(status.get("resultBytes") or 0)
    start = index * RESULT_PART_BYTES
    if index < 0 or start >= max(size, 1):
        raise JobError("not_found")
    end = min(start + RESULT_PART_BYTES, size) - 1
    return _blob(job_id, "result.json.gz").download_as_bytes(start=start, end=end)


def finish_job(job_id: str) -> None:
    """The page has the answer: nothing of the job is kept."""
    _delete_job(job_id)
