import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/" }));
import { ContractTerms } from "@/components/contracts/contract-terms";
import { paymentDue } from "@/lib/contracts";
import { render } from "./helpers/render";

/**
 * Owner, Nov 2026: «الدفعات مو واضحه للعميل مرتبطه في اي مرحله او متى تكون مستحقه». The contract
 * listed «1. الأولى 40%» with no stage — each payment must say when it falls due (its due_event),
 * in the contract (app, client page, PDF all render ContractTerms).
 */
const base = {
  number: "C-2026-001", date: "2026-11-20", service: "gypsum" as const, project_type: "full" as const, start_date: "2026-12-01",
  duration_days: 10, warranty_months: 6, total: 10000, notes: null, method: "unit" as const, quoteNumber: "Q-2026-001", view: null,
};
const org = { name: "لاست كوت", legal_name: null, cr_number: null, vat_number: null, phone: null, city: "الرياض" };
const client = { name: "عبدالله", phone: null, city: "الرياض" };
const strip = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("contract payments say when each is due", () => {
  it("shows a «تستحق عند» column with each payment's stage", () => {
    const payments = [
      { seq: 1, label: "الأولى", percent: 40, amount: 4000, due_event: "signing" },
      { seq: 2, label: "الثانية", percent: 40, amount: 4000, due_event: "board_closing" },
      { seq: 3, label: "الثالثة", percent: 20, amount: 2000, due_event: "handover" },
    ];
    const text = strip(render(<ContractTerms data={{ ...base, payments }} org={org} client={client} />));
    expect(text).toContain("تستحق عند");
    expect(text).toContain("الأولى عند توقيع العقد");
    expect(text).toContain("الثانية عند استلام مرحلة تقفيل ألواح الجبس");
    expect(text).toContain("الثالثة عند التسليم النهائي وتوقيع محضر الاستلام");
  });

  it("doesn't repeat a name that is only the stage", () => {
    const payments = [{ seq: 1, label: "عند توقيع العقد", percent: 100, amount: 10000, due_event: "signing" }];
    const text = strip(render(<ContractTerms data={{ ...base, payments }} org={org} client={client} />));
    expect(text).toContain("الدفعة 1 عند توقيع العقد");
    expect(text.match(/عند توقيع العقد/g)).toHaveLength(1);
  });

  it("an «other» payment is due as its own wording says", () => {
    const payments = [{ seq: 1, label: "بعد تركيب الأبواب", percent: 100, amount: 10000, due_event: "custom" }];
    const text = strip(render(<ContractTerms data={{ ...base, payments }} org={org} client={client} />));
    expect(text).toContain("الدفعة 1 بعد تركيب الأبواب");
    expect(text).not.toContain("أخرى");
  });
});

describe("paymentDue", () => {
  it("names the event, hides a name that repeats it, keeps custom wording as the due text", () => {
    const ev = (e: string) => ({ signing: "عند توقيع العقد", custom: "أخرى" })[e] ?? e;
    expect(paymentDue({ label: "الأولى", due_event: "signing" }, ev)).toEqual({ name: "الأولى", event: "signing", text: null });
    expect(paymentDue({ label: " عند توقيع العقد ", due_event: "signing" }, ev)).toEqual({ name: null, event: "signing", text: null });
    expect(paymentDue({ label: "بعد الأبواب", due_event: "custom" }, ev)).toEqual({ name: null, event: null, text: "بعد الأبواب" });
    // older rows without an event: the name is all there is
    expect(paymentDue({ label: "الأولى" }, ev)).toEqual({ name: null, event: null, text: "الأولى" });
  });
});
