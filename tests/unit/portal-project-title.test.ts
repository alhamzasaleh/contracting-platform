import { beforeEach, describe, expect, it, vi } from "vitest";

/** The subcontractor's and the partner's own pages name each project «العميل · اسم المشروع» (owner, Dec 2026: «عشان يفرقون»). */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/rate-limit", () => ({ clientIp: async () => "1.1.1.1", rateLimit: async () => "ok" }));
vi.mock("@/lib/portal", () => ({ portalLogo: async () => null }));
let answer: unknown = null;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: async () => ({ data: answer, error: null }) }) }));

const { loadSubPortal, loadSubPortalVoucher } = await import("@/lib/sub-portal");
const { loadMarketerPortal, loadMarketerVoucher } = await import("@/lib/marketer-portal");
const TOKEN = "abcdefghijklmnop";
const org = { id: "o", name: "Last Coat", legal_name: null, phone: null, logo_path: null, brand: {} };
const agreement = (title: string | null) => ({
  id: title ?? "x", contract: "C-2026-001", client: "عبدالله السهلي", title, city: null, district: null, scope: "أسقف", basis: "per_m2", rate: 20,
  quantity_m2: 100, schedule: "weekly", status: "active", created_at: "2026-12-01", work: [], payments: [],
});

beforeEach(() => { answer = null; });

describe("the subcontractor's page", () => {
  it("names each agreement's project next to the client; without a name the client alone", async () => {
    answer = { org, subcontractor: { number: "SC-2026-001", name: "مقاول" }, expires_at: "2027-12-01", agreements: [agreement("فلة الدكتور خالد"), agreement(null)] };
    const r = await loadSubPortal("SC-2026-001", TOKEN);
    expect(r.data?.agreements.map((g) => g.client)).toEqual(["عبدالله السهلي · فلة الدكتور خالد", "عبدالله السهلي"]);
  });
  it("his voucher too", async () => {
    answer = { org: { ...org, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null }, voucher: { number: "SP-2026-001", paid_on: "2026-12-01", amount: 100, method: "transfer", reference: null, note: null }, subcontractor: { number: "SC-2026-001", name: "مقاول", iban: null }, agreement: { contract: "C-2026-001", client: "عبدالله السهلي", title: "مجلس السهلي", scope: "أسقف" } };
    const r = await loadSubPortalVoucher("SC-2026-001", TOKEN, "SP-2026-001");
    expect(r.doc?.agreement.client).toBe("عبدالله السهلي · مجلس السهلي");
  });
});

describe("the partner's page", () => {
  it("names each deal's project; his voucher too", async () => {
    answer = { org, marketer: { number: "MK-2026-001", name: "سعد", commission_percent: 5 }, expires_at: "2027-12-01", deals: [{ client: "عبدالله السهلي", title: "فلة الدكتور خالد", ref: "r1", since: "2026-12-01" }, { client: "عبدالله السهلي", title: null, ref: "r1", since: "2026-12-02" }] };
    const r = await loadMarketerPortal("MK-2026-001", TOKEN);
    const deals = (r.data as { deals: { client: string }[] }).deals;
    expect(deals.map((d) => d.client)).toEqual(["عبدالله السهلي · فلة الدكتور خالد", "عبدالله السهلي"]);
    answer = { org: { ...org, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null }, voucher: { number: "PV-2026-001", paid_on: "2026-12-01", amount: 50, paid_before: 0, method: "transfer", reference: null, note: null }, marketer: { number: "MK-2026-001", name: "سعد", iban: null }, contract: { number: "C-2026-001", client: "عبدالله السهلي", title: "مجلس السهلي", percent: 5 } };
    const v = await loadMarketerVoucher("MK-2026-001", TOKEN, "PV-2026-001");
    expect(v.doc?.contract.client).toBe("عبدالله السهلي · مجلس السهلي");
  });
});
