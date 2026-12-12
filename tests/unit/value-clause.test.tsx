import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
import { ContractTerms } from "@/components/contracts/contract-terms";
import { valueUnitKey, VALUE_CLAUSE_CUTOFF } from "@/lib/contracts";
import ar from "../../messages/ar.json";
import { render } from "./helpers/render";

/**
 * Measured m² below the contract are never refunded (owner, Dec 2026): contracts dated from the
 * change say the agreed quantities are billed and only what is above them is added to the final
 * payment; contracts dated before keep the clause they were made with.
 */
const base = {
  number: "C-2026-001", date: "2026-12-20", service: "gypsum" as const, project_type: "full" as const, start_date: "2026-12-21",
  duration_days: 10, warranty_months: 6, total: 1000, notes: null, method: "unit" as const, quoteNumber: "Q-2026-001", view: null, payments: [],
};
const org = { name: "ملمس", legal_name: null, cr_number: null, vat_number: null, phone: null, city: "الرياض" };
const client = { name: "عبدالله", phone: null, city: "الرياض" };

describe("the unit-price billing clause", () => {
  it("a new contract bills the agreed quantities and adds only the increase to the final payment", () => {
    const html = render(<ContractTerms data={base} org={org} client={client} />);
    expect(html).toContain("الكميات المتفق عليها");
    expect(html).toContain("الدفعة الأخيرة");
    expect(html).not.toContain("الكميات الفعلية المنفذة");
  });
  it("a contract the client accepted before the change keeps the clause he signed", () => {
    const html = render(<ContractTerms data={{ ...base, date: "2026-11-01", accepted: { at: "2026-12-01T10:00:00Z", name: "عبدالله" } }} org={org} client={client} />);
    expect(html).toContain("الكميات الفعلية المنفذة");
    expect(valueUnitKey("2026-12-01T10:00:00Z")).toBe("s_valueUnitActual");
    expect(valueUnitKey("2026-12-11T21:30:00Z")).toBe("s_valueUnit"); // 00:30 on 12 Dec in Riyadh
    expect(valueUnitKey(null)).toBe("s_valueUnit");
  });
  it("a contract made before the change but not accepted yet takes the new clause", () => {
    const html = render(<ContractTerms data={{ ...base, date: "2026-11-01" }} org={org} client={client} />);
    expect(html).toContain("الكميات المتفق عليها");
    expect(VALUE_CLAUSE_CUTOFF).toContain("2026-12-12");
  });
  it("the quote annex of an older signed contract keeps its terms", () => {
    expect(ar.doc.termUnitActual).toContain("الفعلية");
    expect(ar.doc.termEstimatedActual).toContain("القياس الفعلي");
  });
  it("the quote's terms no longer promise settling both ways", () => {
    expect(ar.doc.termUnit).not.toContain("الفعلية");
    expect(ar.doc.termEstimated).not.toContain("تُسوّى على القياس الفعلي");
  });
});

describe("the subcontractor paid ahead after a measurement sheet", () => {
  it("names the subcontractor and the amount paid above what he earned", async () => {
    const { whatsappText } = await import("@/lib/notifications");
    const text = whatsappText("agreement_review", { number: "C-2026-001", addendum: "MS-2026-002", name: "مؤسسة البناء", overpaid: 200 });
    expect(text).toContain("مؤسسة البناء");
    expect(text).toContain("200");
    expect(ar.notify.agreement_overpaid).toContain("{name}");
  });
});
