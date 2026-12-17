import { describe, expect, it, vi } from "vitest";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SubStatementDocument, SubVoucherDocument } from "@/components/subcontractors/documents";
import { SAMPLE_SUB_PAGE, SAMPLE_SUB_PAGE_STAGES, SAMPLE_SUBS, SAMPLE_SUB_STATEMENT, SAMPLE_SUB_VOUCHER } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/**
 * One word, one figure (reviews of Dec 2026: «المستحق» meant the work done on one line and what is
 * left to pay on the next; the subcontractor paid in full read «المستحق لك 2,775»). Abdulaziz's
 * words: قيمة العقد · قيمة الأعمال المنفذة · إجمالي المدفوع · الرصيد المستحق / دفعات مقدمة (Saleh, 15 Dec 2026: «الرصيد المستحق» is colloquial — accounting terms) — on his own page
 * the same in the second person.
 */
describe("subcontractors: the words for his money", () => {
  const strings = (m: Record<string, unknown>) => Object.values(m).filter((v): v is string => typeof v === "string");

  it("the old «المستحق له / لك» (anything but «الرصيد المستحق له», Saleh's term) and «المتبقي للدفع» are gone from his screens and documents, both languages", () => {
    for (const ns of ["subs", "subPage", "voucher"] as const) {
      for (const s of strings(ar[ns])) expect(s, `${ns}: ${s}`).not.toMatch(/(?<!الرصيد )المستحق (له|لك)|المتبقي للدفع|مستحق الحين|الباقي (له|لك)|قيمة المنجز|قيمة منجز|مصروف (له|لك) مقدما|^المصروف/);
      for (const s of strings(en[ns])) expect(s, `${ns}: ${s}`).not.toMatch(/Owed to (him|you)|Due now/);
    }
    // the project file's subcontractors card speaks the same words (Munira, Dec 2026)
    for (const [k, s] of Object.entries(ar.projects).filter(([k]) => k.startsWith("subs"))) expect(s, `projects.${k}`).not.toMatch(/(?<!الرصيد )المستحق (له|لك)|المتبقي للدفع|الباقي (له|لك)|المنجز|^المصروف/);
  });

  it("the owner's card: agreed 6,000 · work done 4,200 · paid 1,800 · still owed to him 2,400 (SC-2026-001)", () => {
    const data = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.filter((g) => g.id === "g1"), subs: SAMPLE_SUBS.subs.filter((s) => s.id === "s1") };
    const html = render(<SubcontractorsView data={data} />);
    expect(html).toContain("قيمة الأعمال المنفذة");
    expect(html).toContain("إجمالي المدفوع");
    expect(html).toContain("الرصيد المستحق");
    expect(html).toMatch(/الرصيد المستحق[^<]*2,400/); // the badge
    expect(html).not.toMatch(/(?<!الرصيد )المستحق له/);
  });

  it("an order paid by stages: his payments due 2,775 · paid 2,775 · still owed 0 (SC-2026-003)", () => {
    const data = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.filter((g) => g.id === "g3"), subs: SAMPLE_SUBS.subs.filter((s) => s.id === "s3") };
    const html = render(<SubcontractorsView data={data} />);
    expect(html).toContain("الدفعات المستحقة");
    expect(html).toContain("الرصيد المستحق");
  });

  it("his page speaks to him: your work done 4,200 · paid to you 1,800 · still owed to you 2,400", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="abcdefghijklmnop" />);
    expect(html).toContain("قيمة أعمالك المنفذة");
    expect(html).toContain("إجمالي المدفوع لك");
    expect(html).toContain("رصيدك المستحق");
    expect(html).not.toMatch(/المستحق (له|لك)| له /);
    const stages = render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="abcdefghijklmnop" />);
    expect(stages).toContain("دفعاتك المستحقة");
    expect(stages).not.toContain("المستحق لك");
  });

  it("the statement names the same columns and its note", () => {
    const html = render(<SubStatementDocument org={{ name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, city: null, logoUrl: null }} data={SAMPLE_SUB_STATEMENT} />);
    expect(html).toContain("قيمة الأعمال المنفذة");
    expect(html).toContain("إجمالي المدفوع");
    expect(html).toContain("الرصيد المستحق");
    expect(html).toContain("الموجب رصيد مستحق للمقاول، والسالب لنا عنده (دفعات مقدمة)");
    expect(html).not.toMatch(/(?<!الرصيد )المستحق له/);
  });
});

import { afterWorkDeleted } from "@/lib/subcontractors";

/** Deleting work done asks first, with what it does to his account (Abdulaziz, criterion 17). */
describe("deleting work done", () => {
  const work = [
    { id: "w1", amount: 1800 },
    { id: "w2", amount: 2400 },
  ];
  it("w2 (160 m², 2,400) gone: work done 1,800, paid 1,800, still owed 0", () => {
    expect(afterWorkDeleted(work, 1800, "w2")).toEqual({ earned: 1800, paid: 1800, left: 0 });
  });
  it("then w1: paid 1,800 in advance (a negative left)", () => {
    expect(afterWorkDeleted([{ id: "w1", amount: 1800 }], 1800, "w1")).toEqual({ earned: 0, paid: 1800, left: -1800 });
  });
});

describe("the voucher says where his account on the project stood (piece 1)", () => {
  const org = { name: "مؤسسة لاست كوت", legal_name: null };
  const plain = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/[\u200e\u200f\u2060\u2066-\u2069]/g, "").replace(/\s+/g, " ");

  it("SP-2026-001: work done 4,200 · paid before 0 · left to him after it 2,400", () => {
    const text = plain(render(<SubVoucherDocument org={org} data={SAMPLE_SUB_VOUCHER} />));
    expect(text).toMatch(/قيمة الأعمال المنفذة حتى تاريخه 4,200\.00/);
    expect(text).toMatch(/المدفوع قبل هذا السند 0\.00/);
    expect(text).toMatch(/الرصيد المستحق بعد هذا السند 2,400\.00/);
  });

  it("paid ahead after it says so; an old voucher with no figures prints no lines", () => {
    const ahead = { ...SAMPLE_SUB_VOUCHER, voucher: { ...SAMPLE_SUB_VOUCHER.voucher, earned_then: 1000, paid_before: 0 } };
    expect(plain(render(<SubVoucherDocument org={org} data={ahead} />))).toMatch(/دفعات مقدمة بعد هذا السند 800\.00/);
    const old = { ...SAMPLE_SUB_VOUCHER, voucher: { ...SAMPLE_SUB_VOUCHER.voucher, earned_then: null, paid_before: null } };
    expect(render(<SubVoucherDocument org={org} data={old} />)).not.toContain("voucher-account");
  });
});

describe("a cancelled voucher (piece 1)", () => {
  const plain = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/[‎‏⁠⁦-⁩]/g, "").replace(/\s+/g, " ");

  it("the owner's card lists SP-2026-003 «ملغى» with its reason, and his totals don't count it", () => {
    const data = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.filter((g) => g.id === "g1"), subs: SAMPLE_SUBS.subs.filter((s) => s.id === "s1") };
    const text = plain(render(<SubcontractorsView data={data} />));
    expect(text).toContain("SP-2026-003");
    expect(text).toMatch(/أُلغي في .*مكرر، نفس حوالة SP-\u2060?2026-\u2060?001/);
    expect(text).toMatch(/إجمالي المدفوع 1,800\.00/);
    expect(text).toMatch(/الرصيد المستحق له \u200f?2,400\.00/);
  });

  it("only the owner gets the cancel button", () => {
    const data = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.filter((g) => g.id === "g1"), subs: SAMPLE_SUBS.subs.filter((s) => s.id === "s1") };
    const actions = { cancelPayment: async () => ({ ok: true }) } as never;
    expect(render(<SubcontractorsView data={data} actions={actions} />)).toContain('data-testid="voucher-more"');
    expect(render(<SubcontractorsView data={{ ...data, canCancel: false }} actions={actions} />)).not.toContain('data-testid="voucher-more"');
  });

  it("his page says it too, without counting it", () => {
    const text = plain(render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="abcdefghijklmnop" />));
    expect(text).toContain("SP-2026-003");
    expect(text).toContain("ملغى");
  });

  it("the printed voucher is stamped «ملغى» with the reason", () => {
    const doc = { ...SAMPLE_SUB_VOUCHER, voucher: { ...SAMPLE_SUB_VOUCHER.voucher, number: "SP-2026-003", cancelled: { on: "2026-11-23", reason: "مكرر" } } };
    expect(plain(render(<SubVoucherDocument org={{ name: "x", legal_name: null }} data={doc} />))).toMatch(/سند ملغى، لا يُعتدّ به · أُلغي في .*: مكرر/);
  });
});

describe("his copy of a cancelled voucher (integration review)", () => {
  const plain = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/[\u200e\u200f\u2060\u2066-\u2069]/g, "").replace(/\s+/g, " ");
  it("stamped across, the day only — never the owner's reason — and no account lines", () => {
    const doc = { ...SAMPLE_SUB_VOUCHER, voucher: { ...SAMPLE_SUB_VOUCHER.voucher, number: "SP-2026-003", earned_then: null, paid_before: null, cancelled: { on: "2026-11-23" } } };
    const html = render(<SubVoucherDocument org={{ name: "x", legal_name: null }} data={doc} />);
    expect(html).toContain('data-testid="voucher-void-mark"');
    expect(plain(html)).toMatch(/سند ملغى، لا يُعتدّ به · أُلغي في 23 نوفمبر 2026/);
    expect(html).not.toContain('data-testid="voucher-account"');
  });

  it("a stages agreement's voucher reads «الدفعات المستحقة حتى تاريخه»", () => {
    const doc = { ...SAMPLE_SUB_VOUCHER, voucher: { ...SAMPLE_SUB_VOUCHER.voucher, earned_then: 3000, paid_before: 1000 }, agreement: { ...SAMPLE_SUB_VOUCHER.agreement, schedule: "stages" } };
    expect(plain(render(<SubVoucherDocument org={{ name: "x", legal_name: null }} data={doc} />))).toContain("الدفعات المستحقة حتى تاريخه");
  });
});

describe("the project file's subcontractors card (Munira, Dec 2026: the new labels dropped their amounts)", () => {
  it("every label keeps its amount, in the approved words, both languages", async () => {
    const { ProjectView } = await import("@/components/projects/project-views");
    const { SAMPLE_PROJECT } = await import("@/app/dev/preview/sample-projects");
    const text = render(<ProjectView data={SAMPLE_PROJECT} />).replace(/<[^>]+>/g, " ").replace(/[‎‏⁠⁦-⁩]/g, "").replace(/\s+/g, " ");
    expect(text).toMatch(/قيمة عقد الباطن:? 6,000\.00/);
    expect(text).toMatch(/قيمة الأعمال المنفذة:? 4,200\.00/);
    expect(text).toMatch(/إجمالي المدفوع:? 1,800\.00/);
    for (const k of ["subsAgreed", "subsEarned", "subsPaid"] as const) {
      expect(ar.projects[k], k).toContain("{v}");
      expect(en.projects[k], k).toContain("{v}");
      expect(ar.projects[k], k).not.toMatch(/^المصروف/);
    }
  });
});

describe("paid beyond the work: the agreement card says «دفعات مقدمة» (Abdulaziz's match, Dec 2026)", () => {
  it("work 4,200 and paid 5,000 → «دفعات مقدمة 800», never «الرصيد المستحق له 0.00»", () => {
    const g = { ...SAMPLE_SUBS.agreements.find((x) => x.id === "g1")!, payments: [{ id: "p9", number: "SP-2026-009", paid_on: "2026-11-22", amount: 5000, method: "transfer", reference: null }], voids: [] };
    const data = { ...SAMPLE_SUBS, agreements: [g], subs: SAMPLE_SUBS.subs.filter((s) => s.id === "s1") };
    const text = render(<SubcontractorsView data={data} />).replace(/<[^>]+>/g, " ").replace(/[‎‏⁠⁦-⁩]/g, "").replace(/\s+/g, " ");
    expect(text).toMatch(/دفعات مقدمة 800\.00/);
    expect(text).not.toMatch(/الرصيد المستحق له 0\.00/);
  });
});
