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
  it("one clay button: money late before a review (Sara, 4d: the list puts late first); a review before money not yet late", () => {
    expect(next(page("SC-2026-002"))).toContain("تسجيل دفعة");
    expect(page("SC-2026-002")).toContain('data-testid="agreement-review"');
    // nothing late: the review first
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.number === "SC-2026-002")!;
    const own = SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id).map((g) => ({ ...g, work: g.work.map((w) => ({ ...w, work_date: "2026-12-14" })) }));
    expect(next(render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: own }} />))).toContain("راجع الاتفاقية");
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
    // still owed for work of Sat 28 Nov: its payday, Thursday 3 Dec, passed (piece 4d)
    expect(html).toMatch(/data-testid="sub-head-late"[^>]*>كله متأخر من الخميس 3 ديسمبر \(12 يوماً\)/);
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
  const withLink = (expires_at: string | null, extend = false) => {
    const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-005")!;
    const data = { ...SAMPLE_SUB_LIST, canManage: true, allProjects: true, links: expires_at ? [{ subcontractor_id: sub.id, created_at: "2026-12-01T07:00:00Z", expires_at }] : [], subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
    const noop = async () => ({ ok: true as const });
    return render(<SubcontractorsView single data={data} actions={extend ? ({ extendLink: async () => ({ ok: true as const, data: { until: "2027-03-16", changed: true } }), issueLink: noop } as never) : undefined} />);
  };
  // piece 4ح: «مدّد الرابط 90 يوم» keeps the same link — live or expired, never when there is none
  it("offers to extend a live or an expired link (outline); none at its longest, never a disabled button repeating the date (Sara)", () => {
    const end90 = new Date(Date.parse(`${new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)}T00:00:00+03:00`) + 91 * 86_400_000).toISOString();
    expect(withLink(new Date(Date.now() + 20 * 86_400_000).toISOString(), true)).toContain("مدّد الرابط 90 يوماً");
    expect(withLink("2026-12-01T21:00:00Z", true)).toContain("مدّد الرابط 90 يوماً");
    expect(withLink(end90, true)).not.toContain('data-testid="sub-link-extend"');
    expect(withLink(null, true)).not.toContain("مدّد الرابط");
    // an expired one: a new link says it cancels the old (the extend comes first — Sara)
    expect(withLink("2026-12-01T21:00:00Z", true)).toContain("رابط جديد (يلغي القديم)");
  });
  it("an expired link is said with its day and asks for a new one; no reminder of a dead link", () => {
    const html = withLink("2026-12-01T21:00:00Z");
    expect(html).toContain("انتهى رابطه في");
    expect(html).not.toContain("تذكير بالواتساب");
  });
  it("a live link says until when, without explaining how the system extends it (Sara, 4ح)", () => {
    const html = withLink(new Date(Date.now() + 60 * 86_400_000).toISOString());
    expect(html).toContain("الرابط شغّال حتى");
    expect(html).not.toContain("ويتمدّد مع كل عمل");
  });
  it("ending within a week while he works: the days left, asks to extend the same link (piece 4ح), no reminder", () => {
    const html = withLink(new Date(Date.now() + 5 * 86_400_000).toISOString());
    expect(html).toContain("ينتهي رابطه خلال");
    expect(html).toContain("مدّده ويبقى نفس الرابط");
    expect(html).not.toContain("تذكير بالواتساب");
  });
  it("its last day: «ينتهي رابطه اليوم», never «خلال 0»", () => {
    const end = new Date(Date.now() + 3 * 3600_000);
    end.setUTCHours(21, 0, 0, 0); // Riyadh midnight after today
    if (end.getTime() <= Date.now()) end.setUTCDate(end.getUTCDate() + 1);
    const html = withLink(end.toISOString());
    expect(html).toContain("ينتهي رابطه اليوم");
    expect(html).not.toContain("خلال 0");
  });
  it("never says «حركة»", () => {
    const html = withLink(new Date(Date.now() + 60 * 86_400_000).toISOString());
    expect(html).not.toContain("حركة");
  });
});

describe("expired link of someone with nothing running (Sara)", () => {
  it("said in the normal colour: nothing to chase", () => {
    const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-005")!;
    const data = { ...SAMPLE_SUB_LIST, canManage: true, allProjects: true, links: [{ subcontractor_id: sub.id, created_at: "2026-09-01T07:00:00Z", expires_at: "2026-12-01T21:00:00Z" }], subs: [sub], agreements: [] };
    const html = render(<SubcontractorsView single data={data} />);
    const line = html.slice(html.indexOf('data-testid="sub-link-state"') - 120, html.indexOf('data-testid="sub-link-state"'));
    expect(line).not.toContain("text-warning");
  });
});

describe("a landline: no WhatsApp, no tel:+0 (Sara, round 2)", () => {
  const withPhone = (phone: string | null) => {
    const sub = { ...SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-005")!, phone };
    const data = { ...SAMPLE_SUB_LIST, canManage: true, allProjects: true, links: [{ subcontractor_id: sub.id, created_at: "2026-12-01T07:00:00Z", expires_at: new Date(Date.now() + 60 * 86_400_000).toISOString() }], subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
    return render(<SubcontractorsView single data={data} />);
  };
  it("the call link dials it as typed; no wa.me link at all", () => {
    const html = withPhone("0114567890");
    expect(html).toContain('href="tel:0114567890"');
    expect(html).not.toContain("tel:+0");
    expect(html).not.toContain("wa.me/0");
  });
  it("his link card says to copy the link instead", () => {
    expect(withPhone("0114567890")).toContain('data-testid="sub-link-no-wa"');
    expect(withPhone("966557778888")).not.toContain('data-testid="sub-link-no-wa"');
  });
  it("the landline line shows it as people write it", () => {
    expect(withPhone("0114567890")).toContain("011 456 7890");
  });
});

describe("his link card says one thing by his phone (Sara, round 3)", () => {
  const card = (phone: string | null, links: { subcontractor_id: string; created_at: string; expires_at: string }[] = []) => {
    const sub = { ...SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-005")!, phone };
    const data = { ...SAMPLE_SUB_LIST, canManage: true, allProjects: true, links: links.map((l) => ({ ...l, subcontractor_id: sub.id })), subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
    const html = render(<SubcontractorsView single data={data} />);
    return html.slice(html.indexOf('data-testid="sub-link"'));
  };
  it("no link and no WhatsApp: one sentence, never «بالواتساب»", () => {
    const html = card("0114567890");
    expect(html).toContain("أنشئه وانسخه وأرسله له بطريقة ثانية");
    expect(html).not.toContain("بالواتساب");
    expect(html).not.toContain('data-testid="sub-link-no-wa"');
  });
  it("no phone at all: «ما له جوال», not «رقمه ما يوصله»", () => {
    const html = card(null, [{ subcontractor_id: "", created_at: "2026-12-01T07:00:00Z", expires_at: new Date(Date.now() + 60 * 86_400_000).toISOString() }]);
    expect(html).toContain("ما له جوال، انسخ الرابط");
    expect(html).not.toContain("رقمه ما يوصله");
  });
  it("an ended link: «رابط جديد»", () => {
    const html = card("966557778888", [{ subcontractor_id: "", created_at: "2026-09-01T07:00:00Z", expires_at: "2026-12-01T21:00:00Z" }]);
    expect(html).toContain("رابط جديد");
    expect(html).not.toContain("إنشاء رابط");
  });
});

describe("the landline warning (Sara, round 3)", () => {
  it("no repeated number, normal weight", () => {
    const sub = { ...SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-005")!, phone: "0114567890" };
    const html = render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) }} />);
    const at = html.indexOf('data-testid="sub-no-phone"');
    const line = html.slice(html.lastIndexOf("<p", at), html.indexOf("</p>", at));
    expect(line).not.toContain("011 456 7890");
    expect(line).not.toContain("font-semibold");
  });
});

// Sara's review of 4d: one amount to pay, as the payday notice; «اليوم» on the payday itself
describe("his head says what is paid on the payday", () => {
  const plain = (html: string) => (html.match(/data-testid="sub-head-pay"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/[\u2060\u200f\u200e\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");
  const mixed = (today: string) => {
    const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === "SC-2026-001")!;
    const own = SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id);
    const agreements = own.map((g, i) => (i === 0 ? { ...g, work: [...g.work, { id: "wx", work_date: "2026-12-13", quantity_m2: 200, percent: null, amount: 3000, note: null, auto: false }] } : g));
    return render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, today, subs: [sub], agreements }} />);
  };
  it("late and the next payday together: the whole amount, of which what is late (5,400 = 3,000 + 2,400)", () => {
    expect(plain(mixed("2026-12-15"))).toBe("يُصرف الخميس 17 ديسمبر: 5,400.00 ر.س. (منها متأخر 2,400.00 ر.س. من الخميس 26 نوفمبر)");
  });
  it("on the payday: «يُصرف اليوم»", () => {
    expect(plain(mixed("2026-12-17"))).toBe("يُصرف اليوم: 5,400.00 ر.س. (منها متأخر 2,400.00 ر.س. من الخميس 26 نوفمبر)");
  });
});
