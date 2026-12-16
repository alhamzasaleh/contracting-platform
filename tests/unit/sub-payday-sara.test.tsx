import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "next-intl";
import ar from "../../messages/ar.json";
import { SubList } from "@/components/subcontractors/sub-list";
import { SubDues } from "@/components/subcontractors/sub-dues";
import { SAMPLE_SUB_LIST } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ").replace(/\s+/g, " ");

/** Sara's review of piece 4d (Dec 2026). */
describe("the list", () => {
  it("«يُصرف» is no link-blue badge; on the payday it says «اليوم»; the weekday under the total", () => {
    const html = render(<SubList data={SAMPLE_SUB_LIST} />);
    const due = html.match(/<span[^>]*data-testid="sub-flag"[^>]*>يُصرف الخميس 17 ديسمبر<\/span>/)?.[0] ?? "";
    expect(due).not.toBe("");
    expect(due).not.toContain("info");
    expect(text(html)).toContain("الصرف كل خميس");
    expect(text(render(<SubList data={{ ...SAMPLE_SUB_LIST, today: "2026-12-17" }} />))).toContain("يُصرف اليوم");
  });
});

describe("his stage payments say their payday, late only once it passed", () => {
  const dues = [{ seq: 1, percent: 50, amount: 2775, event: "signing" as const, stage: null, due_at: "2026-12-13T08:00:00Z" }];
  it("owed since Sunday 13: paid Thursday 17, no warning yet", () => {
    const html = render(<SubDues dues={dues} paid={0} payday={4} today="2026-12-16" />);
    expect(text(html)).toContain("تُصرف الخميس 17 ديسمبر");
    expect(html).not.toContain("text-warning");
  });
  it("the Friday after: late", () => {
    const html = render(<SubDues dues={dues} paid={0} payday={4} today="2026-12-18" />);
    expect(text(html)).toContain("متأخرة من الخميس 17 ديسمبر");
    expect(html).toContain("text-danger");
  });
});

describe("Arabic counts", () => {
  const t = createTranslator({ locale: "ar", messages: ar });
  it("«100 يوم», «11 يوماً», «3 أيام»; the notice without «.،»", () => {
    expect(t("subs.flag_late", { date: "x", n: 100 })).toBe("متأخر من x (100 يوم)");
    expect(t("subs.flag_late", { date: "x", n: 11 })).toBe("متأخر من x (11 يوماً)");
    expect(t("subs.flag_late", { date: "x", n: 3 })).toBe("متأخر من x (3 أيام)");
    expect(t("notify.sub_payday_late", { n: 12, amount: "10.00 ر.س.", late: "2.00 ر.س." })).toBe("صرف مقاولي الباطن اليوم: 12 مقاولاً، المجموع 10.00 ر.س. ومنها متأخر 2.00 ر.س.");
  });
});

describe("a due settled by a repair deduction (piece 4هـ-2, integration review)", () => {
  const dues = [
    { seq: 1, percent: 30, amount: 900, event: "signing" as const, stage: null, due_at: "2026-12-01T09:00:00Z" },
    { seq: 2, percent: 70, amount: 2100, event: "stage" as const, stage: "التركيب", due_at: "2026-12-10T09:00:00Z" },
  ];
  it("paid by a voucher → «مدفوعة»; covered only with the deduction → said as such, never «مدفوعة»", () => {
    const html = render(<SubDues dues={dues} paid={600} taken={480} payday={4} today="2026-12-16" />);
    expect(html).toContain("سُوّيت بخصم تكلفة إصلاح");
    expect(html).not.toContain("مدفوعة");
    expect(render(<SubDues dues={dues} paid={900} taken={480} payday={4} today="2026-12-16" />)).toContain("مدفوعة");
    expect(render(<SubDues dues={dues} paid={600} taken={480} own payday={4} today="2026-12-16" />)).toContain("انخصمت من مستحقك");
  });
});
