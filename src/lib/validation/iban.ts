/**
 * The company's Saudi IBAN (owner, Nov 2026) — the same rule as the database's private.iban_ok():
 * SA + 22 digits with valid check digits (ISO 13616, mod 97).
 */

/** Typed in any form (spaces, dashes, lower case, Arabic / Persian digits) → SA… */
export function normalizeIban(v: string): string {
  return v
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    // spaces, dashes and the hidden direction marks a bank app's copy carries (LRM / RLM / embeddings / isolates)
    .replace(/[\s\u200e\u200f\u202a-\u202e\u2066-\u2069-]+/g, "")
    .toUpperCase();
}

export function ibanValid(iban: string): boolean {
  if (!/^SA\d{22}$/.test(iban)) return false;
  const moved = `${iban.slice(4)}2810${iban.slice(2, 4)}`;
  let r = 0;
  for (const ch of moved) r = (r * 10 + Number(ch)) % 97;
  return r === 1;
}

/** As banks print it: SA03 8000 0000 6080 1016 7519 */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, "$1 ");
}
