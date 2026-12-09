// Which part gets which quantity from the enquiry email. An email often
// names 2-3 parts with their own quantities, so a quantity only goes to the
// part it clearly belongs to - by drawing / article number, else by name.
// Anything unclear (no match, two possible parts, two different quantities
// for one part) is left empty for the user rather than guessed.

const normId = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const normName = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9äöüß]/g, "");

// "5Q0 802 123 A" = "5Q0-802-123-A"; a short revision letter on one side
// still matches ("5Q0802123" = "5Q0802123A"), a shorter number does not
// ("123" is not "5Q0802123").
export const sameNumber = (a, b) => {
  const x = normId(a);
  const y = normId(b);
  if (x.length < 4 || y.length < 4) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 6 && long.startsWith(short) && long.length - short.length <= 3;
};

const sameName = (a, b) => {
  const x = normName(a);
  const y = normName(b);
  return x.length >= 3 && x === y;
};

// The part numbers a STEP file carries besides the one it filled in: its
// product id and the number-like words of its file name ("5Q0802123 A.stp")
// - a STEP-only part often has no number field of its own, and the email
// must still find it.
const stepNumbers = (step) => {
  if (!step) return [];
  const stem = String(step.fileName ?? "").replace(/\.[^.]+$/, "");
  const words = stem.split(/[\s_]+/).filter((w) => normId(w).length >= 5 && /\d/.test(w));
  return [step.productId, stem, ...words];
};

// KTL parts carry a drawing number, Powder parts an article number. The
// STEP's numbers only help find a part, never rule one out: a file name
// like "Halter_v3.stp" is no part number to contradict the email's.
const numbersOf = (part) => [part.drawingNo, part.customerArticleNo, part.osteksArticleNo].filter((v) => normId(v));
const findNumbersOf = (part) => [...numbersOf(part), ...stepNumbers(part.step)].filter((v) => normId(v));
const namesOf = (part) => [part.name, part.description].filter((v) => normName(v));

// part id -> index into `items` ({ name, drawingNo }): each item goes to
// the one part with its number, else its name. `single`: the upload had
// one drawing and the email names one part - then that part is meant,
// unless both carry a number and the numbers differ. Two items claiming
// the same part leave it out - unless `same(i, j)` says they agree.
export function matchEmailItems(parts, items, { single = false, same = () => false } = {}) {
  const found = new Map();
  const conflicts = new Set();
  const give = (part, index) => {
    if (found.has(part.id) && found.get(part.id) !== index && !same(found.get(part.id), index)) conflicts.add(part.id);
    found.set(part.id, index);
  };

  items.forEach((e, index) => {
    let hits = normId(e.drawingNo) ? parts.filter((p) => findNumbersOf(p).some((n) => sameNumber(n, e.drawingNo))) : [];
    if (!hits.length && normName(e.name)) hits = parts.filter((p) => namesOf(p).some((n) => sameName(n, e.name)));
    if (hits.length === 1) give(hits[0], index);
  });

  if (!found.size && single && items.length === 1 && parts.length === 1) {
    const [part] = parts;
    // a number the STEP file itself put there is no proof against the email
    const fromStep = stepNumbers(part.step).map(normId);
    const numbers = numbersOf(part).filter((n) => !fromStep.some((s) => s.includes(normId(n))));
    const contradicts = normId(items[0].drawingNo) && numbers.length && !numbers.some((n) => sameNumber(n, items[0].drawingNo));
    if (!contradicts) give(part, 0);
  }

  conflicts.forEach((id) => found.delete(id));
  return found;
}

// part id -> quantity (the enquiry's own list of quantities per part)
export function matchEmailQuantities(parts, emailParts, { single = false } = {}) {
  const wanted = (Array.isArray(emailParts) ? emailParts : [])
    .map((e) => ({ ...e, quantity: Math.round(Number(e?.quantity)) }))
    .filter((e) => e.quantity > 0);
  // the same part twice with the same quantity is fine; with two
  // different quantities it is unclear and left out
  const byIndex = matchEmailItems(parts, wanted, { single, same: (i, j) => wanted[i].quantity === wanted[j].quantity });
  return new Map([...byIndex].map(([id, index]) => [id, wanted[index].quantity]));
}
