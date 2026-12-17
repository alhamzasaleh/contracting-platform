import { describe, expect, it, vi } from "vitest";
import { hrefs, render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/**
 * A VAT-registered subcontractor's repair deductions with our tax invoice (piece 4هـ-3, Abdulaziz's sheet rule 9):
 * his page and his statement say our invoice and our VAT in the line's text; his copy opens from his own link; our
 * VAT never enters his VAT column; never the request number nor who repaired.
 */
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[\u2060\u200e\u200f\u2066-\u2069]/g, "").replace(/\s+/g, " ");

describe("our invoice on his page and statement", () => {
  it("his page: the line names our invoice and its VAT, opening from his link; the cancelled one its credit note", async () => {
    const { SubPortalView } = await import("@/components/subcontractors/sub-portal");
    const { SAMPLE_SUB_PAGE_INVOICE } = await import("@/app/dev/preview/sample-subs");
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_INVOICE} logoUrl={null} token="previewtoken0001" />);
    const t = plain(html);
    expect(t).toContain("فاتورتنا INV-2026-008");
    expect(t).toContain("ضريبة فاتورتنا 45.00");
    expect(t).toContain("إشعار دائن CN-2026-002");
    const links = hrefs(html);
    expect(links).toContain("/s/SC-2026-009/previewtoken0001/invoice/INV-2026-008");
    expect(links).toContain("/s/SC-2026-009/previewtoken0001/invoice/CN-2026-002");
    expect(t).not.toMatch(/MR-\d/);
  });

  it("his maintenance card says what was taken: the repair cost, our VAT and our invoice — never 345 as the repair (Sara)", async () => {
    const { SubPortalView } = await import("@/components/subcontractors/sub-portal");
    const { SAMPLE_SUB_PAGE_INVOICE } = await import("@/app/dev/preview/sample-subs");
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_INVOICE} logoUrl={null} token="previewtoken0001" />);
    const card = plain(/data-testid="sub-maint-taken"[\s\S]*?<\/p>/.exec(html)?.[0] ?? "");
    expect(card).toMatch(/انخصم من مستحقك 345\.00 ر\.س\.? \(تكلفة الإصلاح 300\.00 \+ ضريبة 45\.00\)/);
    expect(card).toContain("فاتورتنا INV-2026-008");
    expect(html).toMatch(/href="\/s\/SC-2026-009\/previewtoken0001\/invoice\/INV-2026-008"[^>]*data-testid="sub-maint-invoice"/);
  });

  it("stage B: the offset on his card — no voucher number, his VAT, his invoice awaited with «إضافة رقم فاتورته»; on his page the figures to write", async () => {
    const { SubcontractorsView } = await import("@/components/purchases/sub-petty-views");
    const { SubPortalView } = await import("@/components/subcontractors/sub-portal");
    const { SAMPLE_SUB_LIST, SAMPLE_SUB_PAGE_INVOICE, withBackchargeTax } = await import("@/app/dev/preview/sample-subs");
    const data = withBackchargeTax(SAMPLE_SUB_LIST, true);
    const sub = data.subs.find((x) => x.number === "SC-2026-009")!;
    const card = render(<SubcontractorsView single data={{ ...data, canPay: true, canSeeVouchers: true, subs: [sub], agreements: data.agreements.filter((g) => g.subcontractor_id === sub.id) }} actions={{ setInvoice: async () => ({ ok: true as const }) } as never} />);
    const line = plain(/data-testid="offset-line"[\s\S]*?<\/li>/.exec(card)?.[0] ?? "");
    // under the deduction, no money of its own: which of his work it settled and HIS VAT on it (Sara)
    expect(line).toContain("سُوّي بالمقاصة من شغله هنا 345.00");
    expect(line).toContain("ضريبة شغله 45.00");
    expect(line).toContain("بدون فاتورة ضريبية");
    expect(line).not.toMatch(/SP-\d/);
    expect(card).toMatch(/data-testid="offset-no-invoice"[\s\S]*?data-testid="add-invoice"/);
    const page = render(<SubPortalView data={SAMPLE_SUB_PAGE_INVOICE} logoUrl={null} token="previewtoken0001" />);
    const write = plain(/data-testid="sub-invoice-write-offset"[\s\S]*?<\/dl>/.exec(page)?.[0] ?? "");
    // his WORK settled by offset — never our invoice's number nor wording (Sara)
    expect(write).toContain("انسدّد بالمقاصة");
    expect(write).not.toContain("فاتورتنا");
    expect(write).toContain("300.00");
    expect(write).toContain("45.00");
  });

  it("the statement: our invoice and VAT in the text, not in his VAT column", async () => {
    const { SubStatementDocument } = await import("@/components/subcontractors/documents");
    const { SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX } = await import("@/app/dev/preview/sample-subs");
    const html = render(<SubStatementDocument data={SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX} org={{ name: "مؤسسة لاست كوت", legal_name: null }} />);
    const t = plain(html);
    expect(html).toContain("statement-backcharge-invoice");
    expect(t).toContain("فاتورتنا INV-2026-008");
    expect(t).toContain("ضريبة فاتورتنا 45.00");
    // his VAT column carries his own work's VAT only, never our deduction's
    const work = SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX.statement.rows.filter((r) => r.kind === "work").reduce((s, r) => s + (r.vat ?? 0), 0);
    expect(SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX.statement.totals.earnedVat).toBeCloseTo(work, 2);
  });
});
