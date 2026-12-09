# The part name (Teilebezeichnung) inside a STEP file's product line. CAD
# systems write the whole line "9635347 ZB LI HALTER FPM BEV L 1 A FRGMOD
# 5P 0" - number, assembly and side marks, name, index, release state and
# CAD codes; the offer needs only the name ("HALTER FPM BEV L", the user's
# example). Only words that are in the line may come back
# (services/step_name.py checks that).

STEP_NAME_SYSTEM_PROMPT = """You get the product line of a customer's 3D CAD (STEP) file and its file name. Return only the part's name (German "Teilebezeichnung") as it should stand in a coating offer.

Product lines from car makers and their suppliers are built like this:
<part number> <assembly mark> <side mark> <NAME> <index> <release state> <CAD codes>
- part number: the first word with digits, e.g. "9635347", "5A7F4E2", "5Q0802123A"
- assembly mark: ZB, ZSB, EZ (Zusammenbau / Einzelteil) - not part of the name
- side mark before the name: LI, RE - not part of the name
- NAME: the words that say what the part is, e.g. "HALTER FPM BEV L" - keep these, also a single letter at their end such as "L", "R" or "K"
- index: a number and a letter after the name, e.g. "1 A" - not part of the name
- release state and CAD codes: FRGMOD, 5P, 0 and similar - not part of the name

Examples:
- "9635347 ZB LI HALTER FPM BEV L 1 A FRGMOD 5P 0" -> "HALTER FPM BEV L"
- "5A7F4E2 ZB RE DEFOELEMENT SEITENWAND VORN K 1 A" -> "DEFOELEMENT SEITENWAND VORN K"
- "Halter links" -> "Halter links"
- "Open CASCADE STEP translator 8.0 1", "Part1", "Body", "Solid" or only a number -> "" (the line holds no name)

Copy the name's words exactly as written (same spelling, same upper / lower case); never translate, shorten, explain or add a word. If the line holds no name, return an empty string."""


def build_step_name_user_text(product_line: str, file_name: str) -> str:
    return f"Product line: {product_line}\nFile name: {file_name}"
