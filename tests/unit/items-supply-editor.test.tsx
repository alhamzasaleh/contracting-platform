import { describe, expect, it, vi } from "vitest";
import { ItemsEditorView } from "@/components/items/items-editor";
import { QuoteDocument } from "@/components/quotes/quote-document";
import { SAMPLE_ITEMS_EDITOR, SAMPLE_ITEMS_VIEW } from "@/app/dev/preview/sample-items";
import type { ItemsClientView } from "@/lib/items";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/quotations/new", useSearchParams: () => new URLSearchParams() }));

/** «توريد فقط» in the items editor and on the quote (Saleh, 17 Dec 2026; Abdulaziz's sheet). */
const init = SAMPLE_ITEMS_EDITOR.initial;
const supplyInit = {
  ...init,
  order: { mode: "supply" as const, days: 3, warrantyMonths: 0, payments: [{ label: "دفعة مقدمة", percent: 30, event: "signing" as const }, { label: "الدفعة الأخيرة", percent: 70, event: "handover" as const }] },
};

describe("the items editor: supply + install or supply only", () => {
  it("offers both, the quote's own one chosen", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} />);
    expect(html).toContain('data-testid="items-mode"');
    expect(html).toContain("توريد وتركيب");
    expect(html).toContain("توريد فقط");
    expect(html).toContain('data-mode="install"');
  });

  it("supply only: payments on acceptance or delivery only, «مدة التوريد», never «remember», a saved item's cost is said to include installation", () => {
    const savedLine = { ...supplyInit, lines: [{ ...init.lines[0], itemId: SAMPLE_ITEMS_EDITOR.items[0].id }, { ...init.lines[0], itemId: null, name: "كيبل جديد" }] };
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} initial={savedLine} canRemember />);
    expect(html).toContain('data-mode="supply"');
    expect(html).not.toContain(">عند توريد الأجهزة</option>");
    expect(html).not.toContain(">حسب الاتفاق</option>");
    // the last payment falls due on receipt (Abdulaziz's sheet; Munira, Dec 2026)
    expect(html).toContain(">عند الاستلام</option>");
    expect(html).not.toContain(">عند التسليم</option>");
    expect(html).toContain("مدة التوريد");
    expect(html).not.toContain("احفظ البنود الجديدة في بنود الخدمة");
    expect(html).toContain("تكلفة البند المحفوظ شاملة التركيب");
  });
});

describe("the supply-only quote the client reads", () => {
  it("says supply only, no installation, receipt on his page, and no warranty when there is none", () => {
    const v = SAMPLE_ITEMS_VIEW;
    const view: ItemsClientView = { ...v, order: { mode: "supply", days: 3, warrantyMonths: 0, payments: [{ label: "دفعة مقدمة", percent: 30, event: "signing" }, { label: "الدفعة الأخيرة", percent: 70, event: "handover" }] } };
    const html = render(
      <QuoteDocument org={{ name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, vat_number: null, address: null, city: null, phone: null, logoUrl: null } as never}
        number="Q-2026-010" version={1} date="2026-12-17" validUntil="2026-12-24" client={{ name: "عبدالله المانع", phone: null, city: null }} view={view} notes={null} warrantyMonths={0} />,
    );
    expect(html).toContain("توريد فقط");
    expect(html).toContain("ولا تشمل التركيب أو التشغيل");
    expect(html).toContain("مدة التوريد 3 أيام");
    expect(html).toContain("محضر التسليم والاستلام");
    expect(html).toContain("عقد توريد مبسّط");
    expect(html).not.toContain("تركيبها وتشغيلها");
    expect(html).not.toContain("ضمان");
    expect(html).toContain("تستحق عند الاستلام");
    expect(html).not.toContain("تستحق عند التسليم");
  });
});
