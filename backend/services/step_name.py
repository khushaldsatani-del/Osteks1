import re

from services import openai_client

# The part name (Teilebezeichnung) for a STEP file: the AI picks it out of
# the CAD product line ("9635347 ZB LI HALTER FPM BEV L 1 A FRGMOD 5P 0" ->
# "HALTER FPM BEV L"), one file at a time. Only words that stand in the
# line are accepted; when the AI is not reachable or answers anything
# else, the same cut is made by rule, so the long line never becomes the
# name.

_MARKS = {"ZB", "ZSB", "EZ", "LI", "RE"}
_STOP_WORDS = {"FRGMOD", "FRG"}
_NO_NAME = re.compile(r"open\s*cascade|^(part|body|solid|shape|component|bauteil)\s*\d*$", re.IGNORECASE)


def _words(text: str) -> list[str]:
    return [w for w in re.split(r"[\s_]+", text or "") if w]


def plain_step_name(product_line: str) -> str:
    words = _words(product_line)
    if words and len(words[0]) >= 5 and re.search(r"\d", words[0]):
        words = words[1:]  # the part number
    while words and words[0].upper() in _MARKS:
        words = words[1:]
    name = []
    for word in words:
        # the index ("1 A") and what follows it are not the name any more
        if re.fullmatch(r"\d+", word) or word.upper() in _STOP_WORDS:
            break
        name.append(word)
    text = " ".join(name)
    if _NO_NAME.search(text) or not re.search(r"[A-Za-zÄÖÜäöüß]{2,}", text):
        return ""
    return text


def _only_words_from(name: str, *sources: str) -> bool:
    known = {w.upper() for source in sources for w in _words(source)}
    return all(w.upper() in known for w in _words(name))


async def step_part_name(product_line: str, file_name: str) -> dict:
    product_line = (product_line or "").strip()[:300]
    rule = plain_step_name(product_line)
    if not product_line:
        return {"name": "", "source": "rule"}
    try:
        name = await openai_client.name_step_part(product_line, file_name or "")
    except Exception as error:  # noqa: BLE001 - the rule still gives a name
        print("Naming the STEP part failed:", repr(error))
        return {"name": rule, "source": "rule"}
    if name and _only_words_from(name, product_line) and not _NO_NAME.search(name):
        return {"name": name, "source": "ai"}
    return {"name": rule, "source": "rule"}
