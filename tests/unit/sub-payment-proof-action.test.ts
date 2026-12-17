import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Paying a subcontractor with the bank's proof (owner, Dec 2026): the dialog's key names the file, so
 * sending again after a lost answer finds the payment already made — never a second payment, and the
 * recorded payment's file is never removed.
 */
const KEY = "0b7d6b1e-4c1a-4a3c-9a55-1f2e3d4c5b6a";
const AGR = "7e0f3b1c-2d4a-4b5c-8d6e-9f0a1b2c3d4e";
const CON = "c0c0c0c0-1111-4222-8333-444455556666";
let uploadError: { message: string } | null = null;
let existing: Record<string, unknown> | null = null;
let insertError: { code?: string; message: string } | null = null;
const inserted: unknown[] = [];
const removed: string[][] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/background", () => ({ runBackground: async () => undefined }));
vi.mock("@/lib/auth/session", () => ({ getSession: async () => ({ organization: { id: "org-1" } }), can: () => true }));
vi.mock("@/lib/transfer-file", () => ({
  transferFile: async () => ({ ok: true, bytes: new Uint8Array([1]), type: "application/pdf", hash: "h" }),
  transferFileExt: () => "pdf",
}));
const chain = (result: unknown) => {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq"]) c[m] = () => c;
  c.maybeSingle = async () => result;
  return c;
};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => chain({ data: { contract_id: CON } }),
    storage: { from: () => ({ upload: async () => ({ error: uploadError }), remove: async (p: string[]) => (removed.push(p), { error: null }) }) },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ ...chain({ data: existing }), insert: async (row: unknown) => (inserted.push(row), { error: insertError }) }),
  }),
}));

const send = async () => {
  const { addSubPaymentProof } = await import("@/app/(app)/purchases/actions");
  const fd = new FormData();
  fd.set("key", KEY);
  fd.set("agreement_id", AGR);
  fd.set("paid_on", "2026-12-01");
  fd.set("amount", "500");
  fd.set("reference", "FT-1");
  fd.set("file", new Blob(["%PDF-"]));
  return addSubPaymentProof(fd);
};

beforeEach(() => {
  uploadError = null;
  existing = null;
  insertError = null;
  inserted.length = 0;
  removed.length = 0;
});

describe("addSubPaymentProof", () => {
  it("names the file by the dialog's key, under the agreement's project", async () => {
    expect(await send()).toEqual({ ok: true, data: undefined });
    expect(inserted).toEqual([expect.objectContaining({ proof_path: `org-1/${CON}/sub-${KEY}.pdf`, method: "transfer", amount: 500 })]);
    expect(inserted[0]).not.toHaveProperty("key");
  });

  it("sending again after the payment was made records nothing more", async () => {
    uploadError = { message: "The resource already exists" };
    existing = { id: "p1", agreement_id: AGR, paid_on: "2026-12-01", amount: 500, method: "transfer" };
    expect((await send()).ok).toBe(true);
    expect(inserted).toHaveLength(0);
    expect(removed).toHaveLength(0);
  });

  it("a try that stopped after the upload but before paying pays now", async () => {
    uploadError = { message: "The resource already exists" };
    expect((await send()).ok).toBe(true);
    expect(inserted).toHaveLength(1);
  });

  it("never removes the file of a payment already recorded; removes it when the database refused a new one", async () => {
    insertError = { code: "22023", message: "invalid proof file" };
    existing = { id: "p1", agreement_id: AGR, paid_on: "2026-12-01", amount: 500, method: "transfer" };
    expect((await send()).ok).toBe(true);
    expect(removed).toHaveLength(0);
    // the file is another amount's proof: said, and never removed
    existing = { id: "p1", agreement_id: AGR, paid_on: "2026-12-01", amount: 400, method: "transfer" };
    expect(await send()).toEqual({ ok: false, error: "payKeyChanged" });
    expect(removed).toHaveLength(0);
    existing = null;
    expect((await send()).ok).toBe(false);
    expect(removed).toEqual([[`org-1/${CON}/sub-${KEY}.pdf`]]);
  });

  it("refuses without the dialog's key", async () => {
    const { addSubPaymentProof } = await import("@/app/(app)/purchases/actions");
    const fd = new FormData();
    fd.set("agreement_id", AGR);
    fd.set("paid_on", "2026-12-01");
    fd.set("amount", "500");
    expect((await addSubPaymentProof(fd)).ok).toBe(false);
  });
});

describe("addSubPaymentProof: the same file, another amount (Abdulaziz's match, Dec 2026)", () => {
  it("the dialog's file went with 400 and is sent again with 500: said, never «done» for a payment it didn't make", async () => {
    uploadError = { message: "The resource already exists" };
    existing = { id: "p1", agreement_id: AGR, paid_on: "2026-12-01", amount: 400, method: "transfer" };
    expect(await send()).toEqual({ ok: false, error: "payKeyChanged" });
    expect(inserted).toHaveLength(0);
    expect(removed).toHaveLength(0);
  });
});
