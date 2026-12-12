import { describe, expect, it } from "vitest";
import { defaultStageSchedule, paymentDue } from "@/lib/contracts";
import { arabicInvoiceTexts, invoiceLine } from "@/lib/invoices";
import { waPaymentLine } from "@/lib/whatsapp/client-messages";
import ar from "../../messages/ar.json";

/** Owner, Dec 2026: «كل دفعه تربط بمرحله» — a payment falls due on signing or on one of the service's stages. */
describe("a payment linked to a stage", () => {
  it("is named by its stage everywhere", () => {
    const d = paymentDue({ label: "تركيب الألواح", due_event: "stage" }, (e) => e, (s) => `عند استلام مرحلة «${s}»`);
    expect(d).toMatchObject({ name: null, event: null, text: "عند استلام مرحلة «تركيب الألواح»" });
    const inv = invoiceLine({ seq: 2, count: 3, label: "تركيب الألواح", due_event: "stage", kind: "schedule" }, arabicInvoiceTexts(ar as never));
    expect(inv.line).toContain("عند استلام مرحلة «تركيب الألواح»");
    expect(waPaymentLine({ label: "تركيب الألواح", due_event: "stage" })).toBe("عند استلام مرحلة «تركيب الألواح»");
  });

  it("the default schedule: signing, the stages that carried a payment, and the last one", () => {
    const choices = [
      { name: "تجهيز الموقع", event: null },
      { name: "الهيكل", event: null },
      { name: "تركيب الألواح", event: "board_closing" },
      { name: "المعجون", event: null },
      { name: "التنظيف والتسليم", event: "handover" },
    ];
    expect(defaultStageSchedule(choices).map((r) => [r.due_event, r.label])).toEqual([
      ["signing", "signing"],
      ["stage", "تركيب الألواح"],
      ["stage", "التنظيف والتسليم"],
    ]);
    // no stages known: signing only
    expect(defaultStageSchedule([]).map((r) => r.due_event)).toEqual(["signing"]);
  });
});

import { orderStageRows } from "@/lib/contracts";
describe("the editor keeps stage payments in the stages' order", () => {
  it("the slots held by stage payments take them in the stages' order; others stay where they are", () => {
    const choices = ["أ", "ب", "ج"].map((name) => ({ name, event: null }));
    const rows = [
      { label: "الأولى", due_event: "signing" as const, percent: 10 },
      { label: "ج", due_event: "stage" as const, percent: 30 },
      { label: "مواد", due_event: "material_supply" as const, percent: 20 },
      { label: "أ", due_event: "stage" as const, percent: 40 },
    ];
    expect(orderStageRows(rows, choices).map((r) => r.label)).toEqual(["الأولى", "أ", "مواد", "ج"]);
  });
});
