import { beforeEach, describe, expect, it, vi } from "vitest";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SAMPLE_SUB_LIST } from "@/app/dev/preview/sample-subs";
import ar from "../../messages/ar.json";
import { render } from "./helpers/render";

/**
 * His tax invoice's file on a voucher (Saleh, 17 Dec 2026: «هل في مكان ارفع فيه صورة الفاتوره الضريبيه
 * بعد ما ادفع؟» → «اي اضيفهم») and the field's name (he read «رقم فاتورته الضريبية» as asking for the
 * subcontractor's VAT number).
 */
const PAY = "9a9a9a9a-1111-4222-8333-444455556666";
const AGR = "7e0f3b1c-2d4a-4b5c-8d6e-9f0a1b2c3d4e";
const CON = "c0c0c0c0-1111-4222-8333-444455556666";
let payment: Record<string, unknown> | null = { id: PAY, agreement_id: AGR };
let keptRow: Record<string, unknown> | null = null;
let rpcResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };
const rpcCalls: unknown[] = [];
const removed: string[][] = [];
const uploaded: string[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/background", () => ({ runBackground: async () => undefined }));
vi.mock("@/lib/auth/session", () => ({ getSession: async () => ({ organization: { id: "org-1" } }), can: () => true }));
vi.mock("@/lib/transfer-file", () => ({
  transferFile: async () => ({ ok: true, bytes: new Uint8Array([1]), type: "application/pdf", hash: "h" }),
  transferFileExt: () => "pdf",
}));
const chain = (result: () => unknown) => {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq"]) c[m] = () => c;
  c.maybeSingle = async () => result();
  return c;
};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => chain(() => ({ data: t === "subcontractor_payments" ? payment : t === "subcontractor_invoice_files" ? keptRow : { contract_id: CON }, error: null })),
    storage: { from: () => ({ upload: async (p: string) => (uploaded.push(p), { error: null }), remove: async (p: string[]) => (removed.push(p), { error: null }) }) },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async (_n: string, args: unknown) => (rpcCalls.push(args), rpcResult) }),
}));

const send = async (fields: Record<string, string | Blob>) => {
  const { setSubInvoiceFile } = await import("@/app/(app)/purchases/actions");
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return setSubInvoiceFile(fd);
};

beforeEach(() => {
  payment = { id: PAY, agreement_id: AGR };
  keptRow = null;
  rpcResult = { data: null, error: null };
  rpcCalls.length = 0;
  removed.length = 0;
  uploaded.length = 0;
});

describe("setSubInvoiceFile", () => {
  it("uploads under the agreement's project and names it on the voucher", async () => {
    expect((await send({ id: PAY, file: new Blob(["%PDF-"]) })).ok).toBe(true);
    expect(uploaded[0]).toMatch(new RegExp(`^org-1/${CON}/subinv-[0-9a-f-]{36}\\.pdf$`));
    expect(rpcCalls).toEqual([{ p_payment: PAY, p_path: uploaded[0], p_type: "application/pdf" }]);
    expect(removed).toHaveLength(0);
  });

  it("right after paying: the voucher is found by the dialog's key", async () => {
    expect((await send({ key: PAY, file: new Blob(["%PDF-"]) })).ok).toBe(true);
    expect(rpcCalls).toHaveLength(1);
  });

  it("a replaced file is removed; a refused one too (never left unused)", async () => {
    rpcResult = { data: "org-1/x/subinv-old.jpg", error: null };
    await send({ id: PAY, file: new Blob(["%PDF-"]) });
    expect(removed).toEqual([["org-1/x/subinv-old.jpg"]]);
    removed.length = 0;
    rpcResult = { data: null, error: { message: "not allowed" } };
    expect(await send({ id: PAY, file: new Blob(["%PDF-"]) })).toMatchObject({ ok: false, error: "noAccess" });
    expect(removed).toEqual([[uploaded.at(-1)]]);
  });

  it("an answer lost after the database kept it: the file stays, nothing said", async () => {
    rpcResult = { data: null, error: { message: "fetch failed" } };
    keptRow = { path: "x" };
    expect((await send({ id: PAY, file: new Blob(["%PDF-"]) })).ok).toBe(true);
    expect(removed).toHaveLength(0);
  });

  it("no file = remove it", async () => {
    rpcResult = { data: "org-1/x/subinv-old.jpg", error: null };
    expect((await send({ id: PAY })).ok).toBe(true);
    expect(rpcCalls).toEqual([{ p_payment: PAY, p_path: null, p_type: null }]);
    expect(uploaded).toHaveLength(0);
    expect(removed).toEqual([["org-1/x/subinv-old.jpg"]]);
  });

  it("a cancelled voucher: said, nothing uploaded", async () => {
    payment = null;
    expect(await send({ id: PAY, file: new Blob(["%PDF-"]) })).toMatchObject({ ok: false, error: "subPayAlreadyCancelled" });
    expect(uploaded).toHaveLength(0);
  });
});

describe("on the card", () => {
  const sub = SAMPLE_SUB_LIST.subs.find((x) => x.number === "SC-2026-003")!;
  const agreements = (file: boolean) =>
    SAMPLE_SUB_LIST.agreements
      .filter((g) => g.subcontractor_id === sub.id)
      .map((g) => ({ ...g, payments: g.payments.map((p) => (p.invoice_number ? { ...p, invoice_file: file } : p)) }));
  const page = (file: boolean, attach = true) =>
    render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: agreements(file) }} actions={{ setInvoice: async () => ({ ok: true as const }), ...(attach ? { setInvoiceFile: async () => ({ ok: true as const }) } : {}) } as never} />);

  it("a voucher with his invoice offers «إرفاق فاتورته»", () => {
    const html = page(false);
    expect(html).toContain('data-testid="attach-invoice-file"');
    expect(html).toContain("إرفاق فاتورته");
    expect(html).not.toContain('data-testid="sub-invoice-file"');
  });

  it("an attached file opens from the line", () => {
    const html = page(true);
    const id = agreements(true).flatMap((g) => g.payments).find((p) => p.invoice_number)!.id;
    expect(html).toContain(`href="/api/sub-payments/${id}/invoice"`);
    expect(html).toContain('data-testid="sub-invoice-file"');
    expect(html).not.toContain('data-testid="attach-invoice-file"');
  });

  it("without the action (no finance.manage): no attach button", () => {
    expect(page(false, false)).not.toContain('data-testid="attach-invoice-file"');
  });
});

describe("the field's name says whose invoice", () => {
  it("never reads as his VAT number", () => {
    expect(ar.subs.invoiceNumber).toBe("رقم فاتورة المقاول على هذه الدفعة");
    expect(ar.subs.addInvoice).toBe("إضافة رقم فاتورة المقاول");
    expect(ar.subs.editInvoice).toBe("تعديل رقم فاتورة المقاول");
    // an offset isn't a payment (Munira)
    expect(ar.subs.invoiceNumberOffset).toBe("رقم فاتورة المقاول على هذه التسوية");
  });
});
