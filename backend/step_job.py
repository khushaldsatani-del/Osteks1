# The STEP worker: one run reads one big STEP file and stops. It is the same
# image as the main server, run as the Cloud Run Job STEP_JOB_NAME with much
# more memory (see services/step_jobs.py and backend/README.md). The main
# server starts it with STEP_JOB_ID; the file and the answer go through the
# storage bucket. Memory is still watched (services/step_guard.py), so even
# a part too heavy for the worker ends as "too_complex" and not in silence.
import json
import os
import shutil
import sys
import tempfile
import time
import zlib
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

from services import step_guard, step_jobs  # noqa: E402

# a little under the job's own time limit, so the answer still gets written
READ_TIMEOUT_S = float(os.environ.get("STEP_READ_TIMEOUT_S", 55 * 60))


def main() -> int:
    job_id = os.environ.get("STEP_JOB_ID", "")
    status = step_jobs.read_status(job_id) if job_id else None
    if status is None:
        print("STEP job: no such job", job_id, flush=True)
        return 1
    file_name = status.get("fileName", "")
    step_jobs.write_status(job_id, state="running", fileName=file_name, startedAt=time.time())
    started = time.time()
    tmp_dir = Path(tempfile.mkdtemp(prefix="osteks_stepjob_"))
    try:
        path = tmp_dir / "upload.step"
        upload = step_jobs._blob(job_id, "upload.step.gz")
        try:
            with upload.open("rb") as stream:
                size = step_guard.save_upload(stream, path, step_jobs.MAX_JOB_STEP_BYTES, gzipped=True)
        except (OSError, EOFError, zlib.error):
            raise step_guard.StepError("not_readable") from None
        upload.delete()
        if size > step_jobs.MAX_JOB_STEP_BYTES:
            raise step_guard.StepError("too_big")
        result = step_guard.read_step(path, timeout_s=READ_TIMEOUT_S)
        result["uploadName"] = file_name
        result["uploadBytes"] = size
        step_jobs._blob(job_id, "result.json").upload_from_string(
            json.dumps(result), content_type="application/json"
        )
        step_jobs.write_status(job_id, state="done", fileName=file_name)
        print(f"STEP job {job_id}: {size // (1024 * 1024)} MB read in {time.time() - started:.0f} s", flush=True)
        return 0
    except step_guard.StepError as error:
        print(f"STEP job {job_id}: {error.code}", flush=True)
        step_jobs.write_status(job_id, state="failed", error=error.code, fileName=file_name)
        return 0
    except Exception as error:  # noqa: BLE001
        print(f"STEP job {job_id} failed:", repr(error), flush=True)
        step_jobs.write_status(job_id, state="failed", error="not_readable", fileName=file_name)
        return 0
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
