import { describe, expect, it, vi } from "vitest";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SAMPLE_SUB_LIST } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** His VAT on the staff screens (piece 2a, Dec 2026). */
const page = (number: string, over: Partial<typeof SAMPLE_SUB_LIST> = {}) => {
  const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === number)!;
  const data = { ...SAMPLE_SUB_LIST, ...over, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
  return render(<SubcontractorsView single data={data} />);
};

describe("his VAT on the agreement card", () => {
  it("an agreement the database marked for review asks whether its price includes VAT", () => {
    const html = page("SC-2026-002");
    expect(html).toContain('data-testid="agreement-vat-review"');
    expect(html).toContain("راجع: هل السعر شامل الضريبة؟");
    expect(html).toContain('data-testid="agreement-vat-review-open"');
  });
  it("without the right to manage, the question shows without its button", () => {
    const html = page("SC-2026-002", { canManage: false });
    expect(html).toContain('data-testid="agreement-vat-review"');
    expect(html).not.toContain('data-testid="agreement-vat-review-open"');
  });
  it("an agreement not marked shows no question", () => {
    expect(page("SC-2026-001")).not.toContain('data-testid="agreement-vat-review"');
  });
  it("the agreed value counts the VAT left on the price before VAT (work before his registration stays without it)", () => {
    // 9,000 before VAT, 50 % recorded in November (before 1 Dec: 4,500 without VAT) + 4,500 × 1.15
    const html = page("SC-2026-002").replace(/⁠/g, "");
    expect(html).toContain("9,675");
  });
});
