# Reads a STEP file in a child process (services/step_child.py) and stops
# it before it uses more memory than the machine has. OpenCascade's memory
# depends on how complex the part is, not on the file size (an 80 MB part
# with many holes needed 3 GB), so no size limit can protect the server -
# only watching the reading itself can. On Cloud Run an out-of-memory
# reading would otherwise restart the whole instance and break every other
# request on it ("Server nicht erreichbar" on the page).
import json
import os
import subprocess
import sys
import threading
import time
import zlib
from pathlib import Path

MB = 1024 * 1024
BACKEND_DIR = Path(__file__).resolve().parent.parent
# the machine's memory minus this share stays for the server itself and
# the kernel; the reading gets the rest
SAFETY_SHARE = 0.15

# One reading at a time per machine: two big ones side by side would each
# see the full budget and together still run out of memory.
_one_at_a_time = threading.Lock()


class StepError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _read_int(path: str) -> int | None:
    try:
        text = Path(path).read_text().strip()
    except OSError:
        return None
    return int(text) if text.isdigit() else None


def _proc_kb(path: str, field: str) -> int | None:
    try:
        for line in Path(path).read_text().splitlines():
            if line.startswith(field + ":"):
                return int(line.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        return None
    return None


def memory_budget_bytes() -> int | None:
    """How much the reading may use - None (no watch) where the machine
    doesn't say, e.g. on a Mac, where the system swaps instead of killing."""
    override = os.environ.get("STEP_MEMORY_LIMIT_MB", "")
    if override.isdigit():
        return int(override) * MB
    limit = (
        _read_int("/sys/fs/cgroup/memory.max")
        or _read_int("/sys/fs/cgroup/memory/memory.limit_in_bytes")
        or _proc_kb("/proc/meminfo", "MemTotal")
    )
    if not limit or limit > 1 << 50:
        return None
    used = (
        _read_int("/sys/fs/cgroup/memory.current")
        or _read_int("/sys/fs/cgroup/memory/memory.usage_in_bytes")
        or _proc_kb("/proc/self/status", "VmRSS")
        or 0
    )
    return int(limit * (1 - SAFETY_SHARE)) - used


def _rss(pid: int) -> int:
    rss = _proc_kb(f"/proc/{pid}/status", "VmRSS")
    if rss is not None:
        return rss
    try:  # macOS / no /proc
        out = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True, check=False)
        return int(out.stdout.strip() or 0) * 1024
    except (OSError, ValueError):
        return 0


def save_upload(stream, path: Path, limit: int, gzipped: bool) -> int:
    """Writes an uploaded STEP file to `path` in pieces (never whole in
    memory) and returns its size; stops at `limit` + 1 bytes, so the caller
    can answer too_big. Raises zlib.error / OSError for a broken gzip."""
    inflater = zlib.decompressobj(16 + zlib.MAX_WBITS) if gzipped else None
    written = 0
    with path.open("wb") as out:
        while written <= limit:
            chunk = stream.read(MB)
            if not chunk:
                if inflater:
                    tail = inflater.flush()
                    out.write(tail)
                    written += len(tail)
                break
            if inflater:
                chunk = inflater.decompress(chunk, limit + 1 - written)
                while inflater.unconsumed_tail and written + len(chunk) <= limit:
                    chunk += inflater.decompress(inflater.unconsumed_tail, limit + 1 - written - len(chunk))
            out.write(chunk)
            written += len(chunk)
    return written


def read_step(path: Path, timeout_s: float | None = None) -> dict:
    """The step_reader answer for the file at `path`, or StepError with a
    code the page translates (too_complex, too_slow, not_readable,
    no_geometry, unavailable)."""
    with _one_at_a_time:
        budget = memory_budget_bytes()
        out = path.with_name(path.name + ".json")
        child = subprocess.Popen([sys.executable, "-m", "services.step_child", str(path), str(out)], cwd=BACKEND_DIR)
        started = time.monotonic()
        peak = 0
        try:
            while child.poll() is None:
                if budget is not None:
                    peak = max(peak, _rss(child.pid))
                    if peak > budget:
                        print(f"STEP reading stopped: {peak // MB} MB > budget {budget // MB} MB", flush=True)
                        raise StepError("too_complex")
                if timeout_s and time.monotonic() - started > timeout_s:
                    raise StepError("too_slow")
                time.sleep(0.1)
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
        try:
            if not out.exists():
                # killed from outside - the system's own out-of-memory killer
                raise StepError("too_complex" if child.returncode in (-9, 137) else "not_readable")
            result = json.loads(out.read_text())
        finally:
            out.unlink(missing_ok=True)
    if isinstance(result, dict) and isinstance(result.get("error"), str):
        raise StepError(result["error"])
    return result
