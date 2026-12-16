import { describe, expect, it, vi } from "vitest";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_PAGE, SAMPLE_SUB_PAGE_STAGES, SAMPLE_SUB_PAGE_VAT } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

/** text without tags and with the money's joiners / marks dropped (so «6,900.00» reads as one piece) */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ").replace(/\s+/g, " ");
const agreed = (html: string) => text(html.match(/data-testid="sub-agreed"[\s\S]*?<\/div>/)?.[0] ?? "");

describe("his page shows the agreement's value with his VAT (piece 2d-1)", () => {
  it("A: registered, 400 m² × 15 before VAT → 6,900 «شامل الضريبة», the price «قبل الضريبة»", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_VAT} logoUrl={null} token="abcdefghijklmnop" />);
    expect(agreed(html)).toMatch(/6,900\.00/);
    expect(agreed(html)).toContain("شامل الضريبة");
    expect(agreed(html)).toContain("قيمة اتفاقيتك");
    expect(text(html)).toMatch(/15\.00 ر\.س\.? للمتر قبل الضريبة/);
  });

  it("C: a stages order → 5,550 «شامل الضريبة»", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="abcdefghijklmnop" />);
    expect(agreed(html)).toMatch(/5,550\.00/);
    expect(agreed(html)).toContain("شامل الضريبة");
    expect(agreed(html)).not.toContain("المستحقة");
  });

  it("not registered: the page says nothing about VAT (criterion 15)", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="abcdefghijklmnop" />);
    expect(agreed(html)).toMatch(/6,000\.00/);
    expect(text(html)).not.toContain("الضريبة");
  });

  it("a lump sum whose question is open: its value with no word beside it (criterion 13)", () => {
    const g = SAMPLE_SUB_PAGE_VAT.agreements[0];
    const data = { ...SAMPLE_SUB_PAGE_VAT, agreements: [{ ...g, basis: "lump" as const, rate: 9000, quantity_m2: null, vat_review: true, agreed: 9000, words: { rate: null, value: null } }] };
    const html = render(<SubPortalView data={data} logoUrl={null} token="abcdefghijklmnop" />);
    expect(agreed(html)).toMatch(/9,000\.00/);
    expect(agreed(html)).not.toContain("الضريبة");
    expect(text(html)).toContain("مقطوعية");
  });
});

describe("his page shows each line's VAT (piece 2d-2)", () => {
  it("A: work lines «منها ضريبة», a voucher with his invoice, one awaiting it (criteria 2–3)", () => {
    const html = text(render(<SubPortalView data={SAMPLE_SUB_PAGE_VAT} logoUrl={null} token="abcdefghijklmnop" />));
    expect(html.match(/منها ضريبة 337\.50/g)?.length).toBe(2);
    expect(html).toMatch(/منها ضريبة 225\.00/);
    expect(html).toMatch(/منها ضريبة 391\.30 ر\.س\.? · فاتورتك INV-7781 بتاريخ/);
    expect(html).toMatch(/منها ضريبة 508\.70 ر\.س\.? · بانتظار فاتورتك الضريبية/);
    // his page never says «تقديرية» (Sara, 2d ح2)
    expect(html).not.toContain("تقديرية");
  });

  it("C: the stages voucher shows his invoice's VAT, never our recount nor «راجع» (criterion 12)", () => {
    const html = text(render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="abcdefghijklmnop" />));
    expect(html).toMatch(/منها ضريبة 361\.96 ر\.س\.? · فاتورتك F-4471/);
    expect(html).not.toContain("320.87");
    expect(html).not.toContain("راجع");
  });

  it("not registered: no line mentions VAT (criterion 15)", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="abcdefghijklmnop" />);
    expect(html).not.toContain('data-testid="work-vat"');
    expect(html).not.toContain('data-testid="voucher-vat"');
  });
});

describe("registered after part of his work (example B, criteria 6–9)", () => {
  it("200 m² before his registration say so; the cash voucher's VAT is estimated; value 3,150; paid ahead 1,000", async () => {
    const { SAMPLE_SUB_PAGE_BEFORE_REG } = await import("@/app/dev/preview/sample-subs");
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_BEFORE_REG} logoUrl={null} token="abcdefghijklmnop" />);
    expect(text(html)).toContain("بدون ضريبة، قبل تسجيلك في الضريبة");
    expect(text(html)).toMatch(/منها ضريبة 130\.43 ر\.س\.? · بانتظار فاتورتك/);
    expect(agreed(html)).toMatch(/3,150\.00/);
    expect(text(html)).toMatch(/1,000\.00/);
  });
});

describe("his statement with VAT (piece 2d-3)", () => {
  it("A: totals with their VAT on his page; the statement's VAT column, estimated marked (criteria 4–5)", async () => {
    const { SAMPLE_SUB_STATEMENT_VAT, SAMPLE_SUB_STATEMENT } = await import("@/app/dev/preview/sample-subs");
    const { SubStatementDocument } = await import("@/components/subcontractors/documents");
    const page = render(<SubPortalView data={SAMPLE_SUB_PAGE_VAT} logoUrl={null} token="abcdefghijklmnop" />);
    const block = (id: string) => text(page.match(new RegExp(`data-testid="${id}"[\\s\\S]*?</div>`))?.[0] ?? "");
    expect(block("sub-total-earned")).toMatch(/6,900\.00[\s\S]*منها ضريبة 900\.00/);
    expect(block("sub-total-paid")).toMatch(/منها ضريبة 900\.00/);
    expect(block("sub-total-paid")).not.toContain("تقديرية");
    const org = { name: "x", legal_name: null, cr_number: null, city: null, logoUrl: null };
    const doc = render(<SubStatementDocument org={org} data={SAMPLE_SUB_STATEMENT_VAT} />);
    const vats = [...doc.matchAll(/data-testid="statement-vat"[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]).trim());
    expect(vats).toEqual(["ضريبة 337.50 ر.س.", "ضريبة 225.00 ر.س.", "ضريبة 391.30 ر.س.", "ضريبة 337.50 ر.س.", "ضريبة 508.70 ر.س.*"]);
    // his invoice under its voucher, the one awaited said so (Sara, 2d م4)
    expect(text(doc)).toContain("فاتورته INV-7781");
    expect(text(doc)).toContain("بانتظار فاتورته الضريبية");
    expect(text(doc)).toContain("الرقم الضريبي للمقاول 300000000000003");
    expect(doc).toContain('data-testid="statement-estimated"');
    // the agreement's value with his VAT, the same as his page
    expect(text(doc)).toMatch(/6,900\.00/);
    // not registered: no VAT column, no word on VAT
    const plain = render(<SubStatementDocument org={org} data={SAMPLE_SUB_STATEMENT} />);
    expect(plain).not.toContain("statement-vat");
    expect(text(plain)).not.toContain("ضريبة");
  });
});

describe("the details his invoice needs (piece 2d-4)", () => {
  it("registered: our legal name, VAT and unified numbers, address; the voucher awaiting his invoice", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_VAT} logoUrl={null} token="abcdefghijklmnop" />);
    const card = text(html.match(/data-testid="sub-invoice-details"[\s\S]*?<\/section>/)?.[0] ?? "");
    expect(card).toContain("أنت مسجّل عندنا ضريبياً: رقمك");
    expect(card).toContain("300000000000003");
    expect(card).toContain("311111111111113");
    expect(card).toContain("7012345678");
    expect(card).toContain("حي النرجس، طريق الملك فهد، الرياض");
    // what to write on his invoice: before VAT 3,391.30 · VAT 508.70 · total 3,900 (Sara, 2d ح2)
    expect(card).toMatch(/SP-2026-011[\s\S]*المبلغ \(قبل الضريبة\) 3,391\.30[\s\S]*ضريبة القيمة المضافة 15% 508\.70[\s\S]*الإجمالي 3,900\.00/);
    expect(card).not.toContain("SP-2026-010");
  });
  it("an estimated registration day asks for his certificate", () => {
    const data = { ...SAMPLE_SUB_PAGE_VAT, subcontractor: { ...SAMPLE_SUB_PAGE_VAT.subcontractor, vat_since_estimated: true } };
    expect(text(render(<SubPortalView data={data} logoUrl={null} token="abcdefghijklmnop" />))).toContain("أرسل لنا شهادة التسجيل");
  });
  it("not registered: no card", () => {
    expect(render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="abcdefghijklmnop" />)).not.toContain("sub-invoice-details");
  });
});

describe("review fixes (bug-hunter, 2d)", () => {
  it("a balance of zero by float sums reads «رصيدك المستحق 0.00», never «دفعات مقدمة»", () => {
    const g = SAMPLE_SUB_PAGE.agreements[0];
    const data = {
      ...SAMPLE_SUB_PAGE,
      agreements: [{ ...g, voids: [], work: [{ ...g.work[0], amount: 1725.3, net: 1725.3 }], payments: [
        { ...g.payments[0], amount: 1000.1 }, { ...g.payments[0], number: "SP-2026-099", amount: 725.2 },
      ] }],
    };
    const html = text(render(<SubPortalView data={data} logoUrl={null} token="abcdefghijklmnop" />));
    expect(html).not.toContain("دفعات مقدمة");
  });
});

describe("integration review fixes (2d)", () => {
  it("B: the voucher awaiting his invoice names its taxable part (1,000 of 3,000)", async () => {
    const { SAMPLE_SUB_PAGE_BEFORE_REG } = await import("@/app/dev/preview/sample-subs");
    const html = text(render(<SubPortalView data={SAMPLE_SUB_PAGE_BEFORE_REG} logoUrl={null} token="abcdefghijklmnop" />));
    // the voucher's own breakdown (Sara, 2d ح1): never «taxable 1,000» for a figure with VAT
    expect(html).not.toMatch(/الخاضع للضريبة[^0-9]*1,000\.00/);
    expect(html).toContain("الخاضع للضريبة قبل الضريبة 869.57");
    expect(html).toMatch(/غير خاضع للضريبة 2,000\.00[\s\S]*الخاضع للضريبة \(قبل الضريبة\) 869\.57[\s\S]*130\.43[\s\S]*الإجمالي 3,000\.00/);
  });
  it("his invoice number is isolated left-to-right in the Arabic sentence", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="abcdefghijklmnop" />);
    expect(html).toMatch(/⁦F-4471⁩/);
  });
  it("stages preview: the totals carry the VAT its lines carry", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="abcdefghijklmnop" />);
    expect(text(html.match(/data-testid="sub-total-earned"[\s\S]*?<\/div>/)?.[0] ?? "")).toMatch(/منها ضريبة 361\.96/);
  });
  it("the statement's projects table says the value includes VAT", async () => {
    const { SAMPLE_SUB_STATEMENT_VAT } = await import("@/app/dev/preview/sample-subs");
    const { SubStatementDocument } = await import("@/components/subcontractors/documents");
    const org = { name: "x", legal_name: null, cr_number: null, city: null, logoUrl: null };
    expect(text(render(<SubStatementDocument org={org} data={SAMPLE_SUB_STATEMENT_VAT} />))).toContain("شامل الضريبة");
    const { SAMPLE_SUB_STATEMENT_BEFORE_REG } = await import("@/app/dev/preview/sample-subs");
    expect(text(render(<SubStatementDocument org={org} data={SAMPLE_SUB_STATEMENT_BEFORE_REG} />))).toContain("شامل الضريبة على الأعمال بعد تسجيله");
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import { FormatterProvider } from "@/components/formatter-provider";

describe("his page in English (integration review, 2d)", () => {
  it("A: the value, each line's VAT, the totals and the invoice details read in English", () => {
    const html = text(renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Riyadh">
        <FormatterProvider locale="en" numerals="latn"><SubPortalView data={SAMPLE_SUB_PAGE_VAT} logoUrl={null} token="abcdefghijklmnop" /></FormatterProvider>
      </NextIntlClientProvider>,
    ));
    expect(html).toContain("Including VAT");
    expect(html).toContain("per m² before VAT");
    expect(html).toMatch(/Of which VAT .*337\.50/);
    expect(html).toContain("· awaiting your tax invoice");
    expect(html).not.toContain("estimated");
    expect(html).toContain("You are VAT-registered with us");
    expect(html).not.toMatch(/منها|ضريبة|بانتظار/);
  });
});
