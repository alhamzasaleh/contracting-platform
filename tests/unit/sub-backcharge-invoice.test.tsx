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
    expect(t).toContain("فاتورتنا INV-2026-031");
    expect(t).toContain("منها ضريبة 45.00");
    expect(t).toContain("إشعار دائن CN-2026-004");
    const links = hrefs(html);
    expect(links).toContain("/s/SC-2026-009/previewtoken0001/invoice/INV-2026-031");
    expect(links).toContain("/s/SC-2026-009/previewtoken0001/invoice/CN-2026-004");
    expect(t).not.toMatch(/MR-\d/);
  });

  it("the statement: our invoice and VAT in the text, not in his VAT column", async () => {
    const { SubStatementDocument } = await import("@/components/subcontractors/documents");
    const { SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX } = await import("@/app/dev/preview/sample-subs");
    const html = render(<SubStatementDocument data={SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX} org={{ name: "مؤسسة لاست كوت", legal_name: null }} />);
    const t = plain(html);
    expect(html).toContain("statement-backcharge-invoice");
    expect(t).toContain("فاتورتنا INV-2026-031");
    expect(t).toContain("منها ضريبة 45.00");
    expect(SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX.statement.totals.paidVat + SAMPLE_SUB_STATEMENT_BACKCHARGE_TAX.statement.totals.earnedVat).toBe(0);
  });
});
