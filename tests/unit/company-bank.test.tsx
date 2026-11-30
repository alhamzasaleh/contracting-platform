import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/" }));
import { ContractTerms } from "@/components/contracts/contract-terms";
import { render } from "./helpers/render";

/**
 * The company's bank account (owner, Nov 2026): the contract's payments clause names it; the quote
 * never does. Kept apart from the clause text the owner may rewrite, so an override never drops it.
 */
const data = {
  number: "C-2026-001", date: "2026-11-20", service: "gypsum" as const, project_type: "full" as const, start_date: "2026-12-01",
  duration_days: 10, warranty_months: 6, total: 1000, notes: null, method: "unit" as const, quoteNumber: "Q-2026-001", view: null,
  payments: [{ seq: 1, label: "عند التوقيع", percent: 100, amount: 1000 }],
};
const org = { name: "لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: null, vat_number: null, phone: null, city: "الرياض" };
const bank = { bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519" };
const client = { name: "عبدالله", phone: null, city: "الرياض" };

describe("the contract's payments clause", () => {
  it("names the bank, the holder and the IBAN in groups of four", () => {
    const html = render(<ContractTerms data={data} org={{ ...org, ...bank }} client={client} />);
    expect(html).toContain("مصرف الراجحي");
    expect(html).toContain("SA03 8000 0000 6080 1016 7519");
    expect(html).toContain("لا يُعتدّ بأي تحويل إلى حساب آخر");
  });
  it("still names it when the owner rewrote the clause's text", () => {
    const html = render(<ContractTerms data={data} org={{ ...org, ...bank }} client={client} terms={{ overrides: { payments: { body: "نص الدفعات المعدل" } } }} />);
    expect(html).toContain("SA03 8000 0000 6080 1016 7519");
  });
  it("says nothing about an account when none is saved", () => {
    const html = render(<ContractTerms data={data} org={org} client={client} />);
    expect(html).not.toContain("آيبان");
  });
});

describe("the quote never shows the account", () => {
  it("even when the company has one", async () => {
    const { QuoteDocument } = await import("@/components/quotes/quote-document");
    const { SAMPLE_QUOTE } = await import("@/app/dev/preview/sample-quotes");
    const html = render(
      <QuoteDocument org={{ name: "لاست كوت", ...bank } as never} number="Q-2026-008" version={1} date="2026-11-22" validUntil={null} view={SAMPLE_QUOTE.current!.clientView} notes={null} warrantyMonths={6} client={client} />,
    );
    expect(html).not.toContain("SA03");
  });
});

describe("the invoice", () => {
  it("shows where to transfer while something is left to pay; not once paid, and never on a credit note", async () => {
    const { InvoiceDocument } = await import("@/components/finance/invoice-document");
    const { SAMPLE_INVOICES } = await import("@/app/dev/preview/sample-invoices");
    const inv = SAMPLE_INVOICES.invoices[1];
    const unpaid = { ...inv, total: 1000, paid: 0, credited: 0 };
    expect(render(<InvoiceDocument data={unpaid} bank={bank} />)).toContain("SA03 8000 0000 6080 1016 7519");
    expect(render(<InvoiceDocument data={{ ...unpaid, paid: 1000 }} bank={bank} />)).not.toContain("SA03");
    expect(render(<InvoiceDocument data={unpaid} bank={bank} credit={{ invoice: "INV-2026-001" }} />)).not.toContain("SA03");
    expect(render(<InvoiceDocument data={unpaid} />)).not.toContain("SA03");
  });
});
