import { describe, expect, it } from "vitest";
import { catalogueTabs } from "@/lib/catalogue-tabs";
import { activeTab } from "@/components/ui/section-tabs";

/**
 * The catalogue in four tabs (owner, Dec 2026): services and pricing, materials and suppliers,
 * labour and consumption rates, pricing rules. Every page stays; each tab holds its pages below it.
 * Actual consumption shows under the materials once three projects were handed over (Sara, Dec 2026).
 */
describe("catalogue tabs", () => {
  it("gives the owner four tabs, each with its own pages", () => {
    const tabs = catalogueTabs({ costs: true, handed: 0 });
    expect(tabs.map((t) => t.key)).toEqual(["tabGroupServices", "tabGroupMaterials", "tabGroupLabour", "tabGroupSettings"]);
    expect(tabs.flatMap((t) => (t.sub ?? []).map((s) => s.href))).toEqual([
      "/catalogue", "/catalogue/calculator", "/catalogue/products", "/catalogue/suppliers", "/catalogue/labour", "/catalogue/rates",
    ]);
    expect(catalogueTabs({ costs: true, handed: 3 })[1].sub!.map((s) => s.href)).toContain("/catalogue/calibration");
    expect(catalogueTabs({ costs: false, handed: 3 })[1].sub!.map((s) => s.href)).not.toContain("/catalogue/calibration");
  });
  it("without costs: services and materials only", () => {
    const tabs = catalogueTabs({ costs: false, handed: 9 });
    expect(tabs.map((t) => t.key)).toEqual(["tabGroupServices", "tabGroupMaterials"]);
    expect(tabs[0].sub).toBeUndefined();
  });
  it("lights the tab of the page open, sub-pages included", () => {
    const tabs = catalogueTabs({ costs: true, handed: 0 }).map((t) => ({ ...t, label: t.key, sub: t.sub?.map((s) => ({ ...s, label: s.key })) }));
    expect(activeTab(tabs, "/catalogue/suppliers/SU-2026-001")?.key).toBe("tabGroupMaterials");
    expect(activeTab(tabs, "/catalogue")?.key).toBe("tabGroupServices");
    expect(activeTab(tabs, "/catalogue/services/x")?.key).toBe("tabGroupServices");
    expect(activeTab(tabs, "/catalogue/rates")?.key).toBe("tabGroupLabour");
    expect(activeTab(tabs, "/catalogue/calibration")?.key).toBe("tabGroupMaterials");
    expect(activeTab(tabs, "/catalogue/settings")?.key).toBe("tabGroupSettings");
  });
});
