import { describe, expect, it, vi } from "vitest";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_PAGE, SAMPLE_SUB_PAGE_STAGES, SAMPLE_SUB_PAGE_VAT } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

/** text without tags and with the money's joiners / marks dropped (so «6,900.00» reads as one piece) */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ").replace(/\s+/g, " ");
const agreed = (html: string) => text(html.match(/data-testid="sub-agreed"[\s\S]*?<\/div>/)?.[0] ?? "");

describe("his page shows the agreement's value with his VAT (piece 2d-1)", () => {
  it("A: registered, 400 m² × 15 before VAT → 6,900 «شامل الضريبة المستحقة», the price «قبل الضريبة»", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_VAT} logoUrl={null} token="abcdefghijklmnop" />);
    expect(agreed(html)).toMatch(/6,900\.00/);
    expect(agreed(html)).toContain("شامل الضريبة المستحقة");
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
