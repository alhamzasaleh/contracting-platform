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

describe("the additional-works document (its own separate payment)", () => {
  it("names the account to transfer to, the IBAN direction-isolated", async () => {
    const { AddendumDocument } = await import("@/components/contracts/addendum-document");
    const data = {
      org: { name: "لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: null, vat_number: null, logoUrl: null, ...bank },
      client: { name: "أبو محمد" },
      contract: { number: "C-2026-004" },
      addendum: { number: "AD-2026-001", title: "سقف", description: "x", amount: 1000, vat_percent: 0, vat: 0, total: 1000, extra_days: 2, status: "sent" as const, accepted_at: null, accepted_name: null, accepted_signature: null, created_at: "2026-11-20T10:00:00Z" },
    };
    const html = render(<AddendumDocument data={data as never} />);
    expect(html).toContain("⁦SA03 8000 0000 6080 1016 7519⁩");
    const without = render(<AddendumDocument data={{ ...data, org: { ...data.org, bank_iban: null } } as never} />);
    expect(without).not.toContain("SA03");
  });
});

describe("the contract's IBAN", () => {
  it("is direction-isolated inside the Arabic sentence", () => {
    const html = render(<ContractTerms data={data} org={{ ...org, ...bank }} client={client} />);
    expect(html).toContain("⁦SA03 8000 0000 6080 1016 7519⁩");
  });
});

describe("the IBAN QR on documents (owner, Nov 2026: the IBAN itself, no link — works with any bank)", () => {
  it("encodes exactly the IBAN, nothing else", async () => {
    const { ibanQrPath } = await import("@/components/documents/iban-qr");
    const QRCode = (await import("qrcode")).default;
    const expected = QRCode.create("SA0380000000608010167519", { errorCorrectionLevel: "M" }).modules;
    const { size, path } = ibanQrPath("SA0380000000608010167519");
    expect(size).toBe(expected.size);
    // one 1×1 square per dark module
    const dark = Array.from(expected.data as Uint8Array).filter(Boolean).length;
    expect(path.split("M").length - 1).toBe(dark);
  });
  it("sits next to the account in the contract, the invoice and the additional-works document", async () => {
    expect(render(<ContractTerms data={data} org={{ ...org, ...bank }} client={client} />)).toContain('data-testid="iban-qr"');
    const { InvoiceDocument } = await import("@/components/finance/invoice-document");
    const { SAMPLE_INVOICES } = await import("@/app/dev/preview/sample-invoices");
    const inv = { ...SAMPLE_INVOICES.invoices[1], total: 1000, paid: 0, credited: 0 };
    expect(render(<InvoiceDocument data={inv} bank={bank} />)).toContain('data-testid="iban-qr"');
    expect(render(<ContractTerms data={data} org={org} client={client} />)).not.toContain('data-testid="iban-qr"');
  });
});

describe("the QR on the additional-works document", () => {
  it("shows with the account, not without", async () => {
    const { AddendumDocument } = await import("@/components/contracts/addendum-document");
    const base = {
      org: { name: "لاست كوت", legal_name: null, cr_number: null, vat_number: null, logoUrl: null, ...bank },
      client: { name: "أبو محمد" },
      contract: { number: "C-2026-004" },
      addendum: { number: "AD-2026-001", title: "سقف", description: "x", amount: 1000, vat_percent: 0, vat: 0, total: 1000, extra_days: 2, status: "sent" as const, accepted_at: null, accepted_name: null, accepted_signature: null, created_at: "2026-11-20T10:00:00Z" },
    };
    expect(render(<AddendumDocument data={base as never} />)).toContain('data-testid="iban-qr"');
    expect(render(<AddendumDocument data={{ ...base, org: { ...base.org, bank_iban: null } } as never} />)).not.toContain('data-testid="iban-qr"');
  });
});
