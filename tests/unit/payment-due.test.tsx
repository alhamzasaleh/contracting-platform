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

describe("review fixes", () => {
  it("a name saved in the other language that only repeats its stage isn't shown twice", () => {
    const payments = [{ seq: 1, label: "On signing", percent: 100, amount: 10000, due_event: "signing" }];
    const text = strip(render(<ContractTerms data={{ ...base, payments }} org={org} client={client} />));
    expect(text).toContain("الدفعة 1 عند توقيع العقد");
    expect(text).not.toContain("On signing");
  });

  it("EVENT_NAMES are the editor's default names in both languages", async () => {
    const { EVENT_NAMES } = await import("@/lib/contracts");
    const ar = (await import("../../messages/ar.json")).default.contract as Record<string, string>;
    const en = (await import("../../messages/en.json")).default.contract as Record<string, string>;
    for (const [e, names] of Object.entries(EVENT_NAMES)) expect(names).toEqual([ar[`event_${e}`], en[`event_${e}`]]);
  });

  it("changing «when» in the editor renames a default name, keeps the owner's own, empties for «other»", async () => {
    const { labelForEvent } = await import("@/lib/contracts");
    const ev = (e: string) => ({ board_closing: "بعد تقفيل الألواح", handover: "عند التسليم النهائي", custom: "أخرى" })[e] ?? e;
    expect(labelForEvent("بعد تقفيل الألواح", "board_closing", "handover", ev)).toBe("عند التسليم النهائي");
    expect(labelForEvent("After board closing", "board_closing", "handover", ev)).toBe("عند التسليم النهائي");
    expect(labelForEvent("", "board_closing", "handover", ev)).toBe("عند التسليم النهائي");
    expect(labelForEvent("الثانية", "board_closing", "handover", ev)).toBe("الثانية");
    expect(labelForEvent("بعد تقفيل الألواح", "board_closing", "custom", ev)).toBe("");
  });

  it("the client page's «payments now» list says when each is due", async () => {
    const { PortalMeasurements } = await import("@/components/portal/measurements");
    const { SAMPLE_PORTAL_WORK } = await import("@/app/dev/preview/sample-projects");
    const payments = [
      { seq: 1, label: "الأولى", percent: 50, amount: 4800, due_event: "board_closing", status: "pending", adjust: -200 },
      { seq: 2, label: "تسوية", percent: 0, amount: 300, due_event: "handover", status: "pending", kind: "measurement" as const },
    ];
    const text = strip(render(<PortalMeasurements list={SAMPLE_PORTAL_WORK.measurements!} payments={payments} clientName="ع" number="C-2026-001" token="x" />));
    expect(text).toContain("الأولى — عند استلام مرحلة تقفيل ألواح الجبس");
    expect(text).not.toContain("تسوية — ");
  });
});
