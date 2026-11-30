import { describe, expect, it, vi } from "vitest";
import { foldCity, knownCityCenter, searchCityCenter } from "@/lib/saudi-cities";

/* The site's map opens on the city the visitor picked (owner, Nov 2026). */
describe("city centres", () => {
  it("finds known cities whatever their spelling", () => {
    expect(knownCityCenter("الرياض")).toEqual({ lat: 24.7136, lng: 46.6753 });
    expect(knownCityCenter("  الخرج ")).not.toBeNull();
    expect(knownCityCenter("خرج")).toEqual(knownCityCenter("الخرج"));
    expect(knownCityCenter("مكه")).toEqual(knownCityCenter("مكة المكرمة"));
    expect(knownCityCenter("Riyadh")).toEqual(knownCityCenter("الرياض"));
    expect(knownCityCenter("قرية مجهولة")).toBeNull();
    expect(knownCityCenter("")).toBeNull();
    expect(foldCity("أبها")).toBe(foldCity("ابها"));
  });
  it("looks up other cities on OpenStreetMap, Saudi Arabia only, sending the city name alone", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify([{ lat: "24.0", lon: "45.5" }])));
    expect(await searchCityCenter("الحريق", fetchFn)).toEqual({ lat: 24, lng: 45.5 });
    const url = String((fetchFn.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("countrycodes=sa");
    expect(url).toContain(encodeURIComponent("الحريق"));
    const abroad = vi.fn(async () => new Response(JSON.stringify([{ lat: "48.8", lon: "2.3" }])));
    expect(await searchCityCenter("Paris", abroad)).toBeNull();
    // «not found» is an answer (remembered); busy / down is not (asked again later)
    const none = vi.fn(async () => new Response("[]"));
    expect(await searchCityCenter("x", none)).toBeNull();
    const down = vi.fn(async () => new Response("", { status: 503 }));
    expect(await searchCityCenter("x", down)).toBeUndefined();
  });
});

describe("city names in the visitor's language", () => {
  it("a known city reads in English on the English site; the value sent stays as the company typed it", async () => {
    const { cityLabel } = await import("@/lib/saudi-cities");
    expect(cityLabel("الرياض", "en")).toBe("Riyadh");
    expect(cityLabel("الخرج", "en")).toBe("Al Kharj");
    expect(cityLabel("مكة المكرمة", "en")).toBe("Makkah");
    expect(cityLabel("الرياض", "ar")).toBe("الرياض");
    // an unknown city stays as written
    expect(cityLabel("الحريق", "en")).toBe("الحريق");
  });
});
