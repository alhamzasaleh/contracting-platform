import { describe, expect, it } from "vitest";
import { portalPdfCookies } from "@/lib/pdf-docs";
import { LOCALE_COOKIE, NUMERALS_COOKIE } from "@/i18n/config";

/** منيرة, Dec 2026: the client page's PDF carries the visitor's language, never a session. */
describe("client-page PDF cookies", () => {
  it("passes language and digits only", () => {
    const out = portalPdfCookies([
      { name: "sb-abc-auth-token", value: "secret" },
      { name: LOCALE_COOKIE, value: "en" },
      { name: NUMERALS_COOKIE, value: "latn" },
      { name: "other", value: "x" },
    ]);
    expect(out).toEqual([{ name: LOCALE_COOKIE, value: "en" }, { name: NUMERALS_COOKIE, value: "latn" }]);
  });
});
