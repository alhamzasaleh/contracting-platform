import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * After «تحديث المراحل من إعدادات الخدمة» the old stage ids are gone (owner, Dec 2026). A page
 * opened before, or an update saved offline on site, must never be lost or «sent» to nobody:
 * progress goes to the new stage of the same name (else the project's current stage), and sending
 * a stage that no longer exists says so instead of a false success.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/ai/stage-report", () => ({ draftStageReport: async () => ({ ok: false, error: "x" }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => "ok" }));
vi.mock("@/lib/geo-server", () => ({ linkCoords: async () => ({ pin: null }) }));
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ organization: { id: "org" }, userId: "u1", permissions: new Set(["projects.manage"]) }),
  can: (s: { permissions: Set<string> }, p: string) => s.permissions.has(p),
}));

type Stage = { id: string; contract_id: string; seq: number; name: string; status: string; progress: number };
let stages: Stage[] = [];
const inserted: Record<string, unknown>[] = [];
const inFilters: [string, string, unknown[]][] = [];

/** A tiny stand-in for the Supabase query builder: filters on eq / in / neq, reads, inserts and updates. */
function table(name: string) {
  const filters: ((r: Record<string, unknown>) => boolean)[] = [];
  let op: "select" | "update" | "insert" = "select";
  let patch: Record<string, unknown> = {};
  let order: string | null = null;
  const rows = () => (name === "project_stages" ? (stages as unknown as Record<string, unknown>[]) : []).filter((r) => filters.every((f) => f(r)));
  const run = () => {
    if (op === "insert") return { data: null, error: null };
    let rs = rows();
    if (op === "update") rs.forEach((r) => Object.assign(r, patch));
    if (order) rs = [...rs].sort((a, b) => Number(a[order!]) - Number(b[order!]));
    return { data: rs, error: null };
  };
  const b = {
    select: () => b,
    eq: (k: string, v: unknown) => (filters.push((r) => k === "organization_id" || r[k] === v), b),
    neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), b),
    in: (k: string, vs: unknown[]) => (inFilters.push([name, k, vs]), filters.push((r) => vs.includes(r[k])), b),
    order: (k: string) => ((order = k), b),
    limit: () => b,
    insert: (row: Record<string, unknown>) => ((op = "insert"), inserted.push(row), b),
    update: (p: Record<string, unknown>) => ((op = "update"), (patch = p), b),
    maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return b;
}
let rpcError: { message: string } | null = null;
// a builder: awaited as is, or filtered first (`.eq`) like a table-returning function
const rpc = () => {
  const p = Promise.resolve({ data: rpcError ? null : 5, error: rpcError });
  return Object.assign(p, { eq: () => p });
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: table, rpc }) }));

const C = "11111111-1111-4111-8111-111111111111";
const OLD = "22222222-2222-4222-8222-222222222222";
beforeEach(() => {
  inserted.length = 0;
  inFilters.length = 0;
  stages = [
    { id: "33333333-3333-4333-8333-333333333331", contract_id: C, seq: 1, name: "حماية الأرضيات", status: "pending", progress: 0 },
    { id: "33333333-3333-4333-8333-333333333332", contract_id: C, seq: 2, name: "المعجون", status: "pending", progress: 0 },
  ];
});

describe("progress on a stage that was replaced", () => {
  it("goes to the new stage of the same name", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    const r = await saveProgress({ stage_id: OLD, contract_id: C, stage_name: "المعجون", progress: 20, note: null, photos: [], visible: true });
    expect(r).toMatchObject({ ok: true });
    expect(inserted[0]).toMatchObject({ stage_id: stages[1].id, contract_id: C, progress: 20 });
  });

  it("else to the project's current stage", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    const r = await saveProgress({ stage_id: OLD, contract_id: C, stage_name: "تجهيز الموقع", progress: 10, note: "صور", photos: [], visible: true });
    expect(r).toMatchObject({ ok: true });
    expect(inserted[0]).toMatchObject({ stage_id: stages[0].id });
  });
});

describe("sending a stage that no longer exists", () => {
  it("says the stages changed, never a false success — and never hands over another stage", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    const send = { contract_id: C, stage_name: "حماية الأرضيات", progress: 100, note: "تم", photos: [], visible: true, send: "handover", ai: false };
    expect(await saveProgress({ ...send, stage_id: OLD })).toEqual({ ok: false, error: "stagesChanged" });
    expect(inserted).toHaveLength(0);
    expect(await saveProgress({ ...send, stage_id: stages[0].id })).toMatchObject({ ok: true });
    expect(stages[0].status).toBe("awaiting_client");
  });
});

/**
 * Owner, Dec 2026: a 50 % report sent with «إرسال للعميل» handed the stage over — the client was
 * told «انتهينا من المرحلة، أكّد الاستلام». A report on an unfinished stage is a progress report;
 * only a stage at 100 % is handed over. One form: «حفظ» / «حفظ وإرسال التقرير» / «تسليم المرحلة».
 */
describe("a report is not a handover", () => {
  const base = { contract_id: C, stage_name: "حماية الأرضيات", photos: [], visible: true, ai: true };
  it("an unfinished stage can't be handed over", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 50, note: "تم توريد المواد", send: "handover" })).toEqual({ ok: false, error: "stageNotComplete" });
    expect(inserted).toHaveLength(0);
    expect(stages[0].status).toBe("pending");
  });

  it("a progress report: saved, shown to the client, no handover", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 50, note: "تم توريد المواد", send: "update" })).toMatchObject({ ok: true });
    expect(inserted[0]).toMatchObject({ progress: 50, note: "تم توريد المواد", visible_to_client: true });
    expect(stages[0]).toMatchObject({ status: "in_progress", progress: 50, report: "تم توريد المواد", report_ai: true });
    expect((stages[0] as Record<string, unknown>).report_sent_at).toBeTruthy();
    expect((stages[0] as Record<string, unknown>).sent_at).toBeUndefined();
  });

  it("a report needs its text and must be visible to the client", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 50, note: null, send: "update" })).toMatchObject({ ok: false, error: "reportRequired" });
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 50, note: "داخلي", visible: false, send: "update" })).toMatchObject({ ok: false, error: "invalid" });
    // a complete stage is handed over, never «reported»
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 100, note: "اكتملت", send: "update" })).toMatchObject({ ok: false, error: "invalid" });
    expect(inserted).toHaveLength(0);
  });

  it("a stage already handed over takes no progress report (only a new handover notice)", async () => {
    stages[0].status = "awaiting_client";
    stages[0].progress = 100;
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 100, note: "تم", send: "update" })).toMatchObject({ ok: false, error: "invalid" });
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 100, note: "تم التسليم", send: "handover" })).toMatchObject({ ok: true });
    expect(stages[0]).toMatchObject({ status: "awaiting_client", report: "تم التسليم" });
  });

  it("an update saved offline before the handover never lowers a sent stage (and is kept)", async () => {
    stages[0].status = "awaiting_client";
    stages[0].progress = 100;
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 60, note: "صور قديمة", send: "none" })).toMatchObject({ ok: true });
    expect(stages[0]).toMatchObject({ status: "awaiting_client", progress: 100 });
    expect(inserted).toHaveLength(1);
  });

  it("a report never pulls back a stage handed over meanwhile (the update only matches a stage still under way)", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    await saveProgress({ ...base, stage_id: stages[0].id, progress: 50, note: "تقرير", send: "update" });
    expect(inFilters).toContainEqual(["project_stages", "status", ["pending", "in_progress"]]);
  });

  it("a plain save never sends anything", async () => {
    const { saveProgress } = await import("@/app/(app)/projects/actions");
    expect(await saveProgress({ ...base, stage_id: stages[0].id, progress: 100, note: "ملاحظة", send: "none" })).toMatchObject({ ok: true });
    expect(stages[0]).toMatchObject({ status: "in_progress", progress: 100 });
    expect((stages[0] as Record<string, unknown>).report).toBeUndefined();
  });
});

describe("«تحديث المراحل» refused", () => {
  it("says which reason: work started, or the client's open remark", async () => {
    const { resyncStages } = await import("@/app/(app)/projects/actions");
    rpcError = { message: "client notes open" };
    expect(await resyncStages({ contract_id: C })).toEqual({ ok: false, error: "stageNotesOpen" });
    rpcError = { message: "work started" };
    expect(await resyncStages({ contract_id: C })).toEqual({ ok: false, error: "stagesStarted" });
    rpcError = null;
    expect(await resyncStages({ contract_id: C })).toMatchObject({ ok: true, data: { count: 5 } });
  });
});
