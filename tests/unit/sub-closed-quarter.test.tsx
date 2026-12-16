import { describe, expect, it, vi } from "vitest";

/**
 * Piece 2c-1: a voucher a closed VAT quarter covers can't be cancelled nor have his invoice changed until
 * the quarter is reopened — the database's refusal reaches the screen as its own message.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => undefined }));
vi.mock("@/lib/background", () => ({ runBackground: async () => undefined }));
vi.mock("@/lib/auth/session", () => ({ getSession: async () => ({ organization: { id: "org-1" }, role: "owner" }), can: () => true }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async () => ({ error: { code: "55000", message: "voucher in a closed quarter" } }) }),
}));
const ID = "7e0f3b1c-2d4a-4b5c-8d6e-9f0a1b2c3d4e";

describe("a voucher in a closed VAT quarter", () => {
  it("cancelling it says to reopen the quarter first", async () => {
    const { cancelSubPayment } = await import("@/app/(app)/purchases/actions");
    expect(await cancelSubPayment({ id: ID, reason: "مبلغ خطأ" })).toEqual({ ok: false, error: "subPayClosedQuarter" });
  });
  it("changing his invoice says the same", async () => {
    const { setSubInvoice } = await import("@/app/(app)/purchases/actions");
    expect(await setSubInvoice({ id: ID, number: "INV-779", vat: 850 })).toEqual({ ok: false, error: "subPayClosedQuarter" });
  });
  it("the message exists in both languages", async () => {
    const ar = (await import("../../messages/ar.json")).default as { errors: Record<string, string> };
    const en = (await import("../../messages/en.json")).default as { errors: Record<string, string> };
    expect(ar.errors.subPayClosedQuarter).toMatch(/مقفل/);
    expect(en.errors.subPayClosedQuarter).toMatch(/closed/);
  });
});

describe("his card says a voucher is in a closed VAT quarter", () => {
  it("the line says it; no «تعديل رقم فاتورته» in its menu", async () => {
    vi.doMock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
    const React = await import("react");
    const { SubcontractorsView } = await import("@/components/purchases/sub-petty-views");
    const { SAMPLE_SUB_LIST } = await import("@/app/dev/preview/sample-subs");
    const { render } = await import("./helpers/render");
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.number === "SC-2026-003")!;
    const agreements = SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id).map((g) => ({ ...g, payments: g.payments.map((p) => ({ ...p, closedQuarter: "2026-10-01" })) }));
    const html = render(React.createElement(SubcontractorsView, { single: true, data: { ...SAMPLE_SUB_LIST, canPay: true, canCancel: true, canSeeVouchers: true, subs: [sub], agreements }, actions: { setInvoice: async () => ({ ok: true as const }), cancelPayment: async () => ({ ok: true as const }) } as never }));
    expect(html).toContain('data-testid="pay-closed-quarter"');
    expect(html).toContain("ضمن الربع 4، 2026 في ضريبة المشتريات (مقفل)");
    // «راجع فاتورته» stays said, but no way to change it while the quarter is closed (Sara)
    expect(html).toContain('data-testid="pay-invoice-review"');
    expect(html).not.toContain("راجع الضريبة");
    expect(html).toContain('data-testid="pay-closed-quarter-link"');
  });
});
