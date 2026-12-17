import { beforeEach, describe, expect, it, vi } from "vitest";
import { riyadhToday } from "@/lib/site";

/**
 * Paying a subcontractor without a proof (reviews of Dec 2026): the dialog's key goes with the
 * payment, so «حفظ» pressed again after a lost answer finds the payment already made (one voucher,
 * one Qoyod job, one WhatsApp); a day after today is refused before anything is written.
 */
const KEY = "0b7d6b1e-4c1a-4a3c-9a55-1f2e3d4c5b6a";
const AGR = "7e0f3b1c-2d4a-4b5c-8d6e-9f0a1b2c3d4e";
let existing: Record<string, unknown> | null = null;
let insertError: { code?: string; message: string } | null = null;
const inserted: Record<string, unknown>[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/background", () => ({ runBackground: async () => undefined }));
vi.mock("@/lib/auth/session", () => ({ getSession: async () => ({ organization: { id: "org-1" } }), can: () => true }));
const chain = (result: unknown) => {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq"]) c[m] = () => c;
  c.maybeSingle = async () => result;
  return c;
};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      ...chain({ data: existing }),
      insert: async (row: Record<string, unknown>) => (inserted.push(row), { error: insertError }),
      // an update that matched nothing (the question already answered)
      update: () => {
        const u: Record<string, unknown> = {};
        u.eq = () => u;
        u.select = async () => ({ data: [], error: null });
        return u;
      },
    }),
  }),
}));

const pay = async (over: Record<string, unknown> = {}) => {
  const { addSubPayment } = await import("@/app/(app)/purchases/actions");
  return addSubPayment({ key: KEY, agreement_id: AGR, paid_on: riyadhToday(), amount: 2400, method: "cash", reference: null, note: null, ...over });
};

beforeEach(() => {
  existing = null;
  insertError = null;
  inserted.length = 0;
});

describe("addSubPayment", () => {
  it("records the payment with the dialog's key", async () => {
    expect(await pay()).toEqual({ ok: true, data: undefined });
    expect(inserted[0]).toMatchObject({ client_key: KEY, amount: 2400, organization_id: "org-1" });
    expect(inserted[0]).not.toHaveProperty("key");
  });

  it("sent again after a lost answer: the database refuses the same key, the payment already made counts as done", async () => {
    insertError = { code: "23505", message: 'duplicate key value violates unique constraint "subcontractor_payments_client_key"' };
    existing = { agreement_id: AGR, paid_on: riyadhToday(), amount: 2400, method: "cash" };
    expect(await pay()).toEqual({ ok: true, data: undefined });
  });

  it("any refusal (the cap counts the first try too): the same payment found by its key is done, never an error", async () => {
    insertError = { code: "22023", message: "more than the agreement" };
    existing = { agreement_id: AGR, paid_on: riyadhToday(), amount: 2400, method: "cash" };
    expect(await pay()).toEqual({ ok: true, data: undefined });
  });

  it("the key went with another payment (amount changed after a lost answer): said, never a second voucher", async () => {
    insertError = { code: "23505", message: 'duplicate key value violates unique constraint "subcontractor_payments_client_key"' };
    existing = { agreement_id: AGR, paid_on: riyadhToday(), amount: 2000, method: "cash" };
    expect(await pay()).toEqual({ ok: false, error: "payKeyChanged" });
  });

  it("a refusal for another reason is still a refusal", async () => {
    insertError = { code: "22023", message: "more than the agreement" };
    expect(await pay()).toEqual({ ok: false, error: "subPayOverAgreement" });
  });

  it("a day after today (Riyadh) is refused before anything is written", async () => {
    const tomorrow = new Date(Date.parse(`${riyadhToday()}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const r = await pay({ paid_on: tomorrow });
    expect(r).toMatchObject({ ok: false, error: "futureDate" });
    expect(inserted).toHaveLength(0);
  });
});

describe("addSubPayment after its voucher was cancelled", () => {
  it("«حفظ» again is told the voucher was cancelled, nothing recorded", async () => {
    insertError = { code: "22023", message: "payment cancelled" };
    expect(await pay()).toEqual({ ok: false, error: "subPayAlreadyCancelled" });
  });
});

describe("saveSubcontractor: his VAT number comes with its date (Munira, round 2)", () => {
  const base = { name: "مؤسسة الضريبة", phone: null, services: [], iban: null, notes: null, is_active: true };
  it("an empty date with a VAT number is refused on the date field, before anything is written", async () => {
    const { saveSubcontractor } = await import("@/app/(app)/purchases/actions");
    const r = await saveSubcontractor({ ...base, vat_number: "300000000000003", vat_since: "" });
    expect(r).toMatchObject({ ok: false, fieldErrors: { vat_since: "required" } });
    expect(inserted).toHaveLength(0);
  });
  it("an impossible day is refused", async () => {
    const { saveSubcontractor } = await import("@/app/(app)/purchases/actions");
    const r = await saveSubcontractor({ ...base, vat_number: "300000000000003", vat_since: "2026-02-30" });
    expect(r).toMatchObject({ ok: false });
    expect(inserted).toHaveLength(0);
  });
});

describe("answerAgreementVat: pressed twice (Munira, round 3)", () => {
  it("an agreement whose question was already answered says so, never «no access»", async () => {
    existing = { vat_review: false };
    const { answerAgreementVat } = await import("@/app/(app)/purchases/actions");
    expect(await answerAgreementVat({ id: AGR, price_includes_vat: true })).toMatchObject({ ok: false, error: "vatAnswered" });
  });
  it("an agreement he can't see is no access", async () => {
    existing = null;
    const { answerAgreementVat } = await import("@/app/(app)/purchases/actions");
    expect(await answerAgreementVat({ id: AGR, price_includes_vat: true })).toMatchObject({ ok: false, error: "noAccess" });
  });
});

describe("saveAgreement: a new lump sum for a registered subcontractor needs the VAT choice (Abdulaziz's match)", () => {
  it("refused without it, before anything is written", async () => {
    existing = { vat_number: "300000000000003" };
    const { saveAgreement } = await import("@/app/(app)/purchases/actions");
    const r = await saveAgreement({ subcontractor_id: AGR, contract_id: AGR, scope: "أسقف", basis: "lump", rate: 8000, quantity_m2: null, schedule: "weekly", status: "active", auto_progress: false });
    expect(r).toMatchObject({ ok: false, error: "vatChoiceNeeded" });
    expect(inserted).toHaveLength(0);
  });
  it("a subcontractor without a VAT number isn't asked", async () => {
    existing = { vat_number: null };
    const { saveAgreement } = await import("@/app/(app)/purchases/actions");
    await saveAgreement({ subcontractor_id: AGR, contract_id: AGR, scope: "أسقف", basis: "lump", rate: 8000, quantity_m2: null, schedule: "weekly", status: "active", auto_progress: false });
    expect(inserted).toHaveLength(1);
  });
});
