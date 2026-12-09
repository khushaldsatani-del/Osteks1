// Which way one drop goes, from what is in it and what the offer already
// has (`hasPartSource`: a part filled from a drawing, an email or a STEP
// file). The email is the offer's only source ("emailOnly") just when the
// drop has nothing else and the offer has nothing yet - with STEP files in
// the drop or the offer, the geometry comes from them and the email is
// stored and read after them for the customer and every part it names
// (quantity-only parts too), each into the part it clearly belongs to.
// Before, a STEP + email drop took the email-only way, whose reader keeps
// only parts with weight / thickness / surface - an enquiry next to STEP
// files rarely has those, so the email was dropped with all its details.
export function uploadMode({ drawings = [], email = null, steps = [], hasPartSource = false }) {
  if (drawings.length > 0) return "drawings";
  if (email && steps.length === 0 && !hasPartSource) return "emailOnly";
  if (steps.length > 0) return "steps";
  if (email) return "emailAttach";
  return null;
}
