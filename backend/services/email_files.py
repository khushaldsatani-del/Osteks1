import base64
import hashlib
import io
import re
from email import policy
from email.parser import BytesParser

import extract_msg
from PIL import Image

# The files inside an enquiry email that Work Place can calculate from:
# drawings (PDF / image / TIFF), STEP files and ZIP / 7z / RAR archives
# (opened in the browser, so a big STEP archive is not sent back unpacked
# - Cloud Run answers at most 32 MB). Signature
# logos and social media icons are left out. No AI here - the page then
# runs every file through the same one-at-a-time upload as a drop, and
# the email itself is read only for the customer.

DRAWING_EXTENSIONS = {"pdf", "png", "jpg", "jpeg", "tif", "tiff"}
STEP_EXTENSIONS = {"step", "stp"}
ZIP_EXTENSIONS = {"zip"}
ARCHIVE_EXTENSIONS = {"7z", "rar"}
_IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/tiff": "tif"}
_ZIP_TYPES = {"application/zip", "application/x-zip-compressed", "application/x-zip"}
_ARCHIVE_TYPES = {
    "application/x-7z-compressed": "7z",
    "application/vnd.rar": "rar",
    "application/x-rar-compressed": "rar",
    "application/x-rar": "rar",
}

# Everything is sent back base64-encoded (a third bigger) in one answer,
# which Cloud Run caps at 32 MB - above this the user saves the files from
# Outlook and drops them instead.
MAX_FILES_BYTES = 22 * 1024 * 1024


class FilesTooBig(Exception):
    pass

# A signature picture is small (social icons 16-64 px, logos and banners a
# few hundred px wide but flat); a drawing or screenshot someone pastes in
# is bigger on both sides. A name like "linkedin.png" settles it anyway.
_MIN_DRAWING_LONG_SIDE_PX = 400
_MIN_DRAWING_SHORT_SIDE_PX = 150
_ICON_NAME = re.compile(
    r"facebook|instagram|linkedin|xing|twitter|youtube|tiktok|whatsapp|pinterest|logo|icon|signatur|banner|social",
    re.IGNORECASE,
)


def _extension(name: str) -> str:
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def _named(name: str, content_type: str, index: int) -> str:
    name = (name or "").strip().replace("/", "_").replace("\\", "_")
    if name and _extension(name):
        return name
    ext = _IMAGE_TYPES.get(content_type) or _ARCHIVE_TYPES.get(content_type) or ("zip" if content_type in _ZIP_TYPES else "")
    base = name or f"attachment-{index + 1}"
    return f"{base}.{ext}" if ext else base


def _is_icon(name: str, data: bytes) -> bool:
    if _ICON_NAME.search(name):
        return True
    try:
        with Image.open(io.BytesIO(data)) as image:
            width, height = image.size
    except Exception:  # noqa: BLE001 - not a picture the drawing reader could use either
        return True
    return max(width, height) < _MIN_DRAWING_LONG_SIDE_PX or min(width, height) < _MIN_DRAWING_SHORT_SIDE_PX


# Every file part of an .eml, also pictures placed inside the text (Outlook
# sends those as multipart/related parts without "attachment" marking).
def _eml_parts(raw: bytes) -> list[tuple[str, str, bytes]]:
    message = BytesParser(policy=policy.default).parsebytes(raw)
    found = []
    for part in message.walk():
        if part.is_multipart():
            continue
        content_type = part.get_content_type()
        filename = part.get_filename()
        if not filename and content_type in ("text/plain", "text/html"):
            continue  # the email's own text
        try:
            data = part.get_payload(decode=True)
        except Exception:  # noqa: BLE001 - a broken part is skipped
            continue
        if isinstance(data, bytes) and data:
            found.append((filename or "", content_type, data))
    return found


# Outlook files, including the attachments of an email forwarded inside it
# (Outlook attaches the original as an embedded message).
def _msg_parts(raw: bytes) -> list[tuple[str, str, bytes]]:
    found = []

    def walk(message, depth=0):
        for attachment in message.attachments:
            data = attachment.data
            if isinstance(data, (bytes, bytearray)):
                found.append((attachment.getFilename() or "", (attachment.mimetype or "").lower(), bytes(data)))
            elif depth < 2 and hasattr(data, "attachments"):
                walk(data, depth + 1)

    msg = extract_msg.openMsg(raw)
    try:
        walk(msg)
    finally:
        msg.close()
    return found


def email_files(raw: bytes, is_msg: bool) -> dict:
    parts = _msg_parts(raw) if is_msg else _eml_parts(raw)
    files, icons, ignored, seen = [], [], [], set()
    for index, (given_name, content_type, data) in enumerate(parts):
        name = _named(given_name, content_type, index)
        ext = _extension(name)
        if ext in STEP_EXTENSIONS:
            kind = "step"
        elif ext in ZIP_EXTENSIONS or content_type in _ZIP_TYPES:
            kind = "zip"
        elif ext in ARCHIVE_EXTENSIONS:
            kind = "archive"
        elif ext in DRAWING_EXTENSIONS:
            kind = "drawing"
        else:
            # Word, Excel ... nothing to calculate from; named for the user
            # when it was a real attachment (not a calendar or text part)
            if given_name.strip():
                ignored.append(name)
            continue
        # the same picture is often in an email twice (inline and attached)
        digest = hashlib.sha1(data).hexdigest()
        if digest in seen:
            continue
        seen.add(digest)
        if kind == "drawing" and ext not in ("pdf",) and _is_icon(name, data):
            icons.append(name)
            continue
        files.append(
            {
                "name": name,
                "kind": kind,
                "contentType": content_type or "application/octet-stream",
                "size": len(data),
                "data": base64.b64encode(data).decode("ascii"),
            }
        )
    if sum(f["size"] for f in files) > MAX_FILES_BYTES:
        raise FilesTooBig()
    return {"files": files, "skippedPictures": len(icons), "ignored": ignored}
