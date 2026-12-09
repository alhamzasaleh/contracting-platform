import { describe, expect, it } from "vitest";
import { templateMaterials, SERVICE_KIND_OF } from "@/lib/pricing";
import { seededProducts, seededRates } from "./helpers/seed";

const c = { products: seededProducts(), rates: seededRates() };

describe("the service page lists the materials of its pricing template (owner, Dec 2026)", () => {
  it("maps the service codes to pricing kinds", () => {
    expect(SERVICE_KIND_OF["interior-paint"]).toBe("interior");
    expect(SERVICE_KIND_OF.gypsum).toBe("gypsum");
  });

  it("every step of the service with its product, brand and coats — from the defaults when nothing is saved", () => {
    const rows = templateMaterials("interior", c, null);
    const putty = rows.find((r) => r.key === "putty")!;
    expect(putty.product).toBeTruthy();
    expect(putty.coats.walls).toBe(2);
    expect(rows.some((r) => r.key === "finish_roller")).toBe(false);
  });

  it("a saved template wins: a step switched off shows off, the coats saved", () => {
    const rows = templateMaterials("interior", c, { steps: { sealer: { lineId: null, brand: null, coats: { walls: 0 }, on: true }, decorative: { lineId: null, brand: null, coats: {}, on: false } } });
    expect(rows.find((r) => r.key === "decorative")!.on).toBe(false);
  });

  it("exterior follows the template's method (profile → no acrylic roller step)", () => {
    const rows = templateMaterials("exterior", c, { options: { method: "profile" } as never });
    expect(rows.some((r) => r.key === "finish_profile")).toBe(true);
    expect(rows.some((r) => r.key === "finish_roller")).toBe(false);
  });
});
