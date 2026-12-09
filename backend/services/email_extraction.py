import io
import re
from email import policy
from email.parser import BytesParser

from PIL import Image, ImageOps

from services import openai_client
from services.norm_text import normalize_ofl_designation

# Orchestration for the email-only calculation source (main.py's
# /api/extract-email). Deliberately NOT in email_processing.py — that
# module's own doc comment says parsing never calls an AI model, and this
# file's whole job is to do exactly that, so keeping them separate keeps
# that comment true and the storage/AI boundary easy to see at a glance.

# Below this, an "image" attachment is almost always a tracking pixel or a
# tiny inline icon, not a genuine engineering screenshot — skip it rather
# than spend a vision-model image slot on it.
_MIN_ATTACHMENT_BYTES = 3 * 1024

# Cost control: a real calculation-relevant screenshot count per email is
# small; this is a generous ceiling, not a typical case.
_MAX_EMAIL_IMAGES = 6

_MAX_EMAIL_IMAGE_EDGE_PX = 2048

_NOT_SPECIFIED = "Not specified in email"

# Fields that always get their own line, using "Not specified in email"
# when null — mirrors the drawing pipeline's single-part OUTPUT FORMAT
# convention exactly, so the existing frontend parser
# (extractionParser.js's parseExtractionSummary/parseOfferDetailsFields,
# and its NOT_SPECIFIED regex) needs zero changes to understand these
# lines.
_ALWAYS_PRESENT_FIELDS = [
    ("partNumber", "Part Number"),
    ("partName", "Part Name"),
    ("material", "Material"),
    ("materialGrade", "Material Grade"),
    ("materialStandard", "Material Standard"),
    ("sheetThickness", "Sheet Thickness"),
    ("weight", "Weight"),
    ("surfaceTreatment", "Surface Treatment"),
    ("coatingThickness", "Coating Thickness"),
    ("specificWeight", "Specific Weight"),
]

# Fields whose line is omitted entirely when absent — same convention the
# drawing pipeline already uses for Annual Quantity.
_OMIT_IF_ABSENT_FIELDS = [
    ("surfaceArea", "Surface Area"),
    ("annualQuantity", "Annual Quantity"),
    ("contractDuration", "Contract Duration"),
    ("sop", "SOP"),
    ("specialNote", "Notes"),
]


def _normalize_image_attachments(attachments: list[dict]) -> list[dict]:
    candidates = [
        attachment
        for attachment in attachments
        if (attachment.get("content_type") or "").lower().startswith("image/") and attachment.get("size", 0) >= _MIN_ATTACHMENT_BYTES
    ]

    kept_attachments = candidates[:_MAX_EMAIL_IMAGES]
    total = len(kept_attachments)

    images: list[dict] = []
    for index, attachment in enumerate(kept_attachments):
        try:
            with Image.open(io.BytesIO(attachment["buffer"])) as raw:
                normalized = ImageOps.exif_transpose(raw.convert("RGB"))
        except Exception:  # noqa: BLE001 - not a decodable image, skip it rather than fail the whole email
            continue

        longest = max(normalized.width, normalized.height)
        if longest > _MAX_EMAIL_IMAGE_EDGE_PX:
            scale = _MAX_EMAIL_IMAGE_EDGE_PX / longest
            new_size = (max(1, round(normalized.width * scale)), max(1, round(normalized.height * scale)))
            normalized = normalized.resize(new_size, Image.LANCZOS)

        buffer = io.BytesIO()
        normalized.save(buffer, format="PNG")
        # A filename alone (Outlook's auto-generated "image006.png" etc.)
        # carries no positional meaning and doesn't tell the model which
        # named section of the body text an image belongs to — confirmed
        # against a real 4-part customer email where the model correctly
        # received all 4 embedded images (verified independently) but
        # still only differentiated 3 parts, having no way to line up
        # "the 4th image" with "the 4th named component" other than
        # implicit list order. An explicit "Embedded image N of TOTAL"
        # label — cross-referenced against an explicit prompt instruction
        # to use exactly this position — gives it that correspondence.
        images.append(
            {
                "label": f"Embedded image {index + 1} of {total} (in the order they appear in the email)",
                "data": buffer.getvalue(),
            }
        )

    return images


def _build_email_text(parsed_email: dict) -> str:
    date = parsed_email.get("date")
    lines = [
        f"Subject: {parsed_email.get('subject') or '(no subject)'}",
        f"From: {parsed_email.get('from') or '(unknown sender)'}",
        f"Date: {date.isoformat() if date else '(unknown date)'}",
        "",
        parsed_email.get("body_text") or "(empty body)",
    ]
    return "\n".join(lines)


def _render_part_summary(part: dict) -> str:
    lines = []
    for key, label in _ALWAYS_PRESENT_FIELDS:
        value = (part.get(key) or "").strip()
        if key == "surfaceTreatment":
            value = normalize_ofl_designation(value)
        lines.append(f"{label}: {value or _NOT_SPECIFIED}")
    for key, label in _OMIT_IF_ABSENT_FIELDS:
        value = (part.get(key) or "").strip()
        if value:
            lines.append(f"{label}: {value}")
    return "\n".join(lines)


# A bare partNumber/partName/material label alone (e.g. a fastener/
# sub-component the Steckbrief only names in passing, like "Attachment
# parts: Rivernut 6893772 BLIONDNIETMUTTER SKM8 ZNNIV SI") is not enough to
# justify its own Calculation slot — none of the app's pricing formula can
# run without at least one of these, so a part with only a name/material
# string produces a near-blank tab with nothing to actually calculate.
# Deliberately excludes "material"/"materialGrade" — a designation string
# alone (confirmed against a real customer Steckbrief that named a
# referenced rivet-nut this way) isn't itself calculation data, only a
# label; the density it can be matched to is only useful paired with a
# weight/thickness this list already requires.
_CALCULATION_RELEVANT_FIELDS = [
    "sheetThickness",
    "weight",
    "surfaceArea",
    "coatingThickness",
    "specificWeight",
]


def _has_calculation_relevant_value(part: dict) -> bool:
    return any((part.get(key) or "").strip() for key in _CALCULATION_RELEVANT_FIELDS)



# The quantity line as a plain number, so the page never reads "15k" as 15
# or "1,5 Mio." as 15; a quantity that is not sure (a range) is left out.
def _with_plain_quantity(part: dict) -> dict:
    quantity = quantity_number(part.get("annualQuantity"))
    return {**part, "annualQuantity": str(quantity) if quantity else ""}


# Top-level entry point used by main.py's /api/extract-email. Returns the
# same {"summary": str, "meta": dict} shape /api/extract already returns,
# one entry per genuinely distinct part/component found — capped at
# max_parts to match the frontend's fixed 8-slot workspace (main.py's
# MAX_IMAGE_SLOTS). Returns [] if nothing calculation-relevant was found;
# never fabricates a placeholder part.
#
# `on_event` (optional) forwards real progress events for the streaming
# endpoint (/api/extract-email-stream) — a "converted" event once the email's
# embedded images are normalized, then the AI stages' own start/done/token
# events; omitting it keeps the original behavior exactly.
async def extract_calculation_from_email(parsed_email: dict, max_parts: int = 8, on_event=None) -> list[dict]:
    email_text = _build_email_text(parsed_email)
    images = _normalize_image_attachments(parsed_email.get("attachments") or [])
    if on_event is not None:
        on_event({"type": "converted", "images": len(images)})

    parts = await openai_client.extract_calculation_from_email(email_text, images, on_event=on_event)

    results = []
    for part in parts:
        if not _has_calculation_relevant_value(part):
            continue
        results.append(_with_plain_quantity(part))
        if len(results) >= max(1, max_parts):
            break

    return [
        {
            "summary": _render_part_summary(part),
            "meta": {
                "fileName": f"Email — {(part.get('partName') or '').strip() or f'Part {index + 1}'}",
                "fileKind": "email",
                "partsFound": len(results),
            },
        }
        for index, part in enumerate(results)
    ]


# Every picture in an email, also the ones placed inside the text: Outlook
# sends those as multipart/related parts that the stored attachment list
# (email_processing.py, one level deep on purpose - it is what the Email
# Details window lists) does not reach. Only for reading; nothing stored.
def email_images(raw: bytes, is_msg: bool, parsed_email: dict) -> list[dict]:
    if is_msg:
        return _normalize_image_attachments(parsed_email.get("attachments") or [])
    message = BytesParser(policy=policy.default).parsebytes(raw)
    found = []
    for part in message.walk():
        if part.get_content_maintype() != "image":
            continue
        try:
            data = part.get_content()
        except Exception:  # noqa: BLE001 - a broken image part is skipped
            continue
        if isinstance(data, bytes):
            found.append({"filename": part.get_filename() or "inline", "content_type": part.get_content_type(), "buffer": data, "size": len(data)})
    return _normalize_image_attachments(found)


# The enquiry email next to drawings / STEP files (main.py's
# /api/emails/{id}/enquiry): every part it describes, with everything it
# says about it - also a part that only has a quantity, which the
# email-only source above leaves out because nothing can be calculated
# from it alone. Same two-stage reading (candidates, then validation) and
# the same summary lines the drawing reader writes, so the page fills its
# fields with the parser it already has.
async def read_email_parts(parsed_email: dict, images: list[dict]) -> list[dict]:
    parts = await openai_client.extract_calculation_from_email(_build_email_text(parsed_email), images)
    keys = [key for key, _ in _ALWAYS_PRESENT_FIELDS + _OMIT_IF_ABSENT_FIELDS]
    out = []
    for part in parts:
        if not any((part.get(key) or "").strip() for key in keys):
            continue
        quantity = quantity_number(part.get("annualQuantity"))
        part = _with_plain_quantity(part)
        out.append(
            {
                "summary": _render_part_summary(part),
                "partNumber": (part.get("partNumber") or "").strip(),
                "partName": (part.get("partName") or "").strip(),
                "annualQuantity": quantity,
            }
        )
    return out


# "25,000 pcs" / "18.000 Stk" / "ca. 4.000 Stück" / "15k" / "1,5 Mio." ->
# whole pieces; a range or anything unclear -> None (left for the user).
def quantity_number(text) -> int | None:
    raw = str(text or "").strip().lower()
    if not raw or re.search(r"\d\s*[-–]\s*\d", raw):
        return None
    match = re.search(r"(\d[\d.,' ]*)\s*(k|tsd\.?|tausend|mio\.?|million(?:en)?)?\b", raw)
    if not match:
        return None
    number, unit = match.group(1).strip().replace(" ", "").replace("'", ""), (match.group(2) or "")
    if re.fullmatch(r"\d{1,3}([.,]\d{3})+", number):
        value = float(re.sub(r"[.,]", "", number))
    elif re.fullmatch(r"\d+([.,]\d+)?", number):
        value = float(number.replace(",", "."))
    else:
        return None
    if unit.startswith(("k", "tsd", "tausend")):
        value *= 1000
    elif unit.startswith(("mio", "million")):
        value *= 1_000_000
    value = round(value)
    return value if value > 0 else None
