import { describe, expect, it, vi } from "vitest";
import { hrefs, render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { SurveyView } from "@/components/clients/survey-view";
import { SupplierDetailView } from "@/components/catalogue/supplier-detail-view";
import { PurchaseView, PurchasesList } from "@/components/purchases/purchase-views";
import { SupplierComparisonCard } from "@/components/purchases/supplier-comparison";
import { ScheduleView } from "@/components/schedule/schedule-view";
import { supplierComparison } from "@/lib/catalogue/price-analysis";
import { filterPurchases } from "@/lib/purchases";
import { SAMPLE_SURVEY } from "@/app/dev/preview/sample-clients";
import { SAMPLE_SCHEDULE, SAMPLE_TODAY } from "@/app/dev/preview/sample-schedule";
import { SAMPLE_SUPPLIER_PAGE } from "@/app/dev/preview/sample-supplier-prices";
import { SAMPLE_PURCHASE_DETAIL, SAMPLE_PURCHASES } from "@/app/dev/preview/sample-purchases";

/** Linked pages, batch 2 (owner, Nov 2026): schedule ↔ project, survey ↔ its quotes, supplier ↔ purchases. */
describe("schedule → project", () => {
  it("a viewer who can't book opens the project from its bar, by his permissions", () => {
    const html = render(<ScheduleView data={{ ...SAMPLE_SCHEDULE, canManage: false, links: { contracts: true, projects: true } }} today={SAMPLE_TODAY} />);
    expect(hrefs(html)).toContain("/contracts/C-2026-003");
    const projectsOnly = render(<ScheduleView data={{ ...SAMPLE_SCHEDULE, canManage: false, links: { contracts: false, projects: true } }} today={SAMPLE_TODAY} />);
    expect(hrefs(projectsOnly)).toContain("/projects/C-2026-003");
    expect(hrefs(projectsOnly).some((h) => h.startsWith("/contracts/"))).toBe(false);
    const none = render(<ScheduleView data={{ ...SAMPLE_SCHEDULE, canManage: false, links: { contracts: false, projects: false } }} today={SAMPLE_TODAY} />);
    expect(hrefs(none).some((h) => /\/(contracts|projects)\/C-/.test(h))).toBe(false);
  });
});

describe("survey ↔ quotes", () => {
  const base = { ...SAMPLE_SURVEY, canDelete: false };
  it("lists the quotes built on the survey under their service, linked", () => {
    const html = render(
      <SurveyView detail={{ ...base, builtQuotes: [{ number: "Q-2026-009", service: "gypsum", status: "issued", clientDecision: "accepted" }] }} canManage canQuote />,
    );
    expect(hrefs(html)).toContain("/quotations/Q-2026-009");
    expect(html).toContain("data-testid=\"survey-quotes-gypsum\"");
  });
  it("shows nothing when the viewer can't see quotes", () => {
    const html = render(<SurveyView detail={{ ...base }} canManage canQuote={false} />);
    expect(html).not.toContain("survey-quotes-");
  });
});

describe("supplier ↔ purchases", () => {
  it("filters the purchases list by supplier, with what is owed to him", () => {
    const list = [
      { total: 100, unpaid: true, project: null, supplierNumber: "SU-2026-001" },
      { total: 50, unpaid: false, project: null, supplierNumber: "SU-2026-001" },
      { total: 70, unpaid: true, project: null, supplierNumber: "SU-2026-002" },
    ];
    const r = filterPurchases(list, { supplier: "SU-2026-001" });
    expect(r.rows).toHaveLength(2);
    expect(r.unpaidTotal).toBe(100);
    expect(filterPurchases(list, { supplier: "SU-2026-001", unpaid: true }).rows).toHaveLength(1);
  });

  it("the list keeps the supplier filter in its links and says whose purchases they are", () => {
    const html = render(<PurchasesList purchases={SAMPLE_PURCHASES} canManage filter={{ supplier: "SU-2026-001", supplierName: "مؤسسة الجبس الحديث", supplierLinks: true }} />);
    expect(html).toContain("data-testid=\"purchase-supplier-filter\"");
    expect(hrefs(html)).toContain("/purchases?unpaid=1&supplier=SU-2026-001");
    expect(hrefs(html)).toContain("/catalogue/suppliers/SU-2026-001");
    // without catalogue.view his name is plain text (the supplier page would refuse him)
    const plain = render(<PurchasesList purchases={SAMPLE_PURCHASES} canManage filter={{ supplier: "SU-2026-001", supplierName: "مؤسسة الجبس الحديث" }} />);
    expect(hrefs(plain).some((h) => h.startsWith("/catalogue/suppliers/"))).toBe(false);
  });

  it("a purchase opens its supplier's page only when the viewer may open it", () => {
    const html = render(<PurchaseView detail={{ ...SAMPLE_PURCHASE_DETAIL.purchase, supplierHref: "/catalogue/suppliers/SU-2026-001" }} items={SAMPLE_PURCHASE_DETAIL.items} />);
    expect(hrefs(html)).toContain("/catalogue/suppliers/SU-2026-001");
    const plain = render(<PurchaseView detail={{ ...SAMPLE_PURCHASE_DETAIL.purchase, supplierHref: null }} items={SAMPLE_PURCHASE_DETAIL.items} />);
    expect(hrefs(plain).some((h) => h.startsWith("/catalogue/suppliers/"))).toBe(false);
  });

  it("the supplier page opens his purchases and what is still owed to him", () => {
    const html = render(<SupplierDetailView data={{ ...SAMPLE_SUPPLIER_PAGE, purchases: { count: 4, unpaidCount: 1, unpaidTotal: 1200 } }} />);
    expect(hrefs(html)).toContain(`/purchases?supplier=${SAMPLE_SUPPLIER_PAGE.supplier.number}`);
    expect(hrefs(html)).toContain(`/purchases?unpaid=1&supplier=${SAMPLE_SUPPLIER_PAGE.supplier.number}`);
    const none = render(<SupplierDetailView data={{ ...SAMPLE_SUPPLIER_PAGE, purchases: null }} />);
    expect(hrefs(none).some((h) => h.startsWith("/purchases"))).toBe(false);
  });

  it("supplier names in the price comparison open their pages", () => {
    const data = supplierComparison(
      [{ key: "a", label: "دهان", productId: "p1", packs: [{ size: 18, count: 2 }] }],
      { p1: [{ size: 18, preferredId: "s1", prices: [{ supplierId: "s1", supplierNumber: "SU-2026-001", supplier: "أ", gross: 200, net: 174 }, { supplierId: "s2", supplierNumber: "SU-2026-002", supplier: "ب", gross: 180, net: 156 }] }] },
      false,
    );
    expect(data.items[0].preferred?.number).toBe("SU-2026-001");
    expect(data.items[0].cheapest?.number).toBe("SU-2026-002");
    const html = render(<SupplierComparisonCard data={data} supplierLinks />);
    expect(hrefs(html)).toEqual(expect.arrayContaining(["/catalogue/suppliers/SU-2026-001", "/catalogue/suppliers/SU-2026-002"]));
    expect(hrefs(render(<SupplierComparisonCard data={data} />))).toHaveLength(0);
  });
});

describe("project → its survey", () => {
  it("the project page opens the survey it was priced from, only when the loader gave it", async () => {
    const { ProjectView } = await import("@/components/projects/project-views");
    const { SAMPLE_PROJECT } = await import("@/app/dev/preview/sample-projects");
    expect(hrefs(render(<ProjectView data={SAMPLE_PROJECT} />))).toContain("/clients/CL-2026-003/surveys/SV-2026-004");
    expect(hrefs(render(<ProjectView data={{ ...SAMPLE_PROJECT, surveyHref: null }} />)).some((h) => h.includes("/surveys/"))).toBe(false);
  });
});
