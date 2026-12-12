/**
 * The catalogue in four tabs (owner, Dec 2026): services and pricing, materials and suppliers, labour
 * and consumption rates, pricing rules — every page kept, each under its tab. Actual consumption has
 * nothing to say before three projects were handed over, so it shows from then.
 */
export type CatalogueTab = { key: string; href: string; exact?: boolean; match?: string[]; sub?: { key: string; href: string; exact?: boolean }[] };

export function catalogueTabs({ costs, handed }: { costs: boolean; handed: number }): CatalogueTab[] {
  const services: CatalogueTab = costs
    ? { key: "tabGroupServices", href: "/catalogue", exact: true, match: ["/catalogue/services/"], sub: [{ key: "tabServices", href: "/catalogue", exact: true }, { key: "tabCalculator", href: "/catalogue/calculator" }] }
    : { key: "tabGroupServices", href: "/catalogue", exact: true, match: ["/catalogue/services/"] };
  // actual consumption is the materials' own figures (Sara, Dec 2026): under them, not under the rules
  const materials: CatalogueTab = {
    key: "tabGroupMaterials", href: "/catalogue/products", match: ["/catalogue/materials", "/catalogue/calibration"],
    sub: [{ key: "tabProducts", href: "/catalogue/products" }, { key: "tabSuppliers", href: "/catalogue/suppliers" }, ...(costs && handed >= 3 ? [{ key: "tabCalibration", href: "/catalogue/calibration" }] : [])],
  };
  if (!costs) return [services, materials];
  return [
    services,
    materials,
    { key: "tabGroupLabour", href: "/catalogue/labour", sub: [{ key: "tabLabour", href: "/catalogue/labour" }, { key: "tabRates", href: "/catalogue/rates" }] },
    { key: "tabGroupSettings", href: "/catalogue/settings" },
  ];
}
