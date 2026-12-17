import { describe, expect, it, vi } from "vitest";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_PAGE } from "@/app/dev/preview/sample-subs";
import { portalPay } from "@/lib/subcontractors/portal";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ").replace(/\s+/g, " ");
// the bold parts are inline: dropped without a space
const line = (html: string) => text((html.match(/data-testid="sub-payday">([\s\S]*?)<\/p>/)?.[1] ?? "").replace(/<\/?b[^>]*>/g, "")).trim();

/*
 * Piece 4و, criterion 11 (Abdulaziz's sheet): Abu Fahd on Wednesday 16 Dec 2026 — 2,400 of the 7th (paid on
 * the 10th, late), 1,800 of the 13th and 1,200 of the 16th (paid on the 17th), nothing paid.
 */
const g = SAMPLE_SUB_PAGE.agreements[0];
const abuFahd = (paid: number[] = []) => ({
  ...SAMPLE_SUB_PAGE,
  today: "2026-12-16",
  payday: 4,
  agreements: [{
    ...g,
    voids: [],
    work: [
      { work_date: "2026-12-07", recorded: "2026-12-07", quantity_m2: 200, percent: null, amount: 2400, net: 2400, vat: 0, note: null },
      { work_date: "2026-12-13", recorded: "2026-12-13", quantity_m2: 150, percent: null, amount: 1800, net: 1800, vat: 0, note: null },
      { work_date: "2026-12-16", recorded: "2026-12-16", quantity_m2: 100, percent: null, amount: 1200, net: 1200, vat: 0, note: null },
    ],
    payments: paid.map((amount, i) => ({ number: `SP-2026-01${i}`, paid_on: "2026-12-03", amount, method: "transfer", proof: false, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false })),
  }],
});

describe("his page says when he is paid (piece 4و)", () => {
  it("the next payday with its amount, and what is late from before (criterion 11)", () => {
    const pay = portalPay(abuFahd());
    expect(pay).toMatchObject({ next: { payday: "2026-12-17", amount: 3000 }, late: { since: "2026-12-10", amount: 2400 } });
    expect(line(render(<SubPortalView data={abuFahd()} logoUrl={null} token="abcdefghijklmnop" />)))
      .toBe("موعد الصرف: كل خميس. الصرف الجاي الخميس 17 ديسمبر: 5,400.00 ر.س. (منها 2,400.00 ر.س. متأخرة من الخميس 10 ديسمبر)");
  });

  it("one amount on the payday, as the staff head (Sara, 4و): «اليوم» on Thursday itself", () => {
    const d = { ...abuFahd(), today: "2026-12-17" };
    expect(line(render(<SubPortalView data={d} logoUrl={null} token="abcdefghijklmnop" />)))
      .toBe("موعد الصرف: كل خميس. الصرف اليوم: 5,400.00 ر.س. (منها 2,400.00 ر.س. متأخرة من الخميس 10 ديسمبر)");
  });

  it("everything late: still the day it is paid, never a cut sentence", () => {
    const d = abuFahd([3000]);
    d.agreements[0].work = d.agreements[0].work.slice(0, 1);
    d.agreements[0].payments = [];
    expect(line(render(<SubPortalView data={d} logoUrl={null} token="abcdefghijklmnop" />)))
      .toBe("موعد الصرف: كل خميس. الصرف الجاي الخميس 17 ديسمبر: 2,400.00 ر.س. (متأخرة من الخميس 10 ديسمبر)");
  });

  it("nothing owed: the weekday only (criterion 4)", () => {
    expect(line(render(<SubPortalView data={abuFahd([5400])} logoUrl={null} token="abcdefghijklmnop" />))).toBe("موعد الصرف: كل خميس");
  });

  it("work entered late with an old date is not late on its first day (4d's rule)", () => {
    const d = abuFahd([4200]);
    d.agreements[0].work[2] = { ...d.agreements[0].work[2], work_date: "2026-12-01", recorded: "2026-12-16" };
    expect(portalPay(d)).toMatchObject({ late: null, next: { payday: "2026-12-17", amount: 1200 } });
  });

  it("in English: the same line, Western digits (criterion 12)", () => {
    const html = render(<SubPortalView data={abuFahd()} logoUrl={null} token="abcdefghijklmnop" />, "en");
    expect(line(html)).toMatch(/^Payday: every Thursday\. Next payday Thursday, December 17: SAR 5,400\.00 \(of which SAR 2,400\.00 overdue since Thursday, December 10\)$/);
  });
});

describe("his page: an increase is due from its own day (Abdulaziz, Dec 2026)", () => {
  it("2,400 paid, raised to 2,700 on Wednesday 16: 300 due Thursday 17, nothing late", () => {
    const d = { today: "2026-12-16", payday: 4, agreements: [{
      work: [{ work_date: "2026-12-07", recorded: "2026-12-07", amount: 2700, raises: [{ a: 300, d: "2026-12-16" }] }],
      payments: [{ amount: 2400 }],
    }] };
    expect(portalPay(d)).toMatchObject({ owed: 300, late: null, next: { payday: "2026-12-17", amount: 300 } });
  });
});
