# The 3D models behind an offer's STEP files, so the 3D view still opens
# after a reload, on another computer or from a saved offer. Not the STEP
# file itself: the page stores the geometry answer it already has,
# compressed (an 80 MB STEP file gives ~0.8 MB), as step-models/<id>.json.gz.
# The part in the offer only keeps the id.
#
# User's decision (2026-12-22): a model is kept for 30 days, then deleted.
# The offer keeps its values (surface, weight, thickness, size) for good.
# An expired model is never handed out, even if the sweep has not removed
# it yet, so the 30 days hold whatever the server was doing meanwhile.
import asyncio
import re
import zlib
from datetime import datetime, timedelta, timezone

from google.api_core.exceptions import NotFound, PreconditionFailed

from services import step_jobs

PREFIX = "step-models"
KEEP_DAYS = 30  # keep in sync with stepModelStore.js's STEP_MODEL_DAYS
# one response each - Cloud Run refuses anything over 32 MB
MAX_MODEL_BYTES = 30 * 1024 * 1024
# unpacked size the page still opens; also stops a "zip bomb"
MAX_UNPACKED_BYTES = 400 * 1024 * 1024
SWEEP_EVERY_S = 6 * 60 * 60

_ID = re.compile(r"[0-9a-f]{32}")
# only what this module wrote itself may ever be swept
_KEY = re.compile(rf"{PREFIX}/[0-9a-f]{{32}}\.json\.gz")


class ModelError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _key(model_id: str) -> str:
    if not _ID.fullmatch(model_id):
        raise ModelError("not_found")
    return f"{PREFIX}/{model_id}.json.gz"


def _find(key: str):
    """The stored object with its creation time, None if there is none."""
    if step_jobs._local():
        blob = step_jobs._LocalBlob(key)
        return blob if blob.time_created else None
    return step_jobs._bucket().get_blob(key)


def _expired(blob) -> bool:
    return datetime.now(timezone.utc) - blob.time_created >= timedelta(days=KEEP_DAYS)


def _check_complete(data: bytes) -> None:
    # unpacked in pieces and thrown away: a cut-off upload must fail now,
    # not weeks later when somebody opens the 3D view
    unpacker = zlib.decompressobj(wbits=31)
    size = 0
    try:
        chunk = unpacker.decompress(data, 8 * 1024 * 1024)
        while chunk:
            size += len(chunk)
            if size > MAX_UNPACKED_BYTES:
                raise ModelError("too_big")
            chunk = unpacker.decompress(unpacker.unconsumed_tail, 8 * 1024 * 1024)
    except zlib.error as error:
        raise ModelError("damaged") from error
    if not unpacker.eof or not size:
        raise ModelError("damaged")


def save(model_id: str, data: bytes) -> None:
    """Store one model. Sending the same id again (the page retries after a
    lost answer) keeps the first one - a stored model never changes."""
    key = _key(model_id)
    if len(data) > MAX_MODEL_BYTES:
        raise ModelError("too_big")
    _check_complete(data)
    if step_jobs._local():
        if _find(key) is None:
            step_jobs._LocalBlob(key).upload_from_string(data)
        return
    try:
        step_jobs._bucket().blob(key).upload_from_string(data, content_type="application/gzip", if_generation_match=0)
    except PreconditionFailed:
        pass  # already stored by the first try


def load(model_id: str) -> bytes:
    blob = _find(_key(model_id))
    if blob is None:
        raise ModelError("not_found")
    if _expired(blob):
        raise ModelError("expired")
    try:
        return blob.download_as_bytes()
    except (NotFound, FileNotFoundError) as error:  # swept in between
        raise ModelError("not_found") from error


def delete_expired() -> int:
    """Remove every model older than KEEP_DAYS; returns how many."""
    deleted = 0
    for blob in step_jobs._list(f"{PREFIX}/"):
        if not (_KEY.fullmatch(blob.name) and blob.time_created and _expired(blob)):
            continue
        try:
            blob.delete()
            deleted += 1
        except NotFound:
            pass  # another server instance was faster
        except Exception as error:  # noqa: BLE001 - one bad object must not stop the rest
            print("Deleting an expired 3D model failed:", repr(error))
    return deleted


async def sweep_loop() -> None:
    """At every server start, then every few hours while it runs. A failed
    sweep (storage not reachable) is only logged and tried again later."""
    while True:
        try:
            deleted = await asyncio.to_thread(delete_expired)
            if deleted:
                print(f"Deleted {deleted} 3D model(s) older than {KEEP_DAYS} days")
        except Exception as error:  # noqa: BLE001
            print("Sweeping old 3D models failed:", repr(error))
        await asyncio.sleep(SWEEP_EVERY_S)
