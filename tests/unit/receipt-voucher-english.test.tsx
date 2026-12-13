import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";
import { FormatterProvider } from "@/components/formatter-provider";
import { ReceiptVoucher } from "@/components/finance/receipt-voucher";
import { receiptParts } from "@/lib/data/receipts";
import type { ReceiptDoc, ReceiptItem } from "@/lib/receipts";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => null }));

/** The printed receipt voucher names its payment in the page's language (Dec 2026). */
const page = (locale: "ar" | "en", node: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? ar : en} timeZone="Asia/Riyadh">
      <FormatterProvider locale={locale} numerals="latn">{node}</FormatterProvider>
    </NextIntlClientProvider>,
  );

const doc = (receipt: Partial<ReceiptItem>): ReceiptDoc => ({
  org: { name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, vat_number: null, phone: null, city: null, address: null, signatory_name: null, signatory_title: null },
  client: { name: "عبدالله", phone: null },
  contract: { number: "C-2026-003", value: 52900, service: "gypsum" },
  receipt: { number: "RV-2026-010", label: "الدفعة 3 — عند استلام مرحلة تركيب الألواح", amount: 13800, paid_on: "2026-12-10", method: "transfer", reference: null, created_at: "2026-12-10T09:00:00Z", ...receipt },
  receivedToDate: 26450,
  remaining: 26450,
});

const pays = [{ id: "p3", seq: 3, due_event: "stage", label: "تركيب الألواح", kind: "schedule" }, { id: "m", seq: 5, due_event: "handover", label: "تسوية الأمتار", kind: "measurement" }];

describe("receipt voucher in English", () => {
  it("writes a stage payment in English, the stage's own name kept", () => {
    const html = page("en", <ReceiptVoucher data={doc(receiptParts("p3", null, pays, []))} />);
    expect(html).toContain("Payment 3");
    expect(html).toContain("تركيب الألواح");
    expect(html).not.toContain("الدفعة 3");
    expect(html).toContain("Thirteen thousand eight hundred");
  });
  it("names a settlement and an additional work in English", () => {
    expect(page("en", <ReceiptVoucher data={doc(receiptParts("m", null, pays, []))} />)).not.toContain("تسوية الأمتار");
    const ad = page("en", <ReceiptVoucher data={doc({ label: "ملحق AD-2026-002 — غرفة إضافية", ...receiptParts(null, "a1", pays, [{ id: "a1", title: "غرفة إضافية" }]) })} />);
    expect(ad).toContain("غرفة إضافية");
    expect(ad).not.toContain("ملحق");
  });
  it("Arabic keeps the payment's wording", () => {
    const html = page("ar", <ReceiptVoucher data={doc(receiptParts("p3", null, pays, []))} />);
    expect(html).toContain("الدفعة 3");
    expect(html).toContain("تركيب الألواح");
  });
  it("a voucher without parts keeps its stored label", () => {
    expect(page("en", <ReceiptVoucher data={doc({})} />)).toContain("تركيب الألواح");
  });
});
