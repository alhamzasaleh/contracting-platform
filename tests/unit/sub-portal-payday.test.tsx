import { describe, expect, it, vi } from "vitest";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_PAGE } from "@/app/dev/preview/sample-subs";
import { portalPay } from "@/lib/subcontractors/portal";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ").replace(/\s+/g, " ");
const line = (html: string) => text(html.match(/data-testid="sub-payday">([\s\S]*?)<\/p>/)?.[1] ?? "").trim();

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
      .toBe("موعد الصرف: كل خميس. الصرف الجاي الخميس 17 ديسمبر: 3,000.00 ر.س. · ومتأخر من قبل: 2,400.00 ر.س.");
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
    expect(line(html)).toMatch(/^Payday: every Thursday\. Next payday Thursday, December 17: SAR 3,000\.00 · plus late from before: SAR 2,400\.00$/);
  });
});
