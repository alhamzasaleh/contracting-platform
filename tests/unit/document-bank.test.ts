import { describe, expect, it } from "vitest";
import { contractIssued, documentBank, snapshotBank } from "@/lib/bank";

/** Each document keeps the account it was issued with (owner, Nov 2026); a draft follows the current one. */
const now = { bank_name: "البنك الأهلي السعودي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA9210000001400039096906" };
const kept = { bank_name: "مصرف الراجحي", account_name: "مؤسسة لاست كوت", iban: "SA0380000000608010167519" };

describe("the account a document shows", () => {
  it("an issued document: the one it kept, never today's", () => {
    expect(documentBank(true, kept, now)).toEqual({ bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519" });
  });
  it("issued without one: none (a later account isn't added)", () => {
    expect(documentBank(true, null, now)).toEqual({ bank_name: null, bank_account_name: null, bank_iban: null });
  });
  it("a draft: the company's account now", () => {
    expect(documentBank(false, null, now)).toEqual(now);
  });
  it("reads only a complete kept account", () => {
    expect(snapshotBank({ iban: "x" })).toEqual({ bank_name: null, bank_account_name: null, bank_iban: null });
    expect(snapshotBank("junk")).toEqual({ bank_name: null, bank_account_name: null, bank_iban: null });
  });
});

describe("when a contract counts as issued", () => {
  it("sent / accepted, and a cancelled one only if it had been sent", () => {
    expect(contractIssued("draft", null)).toBe(false);
    expect(contractIssued("sent", null)).toBe(true);
    expect(contractIssued("accepted", kept)).toBe(true);
    expect(contractIssued("cancelled", null)).toBe(false);
    expect(contractIssued("cancelled", kept)).toBe(true);
  });
});
