import { describe, expect, it, vi } from "vitest";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SAMPLE_SUB_LIST } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** His page under «المشاريع» (piece 3, Sara / Munira, Dec 2026). */
const page = (number: string, over: Partial<typeof SAMPLE_SUB_LIST> = {}) => {
  const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === number)!;
  const data = { ...SAMPLE_SUB_LIST, ...over, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
  return render(<SubcontractorsView single data={data} />);
};
const next = (html: string) => html.match(/data-testid="sub-next"[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? null;

describe("his page", () => {
  it("one clay button: review an agreement flagged by an addendum before anything else", () => {
    expect(next(page("SC-2026-002"))).toContain("راجع الاتفاقية");
  });
  it("else pay what he is owed; nothing owed, no clay button", () => {
    expect(next(page("SC-2026-001"))).toContain("تسجيل دفعة");
    expect(next(page("SC-2026-005"))).toBe(null);
  });
  it("the addendum's document is linked only with its page's permission (quotes.view)", () => {
    expect(page("SC-2026-002", { projectLinks: { contracts: true, projects: true } })).toContain('data-testid="agreement-review-doc"');
    const without = page("SC-2026-002", { projectLinks: { contracts: false, projects: true } });
    expect(without).toContain('data-testid="agreement-review"');
    expect(without).not.toContain('data-testid="agreement-review-doc"');
  });
  it("a stopped subcontractor: «موقوف» in the head, no new agreement nor new work; payment and statement stay", () => {
    const html = page("SC-2026-004");
    expect(html).toContain('data-testid="sub-head-stopped"');
    expect(html).not.toContain("اتفاقية على مشروع");
    expect(html).not.toContain("تسجيل أعمال منفذة");
    expect(html).toContain("كشف الحساب");
    // still owed for work of 28 Nov, said in the head as on the list
    expect(html).toMatch(/data-testid="sub-head-late"[^>]*>مستحق له من 17 يوماً/);
    // what he is owed on his closed agreement is paid from the head (Munira)
    expect(next(html)).toContain("تسجيل دفعة");
  });
  it("paid ahead reads «لنا عنده», in another colour than what we owe him", () => {
    const html = page("SC-2026-005");
    expect(html).toContain("لنا عنده (دفعات مقدمة)");
    expect(html).toMatch(/data-testid="sub-head-amount"[^>]*class="[^"]*text-sand|class="[^"]*text-sand[^"]*"[^>]*data-testid="sub-head-amount"/);
    expect(page("SC-2026-001")).not.toContain("text-sand");
  });
  it("owed on one project but paid ahead more on another: «لنا عنده», no pay button in the head (Munira)", () => {
    const g5 = SAMPLE_SUB_LIST.agreements.find((g) => g.id === "g5")!;
    const owing = { ...g5, id: "g5b", contract_id: "k0", work: [{ ...g5.work[0], id: "w9", amount: 500 }], payments: [] };
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.number === "SC-2026-005")!;
    const html = render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: [g5, owing] }} />);
    expect(html).toContain("لنا عنده (دفعات مقدمة)");
    expect(next(html)).toBe(null);
  });
});

describe("no contact phone on his page (piece 4a)", () => {
  const withPhone = (phone: string | null) => {
    const sub = { ...SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-005")!, phone };
    const data = { ...SAMPLE_SUB_LIST, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
    return render(<SubcontractorsView single data={data} />);
  };
  it("working on a project with no phone WhatsApp can reach: said under his head", () => {
    expect(withPhone(null)).toContain('data-testid="sub-no-phone"');
    expect(withPhone(null)).toContain("ما له جوال واتساب");
    expect(withPhone("0112345678")).toContain("ما يوصله واتساب");
  });
  it("with a mobile: nothing said", () => {
    expect(withPhone("966557778888")).not.toContain('data-testid="sub-no-phone"');
  });
});

describe("his page link on his card (piece 4b)", () => {
  const withLink = (expires_at: string) => {
    const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-005")!;
    const data = { ...SAMPLE_SUB_LIST, canManage: true, allProjects: true, links: [{ subcontractor_id: sub.id, created_at: "2026-12-01T07:00:00Z", expires_at }], subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
    return render(<SubcontractorsView single data={data} />);
  };
  it("an expired link is said with its day and asks for a new one; no reminder of a dead link", () => {
    const html = withLink("2026-12-01T21:00:00Z");
    expect(html).toContain("انتهى رابطه في");
    expect(html).not.toContain("تذكير بالواتساب");
  });
  it("a live link says until when and that it is extended", () => {
    const html = withLink(new Date(Date.now() + 60 * 86_400_000).toISOString());
    expect(html).toContain("ويتمدّد مع كل حركة على حسابه");
  });
  it("ending within two weeks while he works: the days left", () => {
    expect(withLink(new Date(Date.now() + 5 * 86_400_000).toISOString())).toContain("ينتهي رابطه خلال");
  });
});
