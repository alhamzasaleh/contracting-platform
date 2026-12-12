import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAV, SEARCH_PAGES, commandItems, isActive, searchPages, sidebarItems } from "@/components/shell/nav";
import { PERMISSIONS } from "@/lib/auth/permissions";

/**
 * The side menu holds nine sections and the settings (owner, Dec 2026): messages are an icon in the
 * top bar, the assistant its floating button, invoices and success partners live under «المالية».
 * Nothing is removed: every page is still in the quick search.
 */
const all = [...PERMISSIONS] as string[];

describe("the side menu", () => {
  it("shows nine sections and the settings to the owner", () => {
    const keys = sidebarItems(all).map((i) => i.key);
    expect(keys).toEqual(["home", "clients", "quotations", "projects", "schedule", "purchases", "reports", "catalogue", "team", "settings"]);
  });
  it("keeps the other pages in the quick search", () => {
    const keys = commandItems(all).map((i) => i.key);
    for (const k of ["inbox", "invoices", "marketers", "assistant"]) expect(keys).toContain(k);
    expect(NAV.flatMap((g) => g.items).length).toBe(14);
  });
  it("lights «المالية» on its invoices and partners pages", () => {
    expect(isActive("/invoices/INV-2026-001", "/reports")).toBe(true);
    expect(isActive("/partners", "/reports")).toBe(true);
    expect(isActive("/reports", "/reports")).toBe(true);
    expect(isActive("/purchases", "/reports")).toBe(false);
  });
  it("a partners-only member still reaches his page from «المالية»", () => {
    const items = sidebarItems(["marketers.manage"]);
    expect(items.find((i) => i.key === "reports")?.href).toBe("/partners");
  });
});

describe("quick search reaches the pages inside sections (Sara, Dec 2026)", () => {
  const ar = JSON.parse(readFileSync("messages/ar.json", "utf8")) as { navSearch: Record<string, string>; nav: Record<string, string> };
  const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as { navSearch: Record<string, string> };
  it("offers a page only with every permission its guard asks for", () => {
    const keys = searchPages(["catalogue.view"]).map((p) => p.key);
    expect(keys).toContain("products");
    expect(keys).toContain("suppliers");
    expect(keys).not.toContain("calculator");
    expect(searchPages(["finance.view"]).map((p) => p.key)).not.toContain("vat");
    expect(searchPages(["finance.view", "purchases.view"]).map((p) => p.key)).toContain("vat");
  });
  it("every page has a label in both languages", () => {
    for (const p of SEARCH_PAGES) {
      expect(ar.navSearch[p.key], p.key).toBeTruthy();
      expect(en.navSearch[p.key], p.key).toBeTruthy();
    }
  });
  it("the words Sara typed find a page", () => {
    const all = [...NAV.flatMap((g) => g.items).map((i) => i.key), ...SEARCH_PAGES.map((p) => p.key)];
    const found = (word: string) => all.some((k) => (ar.navSearch[`kw_${k}`] ?? "").split(" ").includes(word) || (ar.navSearch[k] ?? ar.nav[k] ?? "").includes(word));
    for (const w of ["فاتورة", "ضريبة", "مورد", "موردين", "مواد", "صيانة", "خريطة", "تحصيل", "تسعير", "عمالة", "معايرة", "مكافأة", "vat", "supplier", "material", "pricing", "maintenance"]) {
      expect(found(w), w).toBe(true);
    }
  });
});
