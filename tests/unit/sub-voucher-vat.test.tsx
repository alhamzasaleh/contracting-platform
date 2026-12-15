import { describe, expect, it, vi } from "vitest";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SubVoucherDocument } from "@/components/subcontractors/documents";
import { SAMPLE_SUB_LIST, SAMPLE_SUB_VOUCHER, SAMPLE_SUB_VOUCHER_VAT } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** Each voucher's VAT and his tax invoice number (piece 2b, Dec 2026). */
const plain = (html: string) => html.replace(/[⁠‏]/g, "");
const ORG = { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", city: "الرياض", signatory_name: null, signatory_title: null, logoUrl: null };

describe("a registered subcontractor's voucher", () => {
  it("prints the amount before VAT, the VAT, his VAT number and his tax invoice number", () => {
    const html = plain(render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER_VAT} />));
    expect(html).toContain('data-testid="voucher-vat"');
    expect(html).toContain("المبلغ قبل الضريبة");
    expect(html).toContain("2,413.04");
    expect(html).toContain("361.96");
    expect(html).toContain("310123456700003");
    expect(html).toContain("INV-2026-118");
  });
  it("a voucher without VAT prints neither the split nor his VAT number", () => {
    const html = render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER} />);
    expect(html).not.toContain('data-testid="voucher-vat"');
    expect(html).not.toContain("رقم فاتورته الضريبية");
  });
});

describe("the payment line on his card", () => {
  const page = (number: string) => {
    const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === number)!;
    return plain(render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) }} />));
  };
  it("says the VAT within it and his invoice number", () => {
    const html = page("SC-2026-003");
    expect(html).toMatch(/data-testid="pay-vat"[^>]*>منها ضريبة 361\.96[\s\u00a0]ر\.س\.? · فاتورته \u2066?INV-2026-118/);
  });
  it("a payment carrying no VAT says nothing", () => {
    expect(page("SC-2026-001")).not.toContain('data-testid="pay-vat"');
  });
});
