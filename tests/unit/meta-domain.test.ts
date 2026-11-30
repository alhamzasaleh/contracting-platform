import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { config } from "@/proxy";
import { META_DOMAIN_CODE } from "@/lib/site";

/**
 * Meta's domain verification (owner, Nov 2026): lastcoat.sa/<code>.html must show the code to anyone
 * (the proxy would otherwise send a visitor to sign in), and the site's page carries the same code as
 * a meta tag (the other way Meta accepts).
 */
describe("Meta domain verification", () => {
  it("the file is served from public with the code inside", () => {
    const file = `public/${META_DOMAIN_CODE}.html`;
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8").trim()).toBe(META_DOMAIN_CODE);
  });
  it("the proxy leaves it alone (no sign-in redirect)", () => {
    const re = new RegExp(`^${config.matcher[0].source}$`);
    expect(re.test(`/${META_DOMAIN_CODE}.html`)).toBe(false);
    // every other page still goes through the proxy
    expect(re.test("/contracts")).toBe(true);
    expect(re.test("/other.html")).toBe(true);
  });
});
