import { describe, expect, it, vi } from "vitest";
import { ItemsEditorView } from "@/components/items/items-editor";
import { SAMPLE_ITEMS_EDITOR } from "@/app/dev/preview/sample-items";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/quotations/new", useSearchParams: () => new URLSearchParams() }));

/** Batch 8 (Sara, Dec 2026): the items editor on a phone. */
describe("items editor", () => {
  it("without VAT or a discount, no «before VAT» line repeating the total", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} vatPercent={0} />);
    expect(html).not.toContain('data-testid="items-subtotal"');
    const withVat = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} vatPercent={15} />);
    expect(withVat).toContain('data-testid="items-subtotal"');
  });
  it("delete buttons and check boxes are a finger's size, the editor tells the assistant to step aside", () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} />);
    expect(html).not.toMatch(/<button[^>]*class="text-danger"/);
    expect(html).toMatch(/<label class="flex min-h-11[^"]*"><input type="checkbox" class="size-5/);
    expect(html).toContain("data-editor");
  });
});

describe("batch 9 (Sara): the items editor on a phone", () => {
  it("payment choices start with «عند …», the total says «لازم 100%» only when it isn't", async () => {
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} />);
    expect(html).toContain(">عند الموافقة على العرض</option>");
    expect(html).not.toContain(">تستحق عند");
    expect(html).not.toContain("لازم 100");
  });
});

describe("batch 9 review: a total that isn't 100 % shows its real figure", () => {
  it("three times 33.33 % reads 99.99 %, never a rounded «100%»", () => {
    const init = SAMPLE_ITEMS_EDITOR.initial;
    const thirds = { ...init, order: { ...init.order, payments: [1, 2, 3].map(() => ({ label: "", percent: 33.33, event: "handover" as const })) } };
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} initial={thirds} />);
    expect(html).toContain("99.99");
    expect(html).toContain("لازم 100");
  });
});

describe("batch 9 (Sara): the payment that blocks saving is named on its own line", () => {
  it("a 0 % payment says so next to it; nothing is left to add once the total is 100", () => {
    const init = SAMPLE_ITEMS_EDITOR.initial;
    const withZero = { ...init, order: { ...init.order, payments: [...init.order.payments, { label: "الدفعة الأخيرة", percent: 0, event: "handover" as const }] } };
    const html = render(<ItemsEditorView {...SAMPLE_ITEMS_EDITOR} initial={withZero} />);
    expect(html).toContain("نسبة هذي الدفعة صفر");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="items-add-payment"|<button[^>]*data-testid="items-add-payment"[^>]*disabled=""/);
  });
  it("a new payment takes a moment not already used", async () => {
    const { nextPaymentEvent } = await import("@/lib/items");
    expect(nextPaymentEvent(["signing", "handover"])).toBe("material_supply");
    expect(nextPaymentEvent(["signing", "material_supply", "handover"])).toBe("custom");
    expect(nextPaymentEvent(["signing", "material_supply", "handover", "custom"])).toBe("custom");
  });
});

import { QuoteView } from "@/components/quotes/quote-views";
import { SAMPLE_ITEMS_QUOTE } from "@/app/dev/preview/sample-items";
import { SAMPLE_ORG } from "@/app/dev/preview/sample-quotes";
describe("batch 10 (Sara): an issued quote's «إعادة إصدار» is outline", () => {
  it("reissuing never competes with sending it to the client", () => {
    const issued = { ...SAMPLE_ITEMS_QUOTE, canManage: true, quote: { ...SAMPLE_ITEMS_QUOTE.quote, status: "issued" as const } };
    const html = render(<QuoteView detail={issued} org={SAMPLE_ORG} warrantyMonths={6} />);
    const btn = html.match(/<button[^>]*data-testid="issue-quote"[^>]*>/)?.[0] ?? "";
    expect(btn).not.toBe("");
    expect(btn).not.toContain("bg-primary ");
    const draft = render(<QuoteView detail={{ ...issued, quote: { ...issued.quote, status: "draft" as const } }} org={SAMPLE_ORG} warrantyMonths={6} />);
    expect(draft.match(/<button[^>]*data-testid="issue-quote"[^>]*>/)?.[0] ?? "").toContain("bg-primary ");
  });
});
