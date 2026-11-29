import { describe, expect, it } from "vitest";
import { logoLayers } from "@/lib/brand/logo-layers";

/** Last Coat logo (owner, Nov 2026): the letters take the surface's colour, the T's bar stays clay. */
const enc = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
const dec = (url: string) => Buffer.from(url.split(",")[1], "base64").toString("utf8");
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" fill="#22262A"></path><path d="M1 1" fill="#B5653E"></path></svg>';

describe("logo layers", () => {
  it("splits a two-colour SVG: the letters (any colour) and the clay accent apart", () => {
    const l = logoLayers(enc(LOGO));
    expect(l.accent).not.toBeNull();
    expect(dec(l.base)).toContain('fill="#22262A"');
    expect(dec(l.base)).toMatch(/d="M1 1" fill="none"/);
    expect(dec(l.accent!)).toMatch(/d="M0 0" fill="none"/);
    expect(dec(l.accent!)).toContain('fill="#B5653E"');
  });
  it("an uploaded SVG the split would get wrong stays one layer (shapes without a fill, outlines)", () => {
    expect(logoLayers(enc('<svg><path d="L"/><path d="A" fill="#22262A"/><path d="T" fill="#B5653E"/></svg>')).accent).toBeNull();
    expect(logoLayers(enc('<svg><path d="L" fill="none" stroke="#22262A"/><path d="A" fill="#22262A"/><path d="T" fill="#B5653E"/></svg>')).accent).toBeNull();
  });
  it("a one-colour logo or an uploaded image stays a single layer", () => {
    expect(logoLayers(enc('<svg><path fill="#22262A"/></svg>')).accent).toBeNull();
    expect(logoLayers("data:image/png;base64,AAAA")).toEqual({ base: "data:image/png;base64,AAAA", accent: null });
    expect(logoLayers("/brand/x.svg").accent).toBeNull();
  });
});
