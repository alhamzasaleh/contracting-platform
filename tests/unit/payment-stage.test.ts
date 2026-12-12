import { paymentLate } from "@/lib/finance";
import { describe, expect, it } from "vitest";
import { defaultStageSchedule, orderStageRows, paymentDue, scheduleLabel } from "@/lib/contracts";
import { arabicInvoiceTexts, invoiceLine } from "@/lib/invoices";
import { waPaymentLine } from "@/lib/whatsapp/client-messages";
import ar from "../../messages/ar.json";

/** Owner, Dec 2026: «كل دفعه تربط بمرحله» — a payment falls due on signing or on one of the service's stages. */
describe("a payment linked to a stage", () => {
  it("is named by its stage everywhere", () => {
    const d = paymentDue({ label: "تركيب الألواح", due_event: "stage" }, (e) => e, (s) => `عند استلام مرحلة ${s}`);
    expect(d).toMatchObject({ name: null, event: null, text: "عند استلام مرحلة تركيب الألواح" });
    const inv = invoiceLine({ seq: 2, count: 3, label: "تركيب الألواح", due_event: "stage", kind: "schedule" }, arabicInvoiceTexts(ar as never));
    expect(inv.line).toContain("عند استلام مرحلة تركيب الألواح");
    expect(waPaymentLine({ label: "تركيب الألواح", due_event: "stage" })).toBe("عند استلام مرحلة تركيب الألواح");
    // with its number (the database sends it) it reads as the contract's schedule does
    expect(scheduleLabel({ seq: 3, label: "تركيب الألواح", due_event: "stage" })).toBe("3. تركيب الألواح");
    expect(scheduleLabel({ seq: 1, label: "الأولى", due_event: "signing" })).toBe("الأولى");
    expect(waPaymentLine({ label: "تركيب الألواح", due_event: "stage", seq: 3 })).toBe("الدفعة 3 · عند استلام مرحلة تركيب الألواح");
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

describe("stage payments: expected date and the database's order", () => {
  it("a stage payment is expected as far in as its place (the last at handover)", async () => {
    const { expectedPaymentDate } = await import("@/lib/finance");
    const c = { start_date: "2026-01-01", days: 40 };
    const p = { due_event: "stage" as const, expected_date: null, status: "pending", requested_at: null };
    expect(expectedPaymentDate({ ...p, stageShare: 0.5 }, c, "2025-12-01")).toBe("2026-01-21");
    expect(expectedPaymentDate({ ...p, stageShare: 1 }, c, "2025-12-01")).toBe("2026-02-10");
  });

  it("its place = its stage's place among the project's stages (not among the stage payments)", async () => {
    const { stageShares } = await import("@/lib/finance");
    const stages = ["تجهيز", "هيكل", "ألواح", "معجون", "تسليم"].map((name, i) => ({ contract_id: "c", seq: i + 1, name }));
    const pays = [
      { id: "a", contract_id: "c", label: "ألواح", due_event: "stage", kind: "schedule" },
      { id: "b", contract_id: "c", label: "تسليم", due_event: "stage", kind: "schedule" },
      { id: "x", contract_id: "c", label: "مرحلة اختفت", due_event: "stage", kind: "schedule" },
      { id: "s", contract_id: "c", label: "الأولى", due_event: "signing", kind: "schedule" },
    ];
    const m = stageShares(pays, stages);
    expect([m.get("a"), m.get("b"), m.has("x"), m.has("s")]).toEqual([0.6, 1, false, false]);
  });

  it("the database's waits_for wins over the schedule's seq order", async () => {
    const { contractPaymentRows } = await import("@/lib/contracts");
    const { rows } = contractPaymentRows(
      [
        { id: "a", seq: 1, label: "s", amount: 100, status: "paid", paid_amount: 100 },
        { id: "b", seq: 2, label: "x", amount: 100, status: "requested", waits_for: 3 },
        { id: "c", seq: 3, label: "y", amount: 100, status: "requested", waits_for: null },
      ],
      { accepted: true },
    );
    expect(rows.map((r) => [r.id, r.waitsFor, r.canRecord])).toEqual([["a", null, false], ["b", 3, false], ["c", null, true]]);
  });
});

describe("the editor keeps the database's order", () => {
  it("the signing payment first, then the stages in their order", () => {
    const stages = [{ name: "أ" }, { name: "ب" }, { name: "ج" }];
    const rows = [
      { label: "ج", due_event: "stage" },
      { label: "التوقيع", due_event: "signing" },
      { label: "أ", due_event: "stage" },
    ];
    expect(orderStageRows(rows, stages).map((r) => r.label)).toEqual(["التوقيع", "أ", "ج"]);
  });
});

describe("paymentLate (batch 10 second review)", () => {
  it("a payment waiting for an earlier one is never late", () => {
    expect(paymentLate({ status: "requested", requested_at: "2026-11-01" }, true, "2026-11-01T08:00:00Z", "2026-12-12")).toBe(false);
  });
  it("counts from the day it became payable, not the day it was asked for", () => {
    expect(paymentLate({ status: "requested", requested_at: "2026-11-01T08:00:00Z" }, false, "2026-12-10T08:00:00Z", "2026-12-12")).toBe(false);
    expect(paymentLate({ status: "requested", requested_at: "2026-11-01T08:00:00Z" }, false, "2026-12-01T08:00:00Z", "2026-12-12")).toBe(true);
  });
  it("falls back to the request day when the release day is unknown", () => {
    expect(paymentLate({ status: "requested", requested_at: "2026-11-01T08:00:00Z" }, false, undefined, "2026-12-12")).toBe(true);
    expect(paymentLate({ status: "paid", requested_at: "2026-11-01T08:00:00Z" }, false, undefined, "2026-12-12")).toBe(false);
  });
});
