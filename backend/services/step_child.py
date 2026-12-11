# Runs one STEP reading in its own process: `python -m services.step_child
# IN.step OUT.json`. services/step_guard.py starts it and stops it when it
# needs more memory than the machine has, so a heavy file ends with a clear
# "too_complex" answer instead of taking the whole server down with it.
import json
import sys
from pathlib import Path


def main(source: str, target: str) -> None:
    out = Path(target)
    try:
        from services.step_reader import analyse
    except Exception as error:  # noqa: BLE001
        print("STEP reader unavailable:", repr(error), flush=True)
        out.write_text(json.dumps({"error": "unavailable"}))
        return
    path = Path(source)
    try:
        result = analyse(path, path.read_bytes())
    except ValueError as error:
        result = {"error": str(error)}
    except Exception as error:  # noqa: BLE001
        print("STEP reading failed:", repr(error), flush=True)
        result = {"error": "not_readable"}
    # written under another name and renamed, so the parent never reads a
    # half-written answer
    part = out.with_suffix(".part")
    part.write_text(json.dumps(result))
    part.replace(out)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
