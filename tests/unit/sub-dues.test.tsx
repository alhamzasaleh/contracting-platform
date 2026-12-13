import { describe, expect, it, vi } from "vitest";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_PAGE_STAGES, SAMPLE_SUBS } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** An items order's subcontractor is paid by the order's stages (owner, Dec 2026; Abdulaziz's figures). */
describe("his payments by the order's stages", () => {
  it("his card lists each payment with its share, amount and whether it fell due; no work is typed by hand", () => {
    const data = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.filter((g) => g.id === "g3"), subs: SAMPLE_SUBS.subs.filter((s) => s.id === "s3") };
    const html = render(<SubcontractorsView data={data} highlight="SC-2026-003" />);
    expect(html).toContain("دفعاته حسب مراحل المشروع");
    expect(html).toContain("دفع حسب مراحل المشروع");
    expect(html).toContain("عند موافقة العميل");
    expect(html).toMatch(/عند استلام العميل مرحلة ⁨توريد الأجهزة⁩/);
    expect(html).toContain("ما استحقت بعد");
    expect(html.match(/data-testid="sub-due"/g)).toHaveLength(3);
    expect(html).not.toContain("تسجيل عمل");
    expect(html).toContain("يُسجَّل من جدول دفعاته");
  });

  it("his own page shows the same schedule, never the client's prices", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="abcdefghijklmnop" />);
    expect(html.match(/data-testid="sub-due"/g)).toHaveLength(3);
    expect(html).toContain("التسليم");
    expect(html).not.toContain("8,099");
  });
});
