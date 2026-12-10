import { describe, expect, it } from "vitest";
import { fileNeeds, fileTabs, openTab, type FileState } from "@/lib/project-file";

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
  it("orders site duty, then our side, then money, then the client", () => {
    const items = fileNeeds(state({ stageUnderWay: true, newNotes: 2, latePayments: { count: 1, days: 9 }, stageWithClient: true }));
    expect(items.map((i) => i.key)).toEqual(["checkIn", "notes", "late", "awaitStage"]);
  });
  it("no check-in item once checked in today, nor after handover", () => {
    expect(fileNeeds(state({ stageUnderWay: true, checkedInToday: true })).map((i) => i.key)).not.toContain("checkIn");
    expect(fileNeeds(state({ stageUnderWay: true, handedOver: true })).map((i) => i.key)).not.toContain("checkIn");
    // the site visit is the people on site's step (field / supervisor), never the owner's next step from the office (Sara, Dec 2026)
    expect(fileNeeds(state({ stageUnderWay: true, onSite: false })).map((i) => i.key)).not.toContain("checkIn");
  });
  it("a late payment with a receipt waiting is one item: review the receipt", () => {
    const keys = fileNeeds(state({ transferWaiting: 1, latePayments: { count: 1, days: 12 } })).map((i) => i.key);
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
