import { describe, expect, it } from "vitest";
import { cleanTransferRead, ibanMatches, prefillFromRead, transferFlags, transferSendSchema } from "@/lib/transfers";

/**
 * Transfer receipts (owner, Nov 2026): the AI reads the bank's receipt; the app — never the AI —
 * decides what differs from what the client typed and from the company's account. Flags only warn
 * finance; nothing is recorded until finance confirms.
 */
const IBAN = "SA9210000001400039096906";

describe("reading the receipt", () => {
  it("keeps plausible values only", () => {
    expect(cleanTransferRead({ is_receipt: true, status: "success", amount: 4000.5, currency: "SAR", date: "2026-11-29", reference: " FT26333 ", beneficiary_iban: "SA92 1000 0001 4000 3909 6906", beneficiary_name: "مؤسسة لاست كوت" })).toEqual({
      is_receipt: true, status: "success", amount: 4000.5, currency: "SAR", date: "2026-11-29", reference: "FT26333", beneficiary_iban: "SA92 1000 0001 4000 3909 6906", beneficiary_name: "مؤسسة لاست كوت",
    });
    const bad = cleanTransferRead({ is_receipt: true, status: "success", amount: -5, currency: "SAR", date: "2026-13-40", reference: "x".repeat(200), beneficiary_iban: null, beneficiary_name: null });
    expect(bad.amount).toBeNull();
    expect(bad.date).toBeNull();
    expect(bad.reference).toBeNull();
  });

  it("fills the client's form only with what was read", () => {
    const r = cleanTransferRead({ is_receipt: true, status: "success", amount: 4000, currency: "SAR", date: "2026-11-29", reference: "FT1", beneficiary_iban: null, beneficiary_name: null });
    expect(prefillFromRead(r)).toEqual({ amount: 4000, date: "2026-11-29", reference: "FT1" });
    // another currency: no amount offered
    expect(prefillFromRead({ ...r, currency: "USD" }).amount).toBeNull();
    expect(prefillFromRead(null)).toEqual({ amount: null, date: null, reference: null });
  });
});

describe("the company's account on the receipt", () => {
  it("matches the full IBAN, or its visible end when the bank masks it", () => {
    expect(ibanMatches("SA92 1000 0001 4000 3909 6906", IBAN)).toBe(true);
    expect(ibanMatches("SA92**********39096906", IBAN)).toBe(true);
    expect(ibanMatches("****6906", IBAN)).toBe(true);
    expect(ibanMatches("SA0380000000608010167519", IBAN)).toBe(false);
    expect(ibanMatches("****1234", IBAN)).toBe(false);
    // banks mask with X / • too: the visible end is what counts
    expect(ibanMatches("SA44XXXXXXXXXXXX99991234", IBAN)).toBe(false);
    expect(ibanMatches("SA92xxxxxxxxxxxx39096906", IBAN)).toBe(true);
    expect(ibanMatches("SA92 •••• •••• 9096906", IBAN)).toBe(true);
    // nothing readable: unknown, not a mismatch
    expect(ibanMatches("****", IBAN)).toBeNull();
    expect(ibanMatches(null, IBAN)).toBeNull();
  });
});

describe("what finance is warned about", () => {
  const read = cleanTransferRead({ is_receipt: true, status: "success", amount: 4000, currency: "SAR", date: "2026-11-29", reference: "FT1", beneficiary_iban: "****6906", beneficiary_name: null });
  const typed = { amount: 4000, date: "2026-11-29", reference: "FT1" };

  it("nothing when it all agrees", () => {
    expect(transferFlags(read, typed, IBAN)).toEqual([]);
  });

  it("each difference", () => {
    expect(transferFlags(read, { ...typed, amount: 4500 }, IBAN)).toEqual(["amount_differs"]);
    expect(transferFlags(read, { ...typed, date: "2026-11-20" }, IBAN)).toEqual(["date_differs"]);
    expect(transferFlags(read, { ...typed, reference: "OTHER" }, IBAN)).toEqual(["reference_differs"]);
    expect(transferFlags({ ...read, beneficiary_iban: "****1111" }, typed, IBAN)).toEqual(["iban_differs"]);
    expect(transferFlags({ ...read, status: "pending" }, typed, IBAN)).toEqual(["not_successful"]);
    expect(transferFlags({ ...read, is_receipt: false }, typed, IBAN)).toEqual(["not_receipt"]);
  });

  it("a reference written with spaces / dashes / another case is the same", () => {
    expect(transferFlags(read, { ...typed, reference: "ft-1 " }, IBAN)).toEqual([]);
  });

  it("a failed transfer to another account says both, even with no amount or date read", () => {
    expect(transferFlags({ ...read, status: "failed", amount: null, date: null, beneficiary_iban: "****1111" }, typed, IBAN)).toEqual(["not_successful", "iban_differs", "unreadable"]);
  });

  it("another currency is flagged (the same number in dollars isn't the same money)", () => {
    expect(transferFlags({ ...read, currency: "USD" }, typed, IBAN)).toEqual(["other_currency"]);
  });

  it("an unreadable receipt (or no reading at all) says so instead of guessing", () => {
    expect(transferFlags(null, typed, IBAN)).toEqual(["unreadable"]);
    expect(transferFlags({ ...read, amount: null, date: null }, typed, IBAN)).toEqual(["unreadable"]);
  });
});

describe("what the client sends", () => {
  const ok = { number: "C-2026-004", token: "abcdefghijklmnop", target: "3f6b1c2e-1111-4222-8333-944455556666", amount: "4000", date: "2026-11-29", reference: "FT1" };
  it("a payment or an additional work, an amount, a day", () => {
    expect(transferSendSchema.safeParse(ok).success).toBe(true);
    expect(transferSendSchema.safeParse({ ...ok, target: "ad:3f6b1c2e-1111-4222-8333-944455556666" }).success).toBe(true);
    expect(transferSendSchema.parse({ ...ok, amount: "٤٬٠٠٠" }).amount).toBe(4000);
    expect(transferSendSchema.parse({ ...ok, reference: "" }).reference).toBeNull();
  });
  it("refuses anything else", () => {
    expect(transferSendSchema.safeParse({ ...ok, target: "x" }).success).toBe(false);
    expect(transferSendSchema.safeParse({ ...ok, amount: "0" }).success).toBe(false);
    expect(transferSendSchema.safeParse({ ...ok, date: "29/11/2026" }).success).toBe(false);
    expect(transferSendSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe("what is sent to the AI", () => {
  it("a failed reading is no reading", async () => {
    const { asRead } = await import("@/lib/transfers");
    expect(asRead({ failed: true })).toBeNull();
    expect(asRead(null)).toBeNull();
  });
  it("counts the pages of a PDF (a long PDF is never read)", async () => {
    const { pdfPages } = await import("@/lib/transfers");
    const pdf = (n: number) => new TextEncoder().encode(`%PDF-1.4\n<< /Type /Pages /Count ${n} >>\n` + Array.from({ length: n }, () => "<< /Type /Page /Parent 1 0 R >>").join("\n"));
    expect(pdfPages(pdf(1))).toBe(1);
    expect(pdfPages(pdf(12))).toBe(12);
  });
});
