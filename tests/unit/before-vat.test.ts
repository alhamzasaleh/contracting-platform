import { describe, expect, it } from "vitest";
import { pricedBeforeVat } from "@/lib/quotes/before-vat";

describe("pricedBeforeVat (owner, Dec 2026: the signing date decides)", () => {
  const since = "2026-12-13T09:00:00Z";
  it("a 0 % version priced before the registration", () => {
    expect(pricedBeforeVat(since, { created_at: "2026-12-12T10:00:00Z", vat_percent: 0 })).toBe(true);
    expect(pricedBeforeVat(since, { created_at: "2026-12-12T10:00:00Z", vat_percent: "0.00" })).toBe(true);
  });
  it("not before the registration, not with VAT, not priced after it", () => {
    expect(pricedBeforeVat(null, { created_at: "2026-12-12T10:00:00Z", vat_percent: 0 })).toBe(false);
    expect(pricedBeforeVat(since, { created_at: "2026-12-12T10:00:00Z", vat_percent: 15 })).toBe(false);
    expect(pricedBeforeVat(since, { created_at: "2026-12-13T09:30:00Z", vat_percent: 0 })).toBe(false);
    expect(pricedBeforeVat(since, null)).toBe(false);
  });
});

import { quotesWaiting } from "@/lib/portal-flow";
import { fileNeeds } from "@/lib/project-file";
import { quoteDecisionError } from "@/lib/portal-flow";
import { scheduleSaveError } from "@/lib/contracts";

describe("what the screens offer once registered (Dec 2026)", () => {
  it("an offer the client accepted before goes back to the quote, not to a new contract", () => {
    const w = quotesWaiting([{ number: "Q-2026-010", client: "أبو فهد", decision: "accepted", decided_at: "2026-12-12T10:00:00Z", status: "issued", hasContract: false, beforeVat: true }]);
    expect(w[0]).toMatchObject({ href: "/quotations/Q-2026-010" });
  });
  it("a contract priced before: no «send» nor «remind to sign» next step", () => {
    const can = { manageContract: true, contract: true } as never;
    expect(fileNeeds({ status: "draft", can } as never).map((i) => i.key)).toContain("sendContract");
    expect(fileNeeds({ status: "draft", can, beforeVat: true } as never).map((i) => i.key)).not.toContain("sendContract");
    expect(fileNeeds({ status: "sent", can, beforeVat: true } as never).map((i) => i.key)).not.toContain("awaitContract");
  });
  it("the database refusal reads as its own message", () => {
    expect(quoteDecisionError({ code: "22023", message: "quote priced before VAT" })).toBe("quoteBeforeVat");
    expect(scheduleSaveError({ code: "22023", message: "quote priced before VAT" })).toBe("quoteBeforeVat");
  });
});
