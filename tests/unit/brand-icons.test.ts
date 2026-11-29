import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { config } from "@/proxy";

/** The browser-tab and home-screen icons are the Last Coat T, reachable signed out (sign-in, client page). */
describe("app icons", () => {
  it("uses our own icon, never Next's default favicon", () => {
    expect(fs.existsSync("src/app/favicon.ico")).toBe(false);
    expect(fs.existsSync("src/app/icon.png")).toBe(true);
    expect(fs.existsSync("src/app/apple-icon.png")).toBe(true);
  });

  it("serves the icons without the sign-in redirect", () => {
    const re = new RegExp(`^${config.matcher[0].source}$`);
    for (const p of ["/icon.png", "/apple-icon.png", "/icons/icon-192.png"]) expect(re.test(p)).toBe(false);
    expect(re.test("/contracts")).toBe(true);
  });
});
