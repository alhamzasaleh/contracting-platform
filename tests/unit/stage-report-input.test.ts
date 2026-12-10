import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Owner, Dec 2026: «الذكاء الاصطناعي ما راجع الصورة ولا النسبة ولا الملاحظة» — the report was
 * drafted before «حفظ التحديث», from the saved stage (0 %) with no photo or note, and told the
 * client the opposite of the site. The draft must read what is on the form now: its progress,
 * note and uploaded photos (only this contract's own photos), plus the saved updates.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const calls: { next?: string | null; progress: number; notes: string[]; photos: Uint8Array[]; formPhotos?: number }[] = [];
vi.mock("@/lib/ai/stage-report", () => ({
  draftStageReport: async (i: (typeof calls)[number]) => (calls.push(i), { ok: true, text: "تقرير" }),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => "ok" }));
vi.mock("@/lib/geo-server", () => ({ linkCoords: async () => ({ pin: null }) }));
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ organization: { id: ORG }, userId: "u1", permissions: new Set(["projects.manage"]) }),
  can: (s: { permissions: Set<string> }, p: string) => s.permissions.has(p),
}));

const ORG = "99999999-9999-4999-8999-999999999999";
const C = "11111111-1111-4111-8111-111111111111";
const OTHER = "44444444-4444-4444-8444-444444444444";
const S = "33333333-3333-4333-8333-333333333331";
const P1 = "55555555-5555-4555-8555-555555555551";
const P2 = "55555555-5555-4555-8555-555555555552";
const downloaded: string[] = [];
let saved: { note: string | null; photos: string[] }[] = [];

function table(name: string) {
  let next = false;
  const b = {
    select: () => b,
    eq: () => b,
    gt: () => ((next = true), b),
    order: () => b,
    limit: () => b,
    maybeSingle: async () => ({ data: name === "project_stages" ? (next ? { name: "تركيب الألواح" } : { id: S, name: "توريد المواد", progress: 0, contract_id: C, seq: 2 }) : { service: "interior" }, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: name === "progress_updates" ? saved : [], error: null }).then(res),
  };
  return b;
}
const storage = { from: () => ({ download: async (p: string) => (downloaded.push(p), { data: new Blob([new Uint8Array([0xff, 0xd8, 0xff])]), error: null }) }) };
// the action finds the contract through project_contracts (a field supervisor can't read contracts)
const rpc = async (name: string) => (name === "project_contracts" ? { data: [{ id: C, status: "accepted", service: "interior" }], error: null } : { data: null, error: null });
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: table, storage, rpc }) }));

beforeEach(() => {
  calls.length = 0;
  downloaded.length = 0;
  saved = [];
});

describe("draftReport reads the form as it is now", () => {
  it("uses the form's progress, note and photos before saving", async () => {
    const { draftReport } = await import("@/app/(app)/projects/actions");
    const r = await draftReport({ stage_id: S, progress: 50, note: "تم توريد المواد", photos: [`${ORG}/${C}/${P1}.jpg`] });
    expect(r.ok).toBe(true);
    expect(calls[0].progress).toBe(50);
    expect(calls[0].notes).toEqual(["تم توريد المواد"]);
    expect(calls[0].photos).toHaveLength(1);
    expect(calls[0].next).toBe("تركيب الألواح");
    expect(downloaded).toEqual([`${ORG}/${C}/${P1}.jpg`]);
  });

  it("puts the form's photos first, then the saved ones, at most 4", async () => {
    saved = [{ note: "قديمة", photos: [`${ORG}/${C}/66666666-6666-4666-8666-66666666666a.jpg`, `${ORG}/${C}/66666666-6666-4666-8666-66666666666b.jpg`, `${ORG}/${C}/66666666-6666-4666-8666-66666666666c.jpg`] }];
    const { draftReport } = await import("@/app/(app)/projects/actions");
    await draftReport({ stage_id: S, progress: 50, note: "جديدة", photos: [`${ORG}/${C}/${P1}.jpg`, `${ORG}/${C}/${P2}.jpg`] });
    expect(downloaded).toEqual([`${ORG}/${C}/${P1}.jpg`, `${ORG}/${C}/${P2}.jpg`, `${ORG}/${C}/66666666-6666-4666-8666-66666666666a.jpg`, `${ORG}/${C}/66666666-6666-4666-8666-66666666666b.jpg`]);
    expect(calls[0].notes).toEqual(["جديدة", "قديمة"]);
  });

  it("refuses photos of another contract, the client's folder or the measurement folder", async () => {
    const { draftReport } = await import("@/app/(app)/projects/actions");
    for (const p of [`${ORG}/${OTHER}/${P1}.jpg`, `${ORG}/${C}/client/${P1}.jpg`, `${ORG}/${C}/measure/${P1}.jpg`, `${OTHER}/${C}/${P1}.jpg`, `${ORG}/${C}/../x.jpg`]) {
      const r = await draftReport({ stage_id: S, photos: [p] });
      expect(r.ok, p).toBe(false);
    }
    expect(downloaded).toEqual([]);
  });

  it("«يظهر للعميل» off: the form's note and photos stay out of the client's report", async () => {
    const { draftReport } = await import("@/app/(app)/projects/actions");
    await draftReport({ stage_id: S, progress: 40, visible: false, note: "تسريب بسبب السبّاك", photos: [`${ORG}/${C}/${P1}.jpg`] });
    expect(calls[0].progress).toBe(40);
    expect(calls[0].notes).toEqual([]);
    expect(downloaded).toEqual([]);
  });

  it("drops a saved photo outside this project's staff folder", async () => {
    saved = [{ note: null, photos: [`${ORG}/${C}/measure/${P1}.jpg`, `${ORG}/${C}/client/${P1}.jpg`, `${ORG}/${C}/${P2}.jpg`] }];
    const { draftReport } = await import("@/app/(app)/projects/actions");
    await draftReport({ stage_id: S });
    expect(downloaded).toEqual([`${ORG}/${C}/${P2}.jpg`]);
  });

  it("without form values it keeps the saved stage (older pages / no change)", async () => {
    saved = [{ note: "ملاحظة محفوظة", photos: [] }];
    const { draftReport } = await import("@/app/(app)/projects/actions");
    await draftReport({ stage_id: S });
    expect(calls[0].progress).toBe(0);
    expect(calls[0].notes).toEqual(["ملاحظة محفوظة"]);
  });
});

describe("the brief tells the AI what it has", () => {
  it("states how many photos are attached and the note, and forbids saying none arrived", async () => {
    const { stageReportBrief, STAGE_REPORT_SYSTEM } = await vi.importActual<typeof import("@/lib/ai/stage-report")>("@/lib/ai/stage-report");
    const brief = stageReportBrief({ service: "دهانات داخلية", stage: "توريد المواد", progress: 50, notes: ["تم توريد المواد"], photoCount: 1 });
    expect(brief).toContain("50%");
    expect(brief).toContain("تم توريد المواد");
    expect(brief).toMatch(/صورة واحدة|1 صورة/);
    expect(STAGE_REPORT_SYSTEM).toMatch(/never (say|claim)/i);
    // materials delivered ≠ work under way: the next stage is a plan, said formally
    expect(STAGE_REPORT_SYSTEM).toMatch(/Report exactly what was done/);
    expect(STAGE_REPORT_SYSTEM).toContain("وفق الجدول الزمني المعتمد");
    // Owner, Dec 2026: short, a seasoned site engineer's voice — never a description of the photo.
    expect(STAGE_REPORT_SYSTEM).toMatch(/1–2 short sentences/);
    expect(STAGE_REPORT_SYSTEM).not.toMatch(/2–3/);
    expect(STAGE_REPORT_SYSTEM).toMatch(/never describe the photos/i);
    expect(STAGE_REPORT_SYSTEM).not.toMatch(/3–6/);
    // Owner, Dec 2026: the rest of an unfinished stage comes before the next one; no dates; varied opening; short stage name.
    expect(brief).toContain("المرحلة الحالية ما اكتملت");
    expect(stageReportBrief({ service: "دهان", stage: "التشطيب", next: null, progress: 100, notes: [], photoCount: 0 })).toContain("المرحلة الحالية مكتملة");
    expect(STAGE_REPORT_SYSTEM).toContain("وسيستكمل الفريق");
    expect(STAGE_REPORT_SYSTEM).toMatch(/Never give a date/);
    expect(STAGE_REPORT_SYSTEM).toMatch(/Vary the opening/);
    expect(STAGE_REPORT_SYSTEM).toMatch(/never add the service name/i);
    // Owner, Dec 2026: an unfinished stage never mentions the next one — only once the stage is complete.
    const half = stageReportBrief({ service: "جبس", stage: "توريد المواد", next: "تركيب الألواح", progress: 50, notes: [], photoCount: 0 });
    expect(half).not.toContain("تركيب الألواح");
    expect(stageReportBrief({ service: "جبس", stage: "توريد المواد", next: "تركيب الألواح", progress: 100, notes: [], photoCount: 0 })).toContain("المرحلة التالية في الخطة: تركيب الألواح");
    expect(STAGE_REPORT_SYSTEM).not.toMatch(/ثم يبدأ/);
    expect(STAGE_REPORT_SYSTEM).toMatch(/never mention the next stage/i);
  });
});
