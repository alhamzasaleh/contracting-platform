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
    expect(html).toContain("عند الموافقة على العرض");
    expect(html).toMatch(/عند استلام العميل مرحلة ⁨توريد الأجهزة⁩/);
    expect(html).toContain("ما استحقت بعد");
    expect(html.match(/data-testid="sub-due"/g)).toHaveLength(3);
    expect(html).not.toContain("تسجيل عمل");
    // Sara, Dec 2026: the advance paid reads «انصرفت», its line names the payment — never «إنجاز 50%», no bar of work done
    expect(html).toContain('data-state="paid"');
    expect(html).toContain("استحقت الدفعة 1 · عند الموافقة على العرض");
    expect(html).not.toContain("إنجاز 50%");
    expect(html).not.toContain('role="progressbar"');
    expect(html).toContain("الدفعات المستحقة");
  });

  it("his own page shows the same schedule, never the client's prices", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="abcdefghijklmnop" />);
    expect(html.match(/data-testid="sub-due"/g)).toHaveLength(3);
    expect(html).toContain("التسليم");
    expect(html).not.toContain("8,099");
    expect(html).toContain("دفعاتك حسب مراحل المشروع");
    expect(html).toContain("دفعاتك المستحقة");
    expect(html).not.toContain("إنجاز 50%");
  });
});
