import { describe, expect, it } from "vitest";
import { fileNeeds, fileTabs, lateRows, openTab, showsQuantities, type FileState } from "@/lib/project-file";
import { deliveryLate, headerDates } from "@/lib/project-file";

const OWNER = { execution: true, manageProject: true, contract: true, manageContract: true, money: true, finance: true, costs: true };
const FIELD = { execution: true, manageProject: true, contract: false, manageContract: false, money: false, finance: false, costs: false };
const state = (over: Partial<FileState> = {}): FileState => ({ status: "accepted", handedOver: false, can: OWNER, ...over });

describe("project file tabs", () => {
  it("a draft has only the contract side", () => {
    expect(fileTabs(state({ status: "draft" }))).toEqual(["now", "payments", "contract"]);
  });
  it("a running project adds execution and costs; the warranty once handed over", () => {
    expect(fileTabs(state())).toEqual(["now", "execution", "payments", "contract", "costs"]);
    expect(fileTabs(state({ handedOver: true }))).toContain("warranty");
  });
  it("a contract without a warranty never gets the warranty tab nor a maintenance item (merge with no-warranty contracts)", () => {
    expect(fileTabs(state({ handedOver: true, warranty: false }))).not.toContain("warranty");
    expect(fileNeeds(state({ handedOver: true, warranty: false, openMaintenance: 2 })).map((n) => n.key)).not.toContain("maintenance");
  });
  it("the field supervisor never gets payments, contract or costs", () => {
    expect(fileTabs(state({ can: FIELD }))).toEqual(["now", "execution"]);
  });
  it("opens the asked tab only when the viewer has it", () => {
    expect(openTab("costs", ["now", "execution"])).toBe("now");
    expect(openTab(null, ["now", "payments"], "payments")).toBe("payments");
    // the payments tab's «كشوف القياس» link and a client-notes link land on the execution tab (Sara, Dec 2026)
    expect(openTab(null, ["now", "execution", "payments"], "measurements")).toBe("execution");
    expect(openTab(null, ["now", "execution"], "client-notes")).toBe("execution");
    expect(openTab(null, ["now", "payments"], "measurements")).toBe("now");
    expect(openTab("execution", ["now", "execution"])).toBe("execution");
  });
});

describe("«يحتاج إجراء»", () => {
  it("orders site duty, then money late or arrived, then our side, then the client (Sara, Dec 2026)", () => {
    const items = fileNeeds(state({ stageUnderWay: true, newNotes: 2, latePayments: { count: 1, days: 9 }, stageWithClient: true }));
    expect(items.map((i) => i.key)).toEqual(["checkIn", "late", "notes", "awaitStage"]);
  });
  it("no check-in item once checked in today, nor after handover", () => {
    expect(fileNeeds(state({ stageUnderWay: true, checkedInToday: true })).map((i) => i.key)).not.toContain("checkIn");
    expect(fileNeeds(state({ stageUnderWay: true, handedOver: true })).map((i) => i.key)).not.toContain("checkIn");
    // the site visit is the people on site's step (field / supervisor), never the owner's next step from the office (Sara, Dec 2026)
    expect(fileNeeds(state({ stageUnderWay: true, onSite: false })).map((i) => i.key)).not.toContain("checkIn");
  });
  it("a late payment with a receipt waiting is one item: review the receipt (lateRows leaves it out)", () => {
    const late = lateRows([{ id: "p1", amount: 1000, status: "requested", late_days: 12 }], [], [{ target: "p1", status: "pending" }], true);
    const keys = fileNeeds(state({ transferWaiting: 1, latePayments: late.length ? { count: late.length, days: 12 } : undefined })).map((i) => i.key);
    expect(keys).toEqual(["transfer"]);
  });
  it("the field supervisor sees no money and no contract items", () => {
    const keys = fileNeeds(state({ can: FIELD, latePayments: { count: 2, days: 20 }, transferWaiting: 1, requestable: 1, sheetObjected: true, stageUnderWay: true })).map((i) => i.key);
    expect(keys).toEqual(["checkIn"]);
  });
  it("a draft asks to send the contract; a sent one waits for the client", () => {
    expect(fileNeeds(state({ status: "draft" }))[0]).toMatchObject({ key: "sendContract", tab: "contract" });
    expect(fileNeeds(state({ status: "sent" })).map((i) => i.key)).toEqual(["awaitContract"]);
  });
  it("a cancelled contract lists nothing", () => {
    expect(fileNeeds(state({ status: "cancelled", newNotes: 3, latePayments: { count: 1, days: 30 } }))).toEqual([]);
  });
  it("maintenance goes to the warranty tab once handed over", () => {
    expect(fileNeeds(state({ handedOver: true, openMaintenance: 1 }))[0]).toMatchObject({ key: "maintenance", tab: "warranty" });
    expect(fileNeeds(state({ openMaintenance: 1 }))[0]).toMatchObject({ key: "maintenance", tab: "execution" });
  });
});

/** Batch 6 review: the buttons inside the tabs are outline, so what they do must be listed here. */
describe("«يحتاج إجراء», batch 6", () => {
  it("additional works waiting for the owner's approval or for sending, and a sheet not sent", () => {
    const keys = fileNeeds(state({ can: { ...OWNER, decide: true }, addendumToDecide: 1, addendumToSend: 1, sheetDraft: 1 })).map((n) => n.key);
    expect(keys).toEqual(expect.arrayContaining(["addendumDecide", "addendumSend", "sheetDraft"]));
  });
  it("no approval item without approvals.decide; the field supervisor gets none of them", () => {
    expect(fileNeeds(state({ addendumToDecide: 1 })).map((n) => n.key)).not.toContain("addendumDecide");
    expect(fileNeeds(state({ can: FIELD, addendumToDecide: 1, addendumToSend: 1, sheetDraft: 1 }))).toEqual([]);
  });
});

describe("«يحتاج إجراء», batch 7 (Sara)", () => {
  it("on site: after the check-in, updating the stage is the next step", () => {
    const s = state({ can: FIELD, onSite: true, stageUnderWay: true, checkedInToday: true, stageWithClient: false });
    expect(fileNeeds(s)[0]?.key).toBe("updateStage");
    // before the check-in the visit comes first, never both
    const before = fileNeeds({ ...s, checkedInToday: false }).map((n) => n.key);
    expect(before[0]).toBe("checkIn");
    expect(before).not.toContain("updateStage");
  });
  it("once today's progress is recorded the item goes: a client's new note becomes the next step (bug review)", () => {
    const keys = fileNeeds(state({ can: FIELD, onSite: true, stageUnderWay: true, checkedInToday: true, updatedToday: true, newNotes: 1 })).map((n) => n.key);
    expect(keys).not.toContain("updateStage");
    expect(keys[0]).toBe("notes");
  });
  it("from the office (not on site) updating the stage is no item", () => {
    expect(fileNeeds(state({ onSite: false, stageUnderWay: true, checkedInToday: true })).map((n) => n.key)).not.toContain("updateStage");
  });
  it("a late payment shows even while a receipt waits for another payment", () => {
    const keys = fileNeeds(state({ transferWaiting: 1, latePayments: { count: 1, days: 9 } })).map((n) => n.key);
    expect(keys).toEqual(expect.arrayContaining(["transfer", "late"]));
  });
  it("lateRows: payments and accepted additional works, without those whose receipt waits", () => {
    const rows = lateRows(
      [
        { id: "p1", amount: 1000, status: "requested", late_days: 9, paid_amount: 0 },
        { id: "p2", amount: 500, status: "requested", late_days: 3, paid_amount: 0 },
        { id: "p3", amount: 500, status: "requested", late_days: 0, paid_amount: 0 },
        { id: "p4", amount: 500, status: "requested", late_days: 4, paid_amount: 500 },
      ],
      [
        { id: "a1", number: "AD-2026-001", title: "x", total: 1000, status: "accepted", payment_status: "requested", paid_amount: 0, late_days: 5 },
        { id: "a2", number: "AD-2026-002", title: "y", total: 800, status: "sent", payment_status: "pending", late_days: 5 },
      ],
      [{ target: "p2", status: "pending" }, { target: "p1", status: "rejected" }],
      true,
    );
    expect(rows.map((r) => r.id)).toEqual(["p1", "ad:a1"]);
    expect(rows.map((r) => r.left)).toEqual([1000, 1000]);
  });
  it("lateRows: nothing is late before the client accepted the contract (Sara, Dec 2026)", () => {
    const pay = [{ id: "p1", amount: 1000, status: "requested" as const, late_days: 9, paid_amount: 0 }];
    expect(lateRows(pay, [], [], false)).toEqual([]);
    expect(lateRows(pay, [], [], true).map((r) => r.id)).toEqual(["p1"]);
  });
});

describe("supply-and-install contracts (items)", () => {
  it("offer no bill of quantities nor framing plan", () => {
    expect(showsQuantities("items", true)).toBe(false);
    expect(showsQuantities("gypsum", true)).toBe(true);
    expect(showsQuantities("gypsum", false)).toBe(false);
  });
});

describe("«يحتاج إجراء», batch 8 integration review", () => {
  it("«تذكير بالدفعة» opens the ready WhatsApp messages, where the reminder is", () => {
    const late = fileNeeds(state({ latePayments: { count: 1, days: 9 } })).find((n) => n.key === "late");
    expect(late).toMatchObject({ tab: "payments", anchor: "client-messages" });
  });
  it("«تذكير بالتوقيع» only for who can send the client's link", () => {
    expect(fileNeeds(state({ status: "sent" })).map((n) => n.key)).toContain("awaitContract");
    const viewer = fileNeeds(state({ status: "sent", can: { ...state().can, manageContract: false } }));
    expect(viewer.map((n) => n.key)).not.toContain("awaitContract");
  });
});

describe("batch 9: header dates follow the contract", () => {
  it("is late only while running past its delivery day", () => {
    expect(deliveryLate({ delivery: "2026-12-08", today: "2026-12-11", handedOver: false, status: "accepted" })).toBe(3);
    expect(deliveryLate({ delivery: "2026-12-11", today: "2026-12-11", handedOver: false, status: "accepted" })).toBe(0);
    expect(deliveryLate({ delivery: "2026-12-08", today: "2026-12-11", handedOver: true, status: "accepted" })).toBe(0);
    expect(deliveryLate({ delivery: "2026-12-08", today: "2026-12-11", handedOver: false, status: "sent" })).toBe(0);
  });
  it("handed over: the warranty end only when the contract has one", () => {
    expect(headerDates({ handedOver: true, warranty: true })).toEqual(["handed", "warrantyEnd"]);
    expect(headerDates({ handedOver: true, warranty: false })).toEqual(["handed"]);
    expect(headerDates({ handedOver: false, warranty: false })).toEqual(["start", "delivery"]);
    expect(headerDates({ handedOver: false, warranty: true })).toEqual(["start", "delivery"]);
  });
});

describe("batch 9 review: a late payment keeps its «مستحق» group, shown before remarks", () => {
  it("late is group 2 yet comes before the client's notes", () => {
    const items = fileNeeds(state({ stageUnderWay: true, newNotes: 2, latePayments: { count: 1, days: 9 } }));
    expect(items.find((i) => i.key === "late")?.group).toBe(2);
    expect(items.map((i) => i.key).indexOf("late")).toBeLessThan(items.map((i) => i.key).indexOf("notes"));
  });
  it("deliveryLate says late exactly when projectLate does", async () => {
    const { projectLate } = await import("@/lib/geo");
    for (const today of ["2026-12-07", "2026-12-08", "2026-12-09"]) {
      const late = deliveryLate({ delivery: "2026-12-08", today, handedOver: false, status: "accepted" }) > 0;
      expect(late).toBe(projectLate({ done: false, start: "2026-11-21", days: 14, extraDays: 3, today }));
    }
  });
});


describe("lateRows: a payment waiting for an earlier one (batch 10 second review)", () => {
  it("is never late money", () => {
    const pays = [{ id: "a", seq: 3, amount: 1000, status: "requested", paid_amount: 0, late_days: 20, waits_for: 2 }];
    expect(lateRows(pays, [], [], true)).toHaveLength(0);
    expect(lateRows([{ ...pays[0], waits_for: null }], [], [], true)).toHaveLength(1);
  });
});
