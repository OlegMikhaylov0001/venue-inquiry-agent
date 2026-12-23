// Removes contact details before anything is written to the audit log.
// Only emails and phone numbers: a person's name cannot be found by a pattern.

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
// A phone starts with "+", "0" or "(0". The lookbehind keeps it from starting
// inside a date ("2027-01-04"), a price or an id.
const PHONE = /(?<![\w-])(\+|\(?0)[\d\s().-]{6,}\d/g;
const MIN_PHONE_DIGITS = 9;

function maskText(text: string): string {
  return text
    .replace(EMAIL, "[email]")
    .replace(PHONE, (match) => (match.replace(/\D/g, "").length >= MIN_PHONE_DIGITS ? "[phone]" : match));
}

/** A masked copy of a JSON-like value; the original is not touched. */
export function maskPii(value: unknown): unknown {
  if (typeof value === "string") return maskText(value);
  if (Array.isArray(value)) return value.map(maskPii);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, maskPii(item)]));
}
