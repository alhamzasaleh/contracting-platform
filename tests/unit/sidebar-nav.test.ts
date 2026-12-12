import { describe, expect, it } from "vitest";
import { NAV, commandItems, isActive, sidebarItems } from "@/components/shell/nav";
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
