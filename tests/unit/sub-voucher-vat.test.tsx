import { describe, expect, it, vi } from "vitest";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SubVoucherDocument } from "@/components/subcontractors/documents";
import { SAMPLE_SUB_LIST, SAMPLE_SUB_VOUCHER, SAMPLE_SUB_VOUCHER_PART, SAMPLE_SUB_VOUCHER_VAT } from "@/app/dev/preview/sample-subs";
import { invoiceText, invoiceTwin, voucherVat } from "@/lib/subcontractors";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** Each voucher's VAT and his tax invoice number (piece 2b, Dec 2026). */
const plain = (html: string) => html.replace(/[⁠‏]/g, "");
const ORG = { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", city: "الرياض", signatory_name: null, signatory_title: null, logoUrl: null };

describe("a registered subcontractor's voucher", () => {
  it("prints the amount before VAT, the VAT, his VAT number and his tax invoice number", () => {
    const html = plain(render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER_VAT} />));
    expect(html).toContain('data-testid="voucher-vat"');
    // the accounting wording (Sara): the amount says it includes VAT, the rate when all of it is taxable
    expect(html).toContain("المبلغ (شامل ضريبة القيمة المضافة)");
    expect(html).toContain("المبلغ (قبل الضريبة)");
    expect(html).toContain("ضريبة القيمة المضافة 15%");
    expect(html).toContain("الرقم الضريبي للمقاول");
    expect(html).toContain("رقم فاتورة المقاول الضريبية");
    expect(html).toContain("2,413.04");
    expect(html).toContain("361.96");
    expect(html).toContain("310123456700003");
    expect(html).toContain("F-4471");
  });
  it("part of it taxable: what isn't taxable, the taxable part before VAT and the VAT, adding up (Sara)", () => {
    const html = plain(render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER_PART} />));
    expect(html).toContain("غير خاضع للضريبة");
    expect(html).toContain("2,000.00");
    expect(html).toContain("الخاضع للضريبة (قبل الضريبة)");
    expect(html).toContain("869.57");
    expect(html).toContain("130.43");
  });
  it("before his tax invoice arrives, the VAT is marked «تقديرية» (Saleh, Dec 2026, Abdulaziz Q3)", () => {
    const html = plain(render(<SubVoucherDocument org={ORG} data={{ ...SAMPLE_SUB_VOUCHER_VAT, voucher: { ...SAMPLE_SUB_VOUCHER_VAT.voucher, invoice_number: null } }} />));
    expect(html).toContain("ضريبة القيمة المضافة 15% (تقديرية)");
    expect(html).toContain("تقديرية حتى تصل فاتورة المقاول الضريبية");
    const done = plain(render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER_VAT} />));
    expect(done).not.toContain("تقديرية");
  });
  it("a cancelled voucher prints no VAT lines (Sara / Munira)", () => {
    const html = render(<SubVoucherDocument org={ORG} data={{ ...SAMPLE_SUB_VOUCHER_VAT, voucher: { ...SAMPLE_SUB_VOUCHER_VAT.voucher, cancelled: { on: "2026-12-13", reason: "مكرر" } } }} />);
    expect(html).not.toContain('data-testid="voucher-vat"');
    expect(html).not.toContain("الرقم الضريبي للمقاول");
    // nor his invoice number: an invoice tied to a void voucher would be counted twice (Sara)
    expect(html).not.toContain("F-4471");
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
    expect(html).toMatch(/data-testid="pay-vat"[^>]*>منها ضريبة 361\.96[\s\u00a0]ر\.س\.? · فاتورته \u2066?F-4471/);
  });
  it("VAT without his invoice: said in the warning colour, with «إضافة رقم فاتورته» for finance", () => {
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.number === "SC-2026-005")!;
    const html = render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) }} actions={{ setInvoice: async () => ({ ok: true as const }) } as never} />);
    expect(html).toContain('data-testid="pay-no-invoice"');
    expect(html).toContain("بدون فاتورة ضريبية");
    expect(html).toContain('data-testid="add-invoice"');
  });
  it("work changed after his invoice was entered: «راجع فاتورته» with the way to review it (Saleh, «أ»)", () => {
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.number === "SC-2026-003")!;
    const html = plain(render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) }} actions={{ setInvoice: async () => ({ ok: true as const }) } as never} />));
    expect(html).toContain('data-testid="pay-invoice-review"');
    expect(html).toContain("تغيّرت ضريبة الأعمال اللي تغطيها هذي الدفعة بعد فاتورته");
    expect(html).toContain("راجع الضريبة");
  });
  it("no review flag where nothing changed", () => {
    expect(page("SC-2026-005")).not.toContain('data-testid="pay-invoice-review"');
  });
  it("a payment carrying no VAT says nothing", () => {
    expect(page("SC-2026-001")).not.toContain('data-testid="pay-vat"');
  });
});

describe("the payment dialog's VAT estimate (the database's rule on the card's figures)", () => {
  const vat = { rate: 15, inclusive: true, since: "2026-12-01" };
  it("covers the work line's own VAT, then an advance at 15/115", () => {
    const g = { vat, work: [{ work_date: "2026-12-05", amount: 1150, vat: 150 }], payments: [] };
    expect(voucherVat(g, 1150, "2026-12-10")).toBe(150);
    expect(voucherVat(g, 2300, "2026-12-10")).toBe(300);
  });
  it("less what earlier vouchers already carry", () => {
    const g = { vat, work: [{ work_date: "2026-12-05", amount: 1150, vat: 150 }], payments: [{ amount: 575, vat: 75 }] };
    expect(voucherVat(g, 575, "2026-12-10")).toBe(75);
  });
  it("an advance before his registration: no VAT", () => {
    expect(voucherVat({ vat, work: [], payments: [] }, 1000, "2026-11-20")).toBe(0);
  });
});

describe("his invoice number as kept", () => {
  it("Arabic digits written in Latin, trimmed", () => {
    expect(invoiceText(" ف-١٢٣٤ ")).toBe("ف-1234");
  });
  it("the same number on another voucher of his is found, whatever the digits", () => {
    const pays = [{ id: "a", number: "SP-1", invoice_number: "F-1234" }, { id: "b", number: "SP-2", invoice_number: null }];
    expect(invoiceTwin(pays, "f-١٢٣٤")?.number).toBe("SP-1");
    expect(invoiceTwin(pays, "F-1234", "a")).toBeUndefined();
  });
});

describe("the voucher's account box (Sara, round 3)", () => {
  it("«(شامل الضريبة)» only when the work done carries VAT", () => {
    const part = render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER_PART} />);
    const box = part.match(/data-testid="voucher-account"[\s\S]*?<\/dl>/)?.[0] ?? "";
    expect(box).not.toContain("شامل الضريبة");
    const whole = render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER_VAT} />);
    expect(whole.match(/data-testid="voucher-account"[\s\S]*?<\/dl>/)?.[0] ?? "").toContain("شامل الضريبة");
  });
});

describe("his invoice's own date (Saleh, Dec 2026)", () => {
  it("the Qoyod bill is dated by his invoice; without it, by the payment", async () => {
    const { subBillDate } = await import("@/lib/qoyod/payloads");
    expect(subBillDate({ paid_on: "2026-12-05", invoice_number: "F-1", invoice_date: "2026-12-01" })).toBe("2026-12-01");
    expect(subBillDate({ paid_on: "2026-12-05", invoice_number: "F-1", invoice_date: null })).toBe("2026-12-05");
    expect(subBillDate({ paid_on: "2026-12-05", invoice_number: null, invoice_date: "2026-12-01" })).toBe("2026-12-05");
  });
  it("its payment never comes before its bill: an invoice dated after the transfer moves the payment to it (bug-hunter)", async () => {
    const { subPaymentDate } = await import("@/lib/qoyod/payloads");
    expect(subPaymentDate({ paid_on: "2026-12-05", invoice_number: "F-90", invoice_date: "2026-12-20" })).toBe("2026-12-20");
    expect(subPaymentDate({ paid_on: "2026-12-05", invoice_number: "F-90", invoice_date: "2026-12-01" })).toBe("2026-12-05");
    expect(subPaymentDate({ paid_on: "2026-12-05", invoice_number: null, invoice_date: null })).toBe("2026-12-05");
  });
  it("the voucher prints it under his invoice number", () => {
    const html = plain(render(<SubVoucherDocument org={ORG} data={{ ...SAMPLE_SUB_VOUCHER_VAT, voucher: { ...SAMPLE_SUB_VOUCHER_VAT.voucher, invoice_date: "2026-12-10" } }} />));
    expect(html).toContain("تاريخ فاتورة المقاول");
  });
});

describe("a repair cost taken off him before the voucher (piece 4هـ-2, bug-hunter)", () => {
  it("is a line of its own and comes off the balance after the voucher", () => {
    // Abdulaziz's example: 3,000 done, 480 taken off, the voucher pays the 2,520 left → nothing left
    const data = { ...SAMPLE_SUB_VOUCHER, voucher: { ...SAMPLE_SUB_VOUCHER.voucher, amount: 2520, earned_then: 3000, paid_before: 0, taken_then: 480 } };
    const box = plain(render(<SubVoucherDocument org={ORG} data={data} />)).match(/data-testid="voucher-account"[\s\S]*?<\/dl>/)?.[0] ?? "";
    expect(box).toContain("خصومات إصلاح العيوب قبل هذا السند");
    expect(box).toContain("480.00");
    expect(box).toMatch(/الرصيد المستحق بعد هذا السند[\s\S]*0\.00/);
    expect(box).not.toMatch(/بعد هذا السند[\s\S]*480\.00[\s\S]*<\/dl>$/);
  });
  it("nothing taken off → no such line", () => {
    expect(plain(render(<SubVoucherDocument org={ORG} data={SAMPLE_SUB_VOUCHER} />))).not.toContain("خصومات إصلاح العيوب");
  });
});
