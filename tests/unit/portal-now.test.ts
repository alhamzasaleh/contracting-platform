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
  it("then a sheet, additional works, a stage, a payment, a repair — in that order", () => {
    const all = {
      ...base,
      measurements: [{ status: "sent" }],
      addenda: [{ status: "sent" }],
      stages: [stage(1, "confirmed"), stage(2, "awaiting_client", "تركيب الألواح"), stage(3, "awaiting_client")],
      bankDue: [{ amount: 5000 }, { amount: 1500 }],
      maintenance: [{ status: "resolved" }],
    };
    expect(portalNow(all).key).toBe("measure");
    expect(portalNow({ ...all, measurements: [] }).key).toBe("addendum");
    expect(portalNow({ ...all, measurements: [], addenda: [] })).toEqual({ key: "confirm", href: "#work", stage: "تركيب الألواح" });
    expect(portalNow({ ...all, measurements: [], addenda: [], stages: [] })).toEqual({ key: "pay", href: "#bank", amount: 6500 });
    expect(portalNow({ ...all, measurements: [], addenda: [], stages: [], bankDue: [] }).key).toBe("maintenance");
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
