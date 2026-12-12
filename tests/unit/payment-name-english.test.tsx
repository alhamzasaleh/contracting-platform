import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";
import { FormatterProvider } from "@/components/formatter-provider";
import { PortalBank } from "@/components/portal/portal-bank";
import { useInvoiceLine } from "@/components/finance/invoice-document";
import { isArabicOrdinal } from "@/lib/contracts";
import { usePaymentDue } from "@/components/contracts/contract-terms";
import { usePaymentName } from "@/components/portal/portal-bank";

/** Payment names on an English page (Dec 2026): no Arabic the page itself composed. */
const page = (locale: "ar" | "en", node: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? ar : en} timeZone="Asia/Riyadh">
      <FormatterProvider locale={locale} numerals="latn">{node}</FormatterProvider>
    </NextIntlClientProvider>,
  );

function Line({ label }: { label: string }) {
  return <p>{useInvoiceLine()({ description: "", payment: { seq: 1, count: 4, label, due_event: "signing", kind: "schedule" } }).line}</p>;
}

describe("payment names in the page's language", () => {
  it("knows the Arabic ordinals and nothing else", () => {
    for (const n of ["الأولى", "الاولى", "الدفعة الثانية", "الدفعة الأولى", "النهائية", "الأخيرة", "المقدمة", "دفعة مقدمة", "الدفعة الأخيرة"]) expect(isArabicOrdinal(n), n).toBe(true);
    for (const n of ["بعد تركيب الأبواب", "عند التوقيع", "", null]) expect(isArabicOrdinal(n)).toBe(false);
  });
  it("an invoice line drops «الأولى» in English and keeps it in Arabic", () => {
    expect(page("en", <Line label="الأولى" />)).toBe("<p>Payment 1 of 4 · On signing the contract</p>");
    expect(page("ar", <Line label="الأولى" />)).toContain("الأولى");
    expect(page("en", <Line label="بعد تركيب الأبواب" />)).toContain("بعد تركيب الأبواب");
  });
  it("the transfer card writes a stage payment in English, the stage's own name kept", () => {
    const html = page("en", <PortalBank org={{ bank_name: "Bank", bank_account_name: "Last Coat", bank_iban: "SA0380000000608010167519" }} due={[{ label: "الدفعة 3 · عند استلام مرحلة الوجه النهائي", amount: 3678.49, kind: "schedule", target: "p3", seq: 3, due_event: "stage", name: "الوجه النهائي" }]} />);
    expect(html).toContain("Payment 3 ·");
    expect(html).toContain("الوجه النهائي");
    expect(html).not.toContain("الدفعة 3");
  });
  const BANK = { bank_name: "Bank", bank_account_name: "Last Coat", bank_iban: "SA0380000000608010167519" };
  it("the transfer card never keeps an ordinal name: «Payment 1 · On signing the contract», «الدفعة 1 · عند توقيع العقد»", () => {
    const due = [{ label: "x", amount: 100, kind: "schedule" as const, target: "p1", seq: 1, due_event: "signing", name: "الدفعة الأولى" }];
    const en_ = page("en", <PortalBank org={BANK} due={due} />);
    expect(en_).toContain("Payment 1 · On signing the contract");
    expect(en_).not.toMatch(/[\u0600-\u06FF]{3}/); // no Arabic word composed into the line
    const ar_ = page("ar", <PortalBank org={BANK} due={due} />);
    expect(ar_).toContain("الدفعة 1 · عند توقيع العقد");
    expect(ar_).not.toContain("الدفعة الأولى");
  });
  it("an order (supply and install) is due on accepting the offer, never «on signing the contract»", () => {
    const due = [{ label: "x", amount: 100, kind: "schedule" as const, target: "p1", seq: 1, due_event: "signing", name: "دفعة مقدمة" }];
    const ar_ = page("ar", <PortalBank org={BANK} due={due} service="items" />);
    expect(ar_).toContain(ar.items.on_signing);
    expect(ar_).not.toContain(ar.contract.due_signing);
    expect(page("en", <PortalBank org={BANK} due={due} service="items" />)).toContain(`Payment 1 · ${en.items.on_signing}`);
  });
  it("a caller that writes «Payment n» itself (collections) gets the line without it, so it never shows twice", () => {
    function Due() {
      return <p>{usePaymentDue()({ label: "الثانية", due_event: "material_supply", seq: null }).line}</p>;
    }
    const html = page("en", <Due />);
    expect(html).not.toContain("Payment");
    expect(html).not.toContain("الثانية");
  });
  it("says the account changed when today's differs from the signed contract's (Sara, Dec 2026)", () => {
    const due = [{ label: "x", amount: 100, kind: "schedule" as const, target: "p2", seq: 2, due_event: "material_supply", name: "الثانية" }];
    expect(page("ar", <PortalBank org={BANK} due={due} contractIban="SA03 8000 0000 6080 1016 7519" />)).not.toContain(ar.portal.bankChanged);
    expect(page("ar", <PortalBank org={BANK} due={due} contractIban="SA9210000001400039096906" />)).toContain(ar.portal.bankChanged);
  });
  it("receipts are named from their payment's parts in the page's language", () => {
    function R({ r }: { r: Parameters<ReturnType<typeof usePaymentName>>[0] }) {
      return <p>{usePaymentName()(r)}</p>;
    }
    expect(page("en", <R r={{ kind: "schedule", seq: 2, due_event: "material_supply", name: "الثانية", label: "الدفعة 2 · عند توريد المواد" }} />)).toBe("<p>Payment 2 · On delivery of materials to the site</p>");
    expect(page("en", <R r={{ kind: "measurement", seq: 5, due_event: "handover", name: "تسوية الأمتار", label: "تسوية الأمتار" }} />)).toBe(`<p>${en.measure.settlementLabel}</p>`);
    expect(page("en", <R r={{ kind: "addendum", title: "دهان باب المدخل", label: "ملحق" }} />)).toBe("<p>Additional works · دهان باب المدخل</p>");
  });
});
