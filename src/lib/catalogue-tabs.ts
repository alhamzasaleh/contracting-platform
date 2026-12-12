/**
 * The catalogue in four tabs (owner, Dec 2026): services and pricing, materials and suppliers, labour
 * and the template's numbers, settings — every page kept, each under its tab. Actual consumption has
 * nothing to say before three projects were handed over, so it shows from then.
 */
export type CatalogueTab = { key: string; href: string; exact?: boolean; match?: string[]; sub?: { key: string; href: string; exact?: boolean }[] };

export function catalogueTabs({ costs, handed }: { costs: boolean; handed: number }): CatalogueTab[] {
  const services: CatalogueTab = costs
    ? { key: "tabGroupServices", href: "/catalogue", exact: true, match: ["/catalogue/services/"], sub: [{ key: "tabServices", href: "/catalogue", exact: true }, { key: "tabCalculator", href: "/catalogue/calculator" }] }
    : { key: "tabGroupServices", href: "/catalogue", exact: true, match: ["/catalogue/services/"] };
  const materials: CatalogueTab = {
    key: "tabGroupMaterials", href: "/catalogue/products", match: ["/catalogue/materials"],
    sub: [{ key: "tabProducts", href: "/catalogue/products" }, { key: "tabSuppliers", href: "/catalogue/suppliers" }],
  };
  if (!costs) return [services, materials];
  return [
    services,
    materials,
    { key: "tabGroupLabour", href: "/catalogue/labour", sub: [{ key: "tabLabour", href: "/catalogue/labour" }, { key: "tabRates", href: "/catalogue/rates" }] },
    {
      key: "tabGroupSettings", href: "/catalogue/settings", match: ["/catalogue/calibration"],
      sub: [{ key: "tabSettings", href: "/catalogue/settings" }, ...(handed >= 3 ? [{ key: "tabCalibration", href: "/catalogue/calibration" }] : [])],
    },
  ];
}
