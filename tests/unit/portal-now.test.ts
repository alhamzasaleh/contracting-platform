import { describe, expect, it } from "vitest";
import { portalNow } from "@/lib/portal-now";

/**
 * The client page opens with one line (owner, Dec 2026): what the client has to do now — sign,
 * answer a measurement sheet, accept additional works, confirm a stage, pay — or where the project is.
 */
const stage = (seq: number, status: "pending" | "in_progress" | "awaiting_client" | "confirmed", name = `مرحلة ${seq}`, is_final = false) => ({ id: `s${seq}`, seq, name, status, progress: status === "pending" ? 0 : 100, is_final });
const base = { status: "accepted", accepted: true, readOnly: false, start_date: "2026-12-20", today: "2026-12-12", stages: [], measurements: [], addenda: [], bankDue: [], maintenance: [] };

describe("portalNow", () => {
  it("asks for the signature first", () => {
    expect(portalNow({ ...base, status: "sent", accepted: false })).toEqual({ key: "sign", href: "#accept" });
  });
  it("the most pressing first, with how many more wait, linking the item itself (Sara, Dec 2026)", () => {
    const all = {
      ...base,
      measurements: [{ status: "approved", number: "MS-2026-001" }, { status: "sent", number: "MS-2026-002" }],
      addenda: [{ status: "sent" }],
      stages: [stage(1, "confirmed"), stage(2, "awaiting_client", "تركيب الألواح"), stage(3, "awaiting_client")],
      bankDue: [{ amount: 5000 }, { amount: 1500 }],
      maintenance: [{ status: "resolved" }],
    };
    // a stage is taken as received after two working days: it comes first; the later stage waits for it
    expect(portalNow(all)).toEqual({ key: "confirm", href: "#stage-s2", stage: "تركيب الألواح", more: 4 });
    // the sheet waiting, not the signed one before it
    expect(portalNow({ ...all, stages: [] })).toEqual({ key: "measure", href: "#sheet-MS-2026-002", more: 3 });
    expect(portalNow({ ...all, stages: [], measurements: [] }).key).toBe("addendum");
    expect(portalNow({ ...all, stages: [], measurements: [], addenda: [] })).toEqual({ key: "pay", href: "#bank", amount: 6500, more: 1 });
    expect(portalNow({ ...all, stages: [], measurements: [], addenda: [], bankDue: [] })).toEqual({ key: "maintenance", href: "#warranty" });
  });
  it("a sheet waiting comes before the final handover it blocks", () => {
    const d = { ...base, measurements: [{ status: "sent", number: "MS-2026-003" }], stages: [stage(1, "confirmed"), stage(2, "awaiting_client", "التسليم", true)] };
    expect(portalNow(d)).toEqual({ key: "measure", href: "#sheet-MS-2026-003", more: 1 });
  });
  it("options not picked yet: choose first, then sign", () => {
    expect(portalNow({ ...base, status: "sent", accepted: false, optionsOpen: true })).toEqual({ key: "choose", href: "#options-title" });
    expect(portalNow({ ...base, status: "sent", accepted: false, optionsOpen: false })).toEqual({ key: "sign", href: "#accept" });
    expect(portalNow({ ...base, status: "sent", accepted: false, optionsOpen: true, readOnly: true })).toEqual({ key: "waitingSign" });
  });
  it("otherwise says where the project is", () => {
    expect(portalNow(base)).toEqual({ key: "starts", date: "2026-12-20" });
    expect(portalNow({ ...base, today: "2026-12-21", stages: [stage(1, "confirmed"), stage(2, "in_progress", "المعجون")] })).toEqual({ key: "working", stage: "المعجون" });
    expect(portalNow({ ...base, stages: [stage(1, "confirmed"), { ...stage(2, "confirmed", "التسليم", true), confirmed_at: "2027-01-10T09:00:00Z" }] })).toEqual({ key: "handed", date: "2027-01-10T09:00:00Z" });
  });
  it("a payment with a receipt waiting isn't asked again; before any stage starts the team is preparing", () => {
    expect(portalNow({ ...base, bankDue: [{ amount: 900, target: "p1" }], proofTargets: ["p1"] })).toEqual({ key: "proofWaiting" });
    expect(portalNow({ ...base, bankDue: [{ amount: 900, target: "p1" }, { amount: 100, target: "p2" }], proofTargets: ["p1"] })).toEqual({ key: "pay", href: "#bank", amount: 100 });
    expect(portalNow({ ...base, today: "2026-12-21", stages: [stage(1, "pending")] })).toEqual({ key: "preparing" });
  });
  it("a view-only link is never asked to do anything", () => {
    expect(portalNow({ ...base, status: "sent", accepted: false, readOnly: true })).toEqual({ key: "waitingSign" });
    expect(portalNow({ ...base, readOnly: true, bankDue: [{ amount: 10 }], stages: [stage(1, "awaiting_client", "التأسيس")] })).toEqual({ key: "withClient", stage: "التأسيس" });
  });
});
