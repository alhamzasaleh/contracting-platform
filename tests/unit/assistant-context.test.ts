import { describe, expect, it } from "vitest";
import { SAMPLE_FINANCE } from "@/app/dev/preview/sample-finance";
import { assistantLinks, buildFacts, monthTotals, SAFE_LINK } from "@/lib/assistant/context";

describe("assistant facts", () => {
  it("sums amounts per month and skips undated rows", () => {
    expect(monthTotals([{ date: "2026-11-02", amount: 100 }, { date: "2026-11-20T10:00:00Z", amount: 50.5 }, { date: "2026-10-01", amount: 1 }, { date: null, amount: 9 }])).toEqual({ "2026-11": 150.5, "2026-10": 1 });
  });
  it("only in-app links are allowed", () => {
    expect(SAFE_LINK.test("/reports")).toBe(true);
    expect(SAFE_LINK.test("/projects/C-2026-004")).toBe(true);
    expect(SAFE_LINK.test("https://evil.example")).toBe(false);
    expect(SAFE_LINK.test("//evil.example")).toBe(false);
    expect(SAFE_LINK.test("/projects/C-2026-004?x=1")).toBe(false);
  });
  it("tells the assistant when profits exclude in-house labour (no hr.view)", () => {
    const extra = { company: "ملمس", vatRegistered: false, collected: {}, purchases: {}, maintenance: {} };
    expect(buildFacts({ ...SAMPLE_FINANCE, labourHidden: true }, extra).labourHidden).toBe(true);
    expect(buildFacts({ ...SAMPLE_FINANCE, labourHidden: false }, extra).labourHidden).toBe(false);
  });
});

describe("links to the finance tabs (Dec 2026)", () => {
  it("allows exactly ?tab=profit and ?tab=vat", () => {
    for (const ok of ["/reports?tab=profit", "/reports?tab=vat"]) expect(SAFE_LINK.test(ok), ok).toBe(true);
    for (const bad of ["/reports?tab=x", "/reports?tab=vat&a=1", "/reports?x=//evil"]) expect(SAFE_LINK.test(bad), bad).toBe(false);
  });
  it("purchase VAT needs purchases.view too, as its tab does", () => {
    const links = [{ href: "/reports?tab=profit" }, { href: "/reports?tab=vat" }];
    expect(assistantLinks(links, ["finance.view"], {}).map((l) => l.href)).toEqual(["/reports?tab=profit"]);
    expect(assistantLinks(links, ["finance.view", "purchases.view"], {}).map((l) => l.href)).toEqual(["/reports?tab=profit", "/reports?tab=vat"]);
  });
});
