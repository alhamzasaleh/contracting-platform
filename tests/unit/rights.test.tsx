import { describe, expect, it } from "vitest";
import { render } from "./helpers/render";
import { Rights } from "@/components/rights";
import { rightsName, riyadhYear } from "@/lib/rights";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";

/* The rights line (owner, Nov 2026): «جميع الحقوق محفوظة لـ<company> © <year>» — the company comes
 * after «محفوظة لـ», never before it; one component on every page. */
const text = (html: string) => html.replace(/<[^>]+>/g, "");

describe("rights line", () => {
  it("reads «all rights reserved to <company>», then the year", () => {
    const t = text(render(<Rights name="مؤسسة لاست كوت" year={2026} />));
    expect(t).toBe("جميع الحقوق محفوظة لـمؤسسة لاست كوت © 2026");
  });
  it("the company name sits in its own direction (a Latin name never reorders the line)", () => {
    expect(render(<Rights name="Last Coat" year={2026} />)).toContain('<bdi>Last Coat</bdi>');
  });
  it("one message for every page, the same in both languages", () => {
    expect(ar.common.rights).toContain("محفوظة لـ");
    expect(en.common.rights).toMatch(/^All rights reserved to /);
    for (const m of [ar, en] as Record<string, Record<string, unknown>>[]) {
      expect(m.auth.rights).toBeUndefined();
      expect(m.site.rights).toBeUndefined();
    }
  });
});

describe("whose rights (one rule everywhere)", () => {
  it("the legal name when set, else the name; a blank legal name falls back", () => {
    expect(rightsName({ name: "Last Coat", legal_name: "مؤسسة لاست كوت" })).toBe("مؤسسة لاست كوت");
    expect(rightsName({ name: "Last Coat", legal_name: "  " })).toBe("Last Coat");
    expect(rightsName({ name: "Last Coat", legal_name: null })).toBe("Last Coat");
    expect(rightsName({ name: "Last Coat", legalName: "مؤسسة لاست كوت" })).toBe("مؤسسة لاست كوت");
  });
  it("the year is Riyadh's (server and browser agree on New Year's night)", () => {
    // 31 Dec 2026, 22:00 UTC = 1 Jan 2027, 01:00 in Riyadh
    expect(riyadhYear(new Date("2026-12-31T22:00:00Z"))).toBe(2027);
    expect(riyadhYear(new Date("2026-06-01T00:00:00Z"))).toBe(2026);
  });
  it("English reads «All rights reserved to <company> © <year>» with the name isolated", () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Riyadh">
        <Rights name="مؤسسة لاست كوت" year={2026} />
      </NextIntlClientProvider>,
    );
    expect(html).toContain("All rights reserved to <bdi>مؤسسة لاست كوت</bdi> © 2026");
  });
});
