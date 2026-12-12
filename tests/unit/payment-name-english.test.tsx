import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";
import { FormatterProvider } from "@/components/formatter-provider";
import { PortalBank } from "@/components/portal/portal-bank";
import { useInvoiceLine } from "@/components/finance/invoice-document";
import { isArabicOrdinal } from "@/lib/contracts";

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
    for (const n of ["الأولى", "الاولى", "الدفعة الثانية", "النهائية", "الأخيرة", "المقدمة"]) expect(isArabicOrdinal(n), n).toBe(true);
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
});
