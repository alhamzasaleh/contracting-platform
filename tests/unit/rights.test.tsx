import { describe, expect, it } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { render } from "./helpers/render";
import { Rights } from "@/components/rights";
import { riyadhYear } from "@/lib/rights";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";

/* The rights line (owner, Nov 2026): «جميع الحقوق محفوظة لـ Last Coat © <year>» — the brand name
 * (written in English, `app.name`) comes after «جميع الحقوق محفوظة», never before it; one component
 * on every page. */
const text = (html: string) => html.replace(/<[^>]+>/g, "");

describe("rights line", () => {
  it("reads «all rights reserved to Last Coat», then the year", () => {
    expect(text(render(<Rights year={2026} />))).toBe("جميع الحقوق محفوظة لـ Last Coat © 2026");
  });
  it("the name is the brand (app.name, English) and sits in its own direction", () => {
    expect(ar.app.name).toBe("Last Coat");
    expect(render(<Rights year={2026} />)).toContain('<bdi dir="ltr">Last Coat</bdi>');
  });
  it("English reads «All rights reserved to Last Coat © <year>»", () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Riyadh">
        <Rights year={2026} />
      </NextIntlClientProvider>,
    );
    expect(text(html)).toBe("All rights reserved to Last Coat © 2026");
  });
  it("one message for every page", () => {
    for (const m of [ar, en] as Record<string, Record<string, unknown>>[]) {
      expect(m.auth.rights).toBeUndefined();
      expect(m.site.rights).toBeUndefined();
    }
  });
  it("the year is Riyadh's (server and browser agree on New Year's night)", () => {
    // 31 Dec 2026, 22:00 UTC = 1 Jan 2027, 01:00 in Riyadh
    expect(riyadhYear(new Date("2026-12-31T22:00:00Z"))).toBe(2027);
    expect(riyadhYear(new Date("2026-06-01T00:00:00Z"))).toBe(2026);
  });
});
