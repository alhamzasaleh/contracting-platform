import { describe, expect, it } from "vitest";
import { render } from "./helpers/render";

/**
 * The invoice's line names the payment it bills as the contract's schedule does (owner, Dec 2026):
 * «الدفعة 1 من 4» + its name + when it is due — not just the name typed for it («الأولى»).
 */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the invoice's line", () => {
  it("a schedule payment: its number of the schedule, its name and when it is due", async () => {
    const { InvoiceDocument } = await import("@/components/finance/invoice-document");
    const { SAMPLE_INVOICES } = await import("@/app/dev/preview/sample-invoices");
    const inv = { ...SAMPLE_INVOICES.invoices[1], description: "الأولى", payment: { seq: 1, count: 4, label: "الأولى", due_event: "signing", kind: "schedule" } };
    const html = text(render(<InvoiceDocument data={inv} />));
    expect(html).toContain("الدفعة 1 من 4");
    expect(html).toContain("الأولى · تستحق عند توقيع العقد");
  });

  it("a name that only repeats its event isn't said twice; a payment due on other terms says them", async () => {
    const { InvoiceDocument } = await import("@/components/finance/invoice-document");
    const { SAMPLE_INVOICES } = await import("@/app/dev/preview/sample-invoices");
    const base = SAMPLE_INVOICES.invoices[1];
    const same = text(render(<InvoiceDocument data={{ ...base, payment: { seq: 4, count: 4, label: "عند التسليم النهائي", due_event: "handover", kind: "schedule" } }} />));
    expect(same).toContain("الدفعة 4 من 4");
    expect(same).toContain("تستحق عند التسليم النهائي وتوقيع محضر الاستلام");
    expect(same).not.toContain("عند التسليم النهائي —");
    const custom = text(render(<InvoiceDocument data={{ ...base, payment: { seq: 2, count: 3, label: "بعد 30 يوماً من التوقيع", due_event: "custom", kind: "schedule" } }} />));
    expect(custom).toContain("بعد 30 يوماً من التوقيع");
    expect(custom).not.toContain("تستحق بعد");
  });

  it("the measurement settlement and an addendum keep their own wording", async () => {
    const { InvoiceDocument } = await import("@/components/finance/invoice-document");
    const { SAMPLE_INVOICES } = await import("@/app/dev/preview/sample-invoices");
    const base = SAMPLE_INVOICES.invoices[1];
    const m = text(render(<InvoiceDocument data={{ ...base, payment: { seq: 5, count: 4, label: "تسوية الأمتار", due_event: "handover", kind: "measurement" } }} />));
    expect(m).toContain("تسوية الأمتار");
    expect(m).not.toContain("الدفعة 5 من 4");
    const ad = text(render(<InvoiceDocument data={{ ...base, description: "AD-2026-001 — غرفة إضافية", payment: null }} />));
    expect(ad).toContain("AD-2026-001 — غرفة إضافية");
  });
});

describe("the line in Arabic for the official invoice (Qoyod) and the lists", () => {
  it("the same words as the document, whatever the user's language", async () => {
    const { arabicInvoiceTexts, invoiceLine } = await import("@/lib/invoices");
    const ar = (await import("../../messages/ar.json")).default as unknown as { invoice: Record<string, string>; contract: Record<string, string>; items: Record<string, string> };
    const x = arabicInvoiceTexts(ar);
    expect(invoiceLine({ seq: 1, count: 4, label: "الأولى", due_event: "signing", kind: "schedule" }, x).line).toBe("الدفعة 1 من 4 · الأولى · تستحق عند توقيع العقد");
    // a list doesn't know the count: no «من …»
    expect(invoiceLine({ seq: 2, count: null, label: "الثانية", due_event: "material_supply", kind: "schedule" }, x).title).toBe("الدفعة 2");
    // «أخرى»: its own wording as typed, never «تستحق الدفعة الثانية»
    expect(invoiceLine({ seq: 2, count: 3, label: "بعد 30 يوماً من التوقيع", due_event: "custom", kind: "schedule" }, x).line).toBe("الدفعة 2 من 3 · بعد 30 يوماً من التوقيع");
    // a work order (service priced by items) has no contract: due on accepting the quote
    expect(invoiceLine({ seq: 1, count: 2, label: "مقدم", due_event: "signing", kind: "schedule", service: "items" }, x).line).toBe("الدفعة 1 من 2 · مقدم · تستحق عند الموافقة على العرض");
    expect(invoiceLine({ seq: 5, count: 4, label: "تسوية الأمتار", due_event: "handover", kind: "measurement" }, x).line).toBe("تسوية الأمتار حسب كشف القياس المعتمد");
  });
});
