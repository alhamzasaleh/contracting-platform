/**
 * A supplier's unified (CR) number and address, read from his own documents (quote, invoice) — owner,
 * Dec 2026. Pure helpers shared by the browser review and the server.
 */

import { nameKey } from "@/lib/purchases";

export type SupplierDetails = { cr_number: string | null; address: string | null; city: string | null };

const ASCII = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

/** The unified number / commercial registration: exactly 10 digits (any separators dropped), else null. */
export function crDigits(s: string | null | undefined): string | null {
  if (!s) return null;
  const d = ASCII(s).replace(/\D/g, "");
  return /^\d{10}$/.test(d) ? d : null;
}

const text = (s: string | null | undefined, min: number, max: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length >= min ? t.slice(0, max) : null;
};

/** What the AI read, kept only when plausible. */
export function cleanSupplierDetails(d: { supplier_cr?: string | null; supplier_address?: string | null; supplier_city?: string | null }): SupplierDetails {
  return { cr_number: crDigits(d.supplier_cr), address: text(d.supplier_address, 4, 300), city: text(d.supplier_city, 2, 80) };
}

/** Only the fields his record lacks and the document gives — never overwrites the owner's entries. */
export function detailsToFill(record: SupplierDetails, read: SupplierDetails): Partial<SupplierDetails> {
  const out: Partial<SupplierDetails> = {};
  for (const k of ["cr_number", "address", "city"] as const) if (!record[k] && read[k]) out[k] = read[k];
  return out;
}

const sameText = (a: string | null, b: string | null) => {
  if (!a || !b) return false;
  const x = nameKey(a), y = nameKey(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
};

/**
 * Drops what is our own company's (review, Dec 2026): an invoice prints the buyer's block too, and a
 * misread must never put our unified number / address on a supplier. A city alone is kept (a supplier
 * in the same city), unless it came with our address.
 */
export function withoutBuyer(read: SupplierDetails, org: SupplierDetails): SupplierDetails {
  const ourAddress = sameText(read.address, org.address);
  return {
    cr_number: read.cr_number && read.cr_number === org.cr_number ? null : read.cr_number,
    address: ourAddress ? null : read.address,
    city: ourAddress ? null : read.city,
  };
}

/** Whether a document is this supplier's: the VAT numbers agree when both are known, else the names do. */
export function documentIsSupplier(doc: { name: string | null; vat: string | null }, rec: { name: string; vat_number: string | null }): boolean {
  const vat = doc.vat?.replace(/\D/g, "") || null;
  if (vat && rec.vat_number) return vat === rec.vat_number;
  return sameText(doc.name, rec.name);
}
