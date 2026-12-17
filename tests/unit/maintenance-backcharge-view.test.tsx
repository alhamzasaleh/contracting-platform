import { describe, expect, it, vi } from "vitest";
import { MaintenanceBackcharges } from "@/components/projects/maintenance-backcharge";
import { MaintenanceForwards } from "@/components/projects/maintenance-forward";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_PAGE_MAINTENANCE, SAMPLE_SUB_STATEMENT_BACKCHARGE } from "@/app/dev/preview/sample-subs";
import type { MaintenanceItem } from "@/lib/data/maintenance";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ").replace(/\s+/g, " ");
const noop = async () => ({ ok: true as const });

/* Piece 4هـ-2 (Abdulaziz's example): MR-2026-014 declined by «مؤسسة الإتقان», fixed by our team for 480.00. */
const r: MaintenanceItem = {
  id: "m6", number: "MR-2026-014", contract: "C-2026-002", client: "أبو فهد", client_phone: null, body: "تشقق في دهان الجدار.", photos: [], source: "client",
  status: "resolved", assigned_to: null, covered: true, cost: 480, reply: null, internal_note: null, created_at: "2026-12-11T09:00:00Z", resolved_at: "2026-12-15T09:00:00Z", client_confirmed_at: null,
  forwards: [{ id: "f1", sub_id: "s7", sub_name: "مؤسسة الإتقان", sub_number: "SC-2026-007", body: "تشقق", status: "declined", visit_on: null, decline_reason: "مسافر", answered_at: "2026-12-13T09:00:00Z", done_at: null, done_photos: [], withdraw_reason: null, withdrawn_at: null, created_at: "2026-12-12T09:00:00Z" }],
  backcharges: [],
};
const bc = (status: "pending" | "approved" | "rejected" | "cancelled", extra = {}) => ({
  id: `b-${status}`, sub_id: "s7", sub_name: "مؤسسة الإتقان", amount: 480, note: null, status, auto: false, created_at: "2026-12-15T09:00:00Z",
  decided_at: status === "pending" ? null : "2026-12-16T09:00:00Z", cancelled_at: status === "cancelled" ? "2026-12-18T09:00:00Z" : null, cancel_reason: status === "cancelled" ? "اتفقنا يصلّح بنفسه المرة الجاية" : null, ...extra,
});
const all = { recordBackcharge: noop, decideBackcharge: noop, cancelBackcharge: noop };

describe("the repair's cost on the maintenance card (piece 4هـ-2)", () => {
  it("the button for finance once the repair is done, never for anyone else (sheet case 10: the field supervisor sees nothing)", () => {
    expect(text(render(<MaintenanceBackcharges r={r} rights={{ record: true, decide: false, owner: false }} actions={all} />))).toContain("خصم تكلفة الإصلاح من المقاول");
    expect(render(<MaintenanceBackcharges r={r} rights={{ record: false, decide: false, owner: false }} actions={all} />)).toBe("");
    expect(render(<MaintenanceBackcharges r={{ ...r, status: "in_progress" }} rights={{ record: true, decide: true, owner: true }} actions={all} />)).toBe("");
  });
  it("a waiting one: the owner approves or rejects it, finance may withdraw it; no second button for him", () => {
    const owner = text(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("pending")] }} rights={{ record: true, decide: true, owner: true }} actions={all} />));
    expect(owner).toContain("خصم 480.00 ر.س. من مستحق مؤسسة الإتقان");
    // he decides it: «بانتظار موافقتك», approve or reject, no third button (Sara)
    expect(owner).toContain("بانتظار موافقتك");
    expect(owner).toContain("اعتماد الخصم");
    expect(owner).not.toContain("سحب الخصم");
    expect(owner).not.toContain("خصم تكلفة الإصلاح من المقاول");
    const accountant = text(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("pending")] }} rights={{ record: true, decide: false, owner: false }} actions={all} />));
    expect(accountant).not.toContain("اعتماد الخصم");
    expect(accountant).toContain("بانتظار موافقة المالك");
    expect(accountant).toContain("سحب الخصم");
  });
  it("its subcontractor's name opens his page, as the forward line (integration review)", () => {
    const h = render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("approved")] }} rights={{ record: true, decide: true, owner: true }} actions={all} subLinks />);
    expect(h).toContain('data-testid="mr-backcharge-sub"');
    expect(h).toMatch(/href="\/projects\/subcontractors\/SC-/);
    expect(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("approved")] }} rights={{ record: true, decide: true, owner: true }} actions={all} />)).not.toContain("mr-backcharge-sub");
  });
  it("approved: only the owner cancels it; cancelled: its reason, and the button comes back", () => {
    expect(text(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("approved")] }} rights={{ record: true, decide: false, owner: false }} actions={all} />))).not.toContain("إلغاء الخصم");
    expect(text(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("approved", { auto: true })] }} rights={{ record: true, decide: true, owner: true }} actions={all} />))).toMatch(/اعتمده المالك مع الحفظ.*إلغاء الخصم/);
    const c = text(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("cancelled")] }} rights={{ record: true, decide: true, owner: true }} actions={all} />));
    expect(c).toContain("اتفقنا يصلّح بنفسه المرة الجاية");
    expect(c).toContain("خصم تكلفة الإصلاح من المقاول");
  });
});

describe("Sara's notes on the forward (4هـ-1)", () => {
  it("every step with its day, the visit with its weekday, and «اعتمد الإصلاح» once he finished", () => {
    const done = { ...r.forwards![0], status: "done" as const, decline_reason: null, visit_on: "2026-12-19", done_at: "2026-12-19T12:00:00Z" };
    const h = text(render(<MaintenanceForwards r={{ ...r, status: "in_progress", forwards: [done] }} canManage update={noop} />));
    expect(h).toContain("حُوّل السبت 12 ديسمبر");
    expect(h).toContain("قبل الأحد 13 ديسمبر");
    expect(h).toContain("زيارته السبت 19 ديسمبر");
    expect(h).toContain("اعتمد الإصلاح وأبلغ العميل");
    expect(h).not.toContain("تم الإصلاح»");
  });
  it("in English an Arabic name and reason never turn the line around", () => {
    const h = render(<MaintenanceForwards r={{ ...r, status: "in_progress" }} canManage />, "en");
    expect(h).toContain("⁨مؤسسة الإتقان⁩ declined: ⁨مسافر⁩");
  });
});

describe("his page: the deduction with its day, never our request number", () => {
  it("lists it and lowers his balance", () => {
    const h = text(render(<SubPortalView data={SAMPLE_SUB_PAGE_MAINTENANCE} logoUrl={null} token="t" />));
    expect(h).toContain("خصم إصلاح عيب في أعمالك");
    expect(h).toContain("خصومات إصلاح العيوب");
    expect(h).not.toMatch(/MR-20\d\d/);
    expect(h).toContain("عندك طلب صيانة ينتظر ردك");
  });
  // Sara (4هـ-2): he knows which defect each deduction was for, and the request he declined says it was taken
  it("names the defect of each deduction and marks the declined request it came from", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_MAINTENANCE} logoUrl={null} token="t" />);
    const h = text(html);
    expect(h).toContain("عن: فقاعات في دهان سقف المجلس.");
    expect(h).toContain("عن: تشقق في دهان جدار مدخل المجلس.");
    expect(h).toMatch(/انخصمت تكلفة إصلاحه من مستحقك: 300\.00/);
    expect(html.match(/data-testid="sub-maint-taken"/g)?.length).toBe(1);
  });
});

// Munira (second round): below zero because of a repair deduction is money he owes us, never «دفعات مقدمة»
describe("a balance below zero from a deduction", () => {
  it("the statement says «الرصيد المستحق لنا», a real payment ahead keeps «دفعات مقدمة»", async () => {
    const { SubStatementDocument } = await import("@/components/subcontractors/documents");
    const { subStatement } = await import("@/lib/subcontractors/statement");
    const org = { name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, city: null, logoUrl: null };
    const ag = [{ id: "a", contract: "C-2026-002", client: "أبو فهد", scope: "دهان" }];
    const work = [{ agreement_id: "a", work_date: "2026-12-01", quantity_m2: 10, percent: null, amount: 300, note: null }];
    const doc = (statement: ReturnType<typeof subStatement>) => ({ ...SAMPLE_SUB_STATEMENT_BACKCHARGE, statement });
    const taken = text(render(<SubStatementDocument org={org} data={doc(subStatement(ag, work, [], [], [{ agreement_id: "a", on: "2026-12-05", amount: 480, status: "approved" }]))} />));
    expect(taken).toContain("الرصيد المستحق لنا");
    expect(taken).not.toContain("دفعات مقدمة");
    const ahead = text(render(<SubStatementDocument org={org} data={doc(subStatement(ag, work, [{ agreement_id: "a", number: "SP-2026-030", paid_on: "2026-12-02", amount: 500, method: "cash" }]))} />));
    expect(ahead).toContain("دفعات مقدمة");
  });
});

/* Piece 4هـ-3: a registered subcontractor — our VAT on the line, our invoice / credit note (finance.view links), the
   company's own cost card counts the cost before VAT. */
describe("a registered subcontractor's deduction (piece 4هـ-3)", () => {
  const taxed = (status: "approved" | "cancelled", extra = {}) => bc(status, { amount: 552, net: 480, vat: 72, invoice: "INV-2026-008", ...extra });
  it("the line says the split and our invoice; a link only with finance.view", () => {
    const withDocs = render(<MaintenanceBackcharges r={{ ...r, backcharges: [taxed("approved")] }} rights={{ record: true, decide: true, owner: true, invoices: true }} actions={all} />);
    expect(text(withDocs)).toContain("552.00");
    expect(text(withDocs)).toMatch(/552\.00 ر\.س\.? \(480\.00 \+ ضريبة 72\.00\)/);
    expect(text(withDocs)).toContain("فاتورتنا INV-2026-008");
    expect(withDocs).toContain('href="/invoices/INV-2026-008"');
    const noDocs = render(<MaintenanceBackcharges r={{ ...r, backcharges: [taxed("approved")] }} rights={{ record: true, decide: true, owner: true }} actions={all} />);
    expect(text(noDocs)).toContain("INV-2026-008");
    expect(noDocs).not.toContain("/invoices/INV-2026-008");
    const cancelled = render(<MaintenanceBackcharges r={{ ...r, backcharges: [taxed("cancelled", { credit_note: "CN-2026-002" })] }} rights={{ record: true, decide: true, owner: true, invoices: true }} actions={all} />);
    expect(cancelled).toContain('href="/print/credit-notes/CN-2026-002"');
  });

  it("approving a registered one says it issues our invoice; one currency sign on the line; a cancelled one struck (Sara)", () => {
    const pending = text(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("pending", { amount: 552, net: 480, vat: 72, taxed: true })] }} rights={{ record: true, decide: true, owner: true }} actions={all} />));
    expect(pending).toContain("اعتماد وإصدار الفاتورة");
    expect(pending).toContain("وتصدر له فاتورة ضريبية");
    expect(pending).toMatch(/خصم 552\.00 ر\.س\.? \(480\.00 \+ ضريبة 72\.00\)/);
    const plainOne = text(render(<MaintenanceBackcharges r={{ ...r, backcharges: [bc("pending")] }} rights={{ record: true, decide: true, owner: true }} actions={all} />));
    expect(plainOne).toContain("اعتماد الخصم");
    expect(plainOne).not.toContain("فاتورة ضريبية");
    const cancelled = render(<MaintenanceBackcharges r={{ ...r, backcharges: [taxed("cancelled", { credit_note: "CN-2026-002" })] }} rights={{ record: true, decide: true, owner: true, invoices: true }} actions={all} />);
    expect(cancelled).toMatch(/class="[^"]*line-through[^"]*">خصم/);
    expect(cancelled).toMatch(/href="\/print\/credit-notes\/CN-2026-002"[^>]*target="_blank"|target="_blank"[^>]*href="\/print\/credit-notes\/CN-2026-002"/);
  });

  it("the company's repairs cost card takes off the cost before VAT, never our VAT", async () => {
    const { MaintenanceView } = await import("@/components/projects/maintenance-view");
    const year = String(new Date().getFullYear());
    const req = { ...r, created_at: `${year}-01-15T09:00:00Z`, backcharges: [taxed("approved")] };
    const html = render(<MaintenanceView data={{ canManage: true, canSeeCost: true, members: [], names: {}, requests: [req], warranties: [] } as never} focus={null} contract={null} actions={{} as never} />);
    const k = /data-testid="k-cost"[^>]*>([^<]*)</.exec(html)?.[1] ?? "";
    expect(text(k)).toMatch(/^0\.00 ر\.س\.?$/);
  });
});
