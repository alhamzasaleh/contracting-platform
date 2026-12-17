import { describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => "/invoices", useSearchParams: () => new URLSearchParams() }));

/**
 * Our tax invoice to a VAT-registered subcontractor for a repair he declined (piece 4هـ-3, Abdulaziz's sheet rules 5
 * and 9): settled by deduction from his dues — no paid / remaining, no bank — the buyer's VAT number and address on
 * it; in /invoices under its own chip, never in the clients' figures.
 */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[\u2060\u200e\u200f\u2066-\u2069]/g, "").replace(/\s+/g, " ");

describe("our invoice to a subcontractor", () => {
  it("is settled by offset: no paid / remaining, no bank, his VAT number and address", async () => {
    const { InvoiceDocument } = await import("@/components/finance/invoice-document");
    const { SAMPLE_SUB_INVOICE } = await import("@/app/dev/preview/sample-invoices");
    const bank = { bank_name: "الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519" };
    const html = render(<InvoiceDocument data={SAMPLE_SUB_INVOICE} bank={bank} />);
    const t = text(html);
    expect(t).toContain("تُسدَّد بالخصم من مستحقاتكم لدى المؤسسة (مقاصة)");
    expect(t).toContain("المشتري");
    expect(t).toContain("الرقم الضريبي 300987654300003");
    expect(t).toContain("طريق الملك عبدالعزيز، حي الربوة");
    expect(t).not.toContain("المتبقي");
    expect(t).not.toContain("المدفوع");
    expect(t).not.toContain("تاريخ الاستحقاق");
    expect(html).not.toContain("invoice-bank");
    expect(t).toContain("345.00");
    expect(t).toContain("45.00");
  });

  it("a client's invoice keeps its paid / remaining and the bank", async () => {
    const { InvoiceDocument } = await import("@/components/finance/invoice-document");
    const { SAMPLE_INVOICES } = await import("@/app/dev/preview/sample-invoices");
    const bank = { bank_name: "الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519" };
    const html = render(<InvoiceDocument data={SAMPLE_INVOICES.invoices[0]} bank={bank} />);
    expect(text(html)).toContain("المتبقي");
    expect(html).toContain("invoice-bank");
    expect(html).not.toContain("invoice-offset");
  });

  it("/invoices: its own chip and badge, never in the clients' figures", async () => {
    const { InvoicesView } = await import("@/components/finance/invoices-view");
    const { SAMPLE_INVOICES } = await import("@/app/dev/preview/sample-invoices");
    const clients = { ...SAMPLE_INVOICES, invoices: SAMPLE_INVOICES.invoices.filter((i) => i.party !== "subcontractor") };
    const kpis = (html: string) => text(html).split("الكل")[0];
    const withSub = render(<InvoicesView data={SAMPLE_INVOICES} today="2026-11-23" />);
    const without = render(<InvoicesView data={clients} today="2026-11-23" />);
    // the billed / received / outstanding / overdue cards are the same with or without it
    expect(kpis(withSub)).toBe(kpis(without));
    expect(text(withSub)).toContain("مقاولو الباطن");
    expect(text(without)).not.toContain("مقاولو الباطن");
    // the default «open» view lists clients' invoices only
    expect(withSub).not.toContain("INV-2026-031");
  });
});
