import { describe, expect, it, vi } from "vitest";
import { projectRevenue } from "@/lib/finance";
import { render } from "./helpers/render";
import { ProjectCostsView } from "@/components/purchases/purchase-views";
import type { ProjectCost } from "@/lib/data/purchases";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

const base: ProjectCost = {
  id: "c1", number: "C-2026-001", client: "خالد", estimated: 1000, materials: 900, expenses: 0, subcontractors: 0, petty: 0, pending: 0, materialsActual: 900, actual: 6000,
} as ProjectCost;

describe("profit on the cost card (owner, Dec 2026)", () => {
  it("revenue = contract value before VAT + accepted additional works + signed measurement change", () => {
    expect(projectRevenue({ total: 11500, vat: 1500, addenda: 2000, measured: -500 })).toBe(11500);
    expect(projectRevenue({ total: 10000, vat: null, addenda: 0, measured: 0 })).toBe(10000);
  });

  it("shows the contract value and the actual profit with its percentage", () => {
    const html = render(<ProjectCostsView rows={[{ ...base, revenue: 10000 }]} links={{ contracts: true, projects: true }} />);
    expect(html).toContain("قيمة العقد");
    expect(html).toContain("الربح الفعلي");
    expect(html).toContain("4,000");
    expect(html).toContain("40%");
  });

  it("a loss is shown as a loss", () => {
    const html = render(<ProjectCostsView rows={[{ ...base, revenue: 5000 }]} links={{ contracts: true, projects: true }} />);
    expect(html).toContain("خسارة");
  });

  it("without hr.view the line says our team's cost isn't in it", () => {
    const html = render(<ProjectCostsView rows={[{ ...base, revenue: 10000 }]} links={{ contracts: true, projects: true }} labourHidden />);
    expect(html).toContain("الربح بدون تكلفة فريقنا");
  });

  it("no revenue (not accepted / no permission) → no profit line", () => {
    const html = render(<ProjectCostsView rows={[base]} links={{ contracts: true, projects: true }} />);
    expect(html).not.toContain("الربح الفعلي");
  });
});
