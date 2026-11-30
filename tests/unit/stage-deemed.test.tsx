import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/" }));
import { ContractTerms } from "@/components/contracts/contract-terms";
import { STAGE_ACK_CUTOFF, deemedAt, stageAckHours } from "@/lib/execution";
import { render } from "./helpers/render";

/**
 * Owner, Nov 2026: a stage is taken as received 24 hours after the notice unless the client
 * writes remarks; contracts accepted before keep their 3 days. One rule in the app and the database.
 */
const strip = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the remark period", () => {
  const s = { id: "s1", status: "awaiting_client", is_final: false, sent_at: "2026-12-10T08:00:00Z" };
  it("is 24 hours, 72 for contracts accepted before the change", () => {
    expect(stageAckHours(null)).toBe(24);
    expect(stageAckHours("2026-12-05T10:00:00Z")).toBe(24);
    expect(stageAckHours("2026-11-20T10:00:00Z")).toBe(72);
  });

  it("the cutoff is the database's", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/20270207000001_stage_deemed_received.sql"), "utf8");
    expect(sql).toContain(`'${STAGE_ACK_CUTOFF}'::timestamptz`);
  });

  it("an awaiting stage is taken as received at notice + period; never the final handover", () => {
    expect(deemedAt(s, "2026-12-01T00:00:00Z")).toBe("2026-12-11T08:00:00.000Z");
    expect(deemedAt(s, "2026-11-01T00:00:00Z")).toBe("2026-12-13T08:00:00.000Z");
    expect(deemedAt({ ...s, is_final: true }, null)).toBeNull();
    expect(deemedAt({ ...s, status: "confirmed" }, null)).toBeNull();
    expect(deemedAt({ ...s, sent_at: null }, null)).toBeNull();
  });

  it("a stage sent before the change counts from the change, never all at once", () => {
    expect(deemedAt({ ...s, sent_at: "2026-11-20T08:00:00Z" }, "2026-11-10T00:00:00Z")).toBe(new Date(Date.parse(STAGE_ACK_CUTOFF) + 72 * 3_600_000).toISOString());
  });

  it("the client's remarks stop it: a note after the notice (this stage or general), or one still open on it", async () => {
    const { stageRemarked } = await import("@/lib/execution");
    const after = "2026-12-10T09:00:00Z", before = "2026-12-09T09:00:00Z";
    expect(stageRemarked(s, [{ stage_id: "s1", created_at: after, status: "resolved" }])).toBe(true);
    expect(stageRemarked(s, [{ stage_id: null, created_at: after, status: "new" }])).toBe(true);
    expect(stageRemarked(s, [{ stage_id: "s1", created_at: before, status: "seen" }])).toBe(true);
    expect(stageRemarked(s, [{ stage_id: "s1", created_at: before, status: "resolved" }])).toBe(false);
    expect(stageRemarked(s, [{ stage_id: null, created_at: before, status: "new" }])).toBe(false);
    expect(stageRemarked(s, [{ stage_id: "other", created_at: after, status: "new" }])).toBe(false);
    expect(deemedAt(s, null, [{ stage_id: null, created_at: after, status: "new" }])).toBeNull();
  });
});

describe("the contract's handover clause states the period", () => {
  const data = {
    number: "C-2026-001", date: "2026-11-20", service: "gypsum" as const, project_type: "full" as const, start_date: "2026-12-01",
    duration_days: 10, warranty_months: 6, total: 1000, notes: null, method: "unit" as const, quoteNumber: "Q-2026-001", view: null, payments: [],
  };
  const org = { name: "لاست كوت", legal_name: null, cr_number: null, vat_number: null, phone: null, city: "الرياض" };
  const client = { name: "عبدالله", phone: null, city: "الرياض" };
  it("24 hours for a new contract", () => {
    expect(strip(render(<ContractTerms data={data} org={org} client={client} />))).toContain("وللطرف الثاني 24 ساعة من الإشعار");
  });
  it("3 days for one the client accepted before the change (what he signed)", () => {
    expect(strip(render(<ContractTerms data={{ ...data, accepted: { at: "2026-11-25T09:00:00Z", name: "ع" } }} org={org} client={client} />))).toContain("وللطرف الثاني 3 أيام من الإشعار");
  });
  it("an owner's own clause text can use {period}", () => {
    const terms = { overrides: { handover: { body: "مهلة الملاحظات {period}." } }, custom: [] };
    expect(strip(render(<ContractTerms data={data} org={org} client={client} terms={terms} />))).toContain("مهلة الملاحظات 24 ساعة.");
  });
});

describe("the client page says when a stage is taken as received, and that it was", () => {
  it("awaiting: the time; received by the period: no name", async () => {
    const { PortalView } = await import("@/components/portal/portal-view");
    const { SAMPLE_PORTAL_WORK } = await import("@/app/dev/preview/sample-projects");
    const ex = SAMPLE_PORTAL_WORK.execution!;
    const stages = ex.stages.map((s, i) =>
      i === 0 ? { ...s, status: "confirmed" as const, confirmed_at: "2026-12-02T09:00:00Z", confirmed_name: null }
      : i === 1 ? { ...s, status: "awaiting_client" as const, is_final: false, sent_at: "2026-12-03T09:00:00Z" } : s,
    );
    const data = { ...SAMPLE_PORTAL_WORK, contract: { ...SAMPLE_PORTAL_WORK.contract, accepted_at: "2026-12-01T09:00:00Z" }, execution: { ...ex, stages } };
    const text = strip(render(<PortalView data={data} logoUrl={null} number="C-2026-001" token="x" />));
    expect(text).toContain("اعتُبرت مستلمة تلقائياً");
    expect(text).toContain("مرّت 24 ساعة على الإشعار بدون ملاحظات");
    expect(text).toContain("تُعتبر هذه المرحلة مستلمة تلقائياً في");
  });
});
