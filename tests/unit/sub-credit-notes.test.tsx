import { describe, expect, it, vi } from "vitest";
import { CreditDueLine, CreditNoteLine } from "@/components/subcontractors/sub-credit-notes";
import { SubStatementDocument } from "@/components/subcontractors/documents";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_LIST, SAMPLE_SUB_STATEMENT_CREDIT, sampleSubPageCredit } from "@/app/dev/preview/sample-subs";
import { creditInvoices, creditNoteError, creditPrefill, creditVatFits } from "@/lib/subcontractors/credit-notes";
import { inputVatSummary } from "@/lib/finance/input-vat";
import { subStatement } from "@/lib/subcontractors/statement";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/**
 * His credit note (piece 5ج-2, Abdulaziz's sheet). Example A: 400 m² × 15 before VAT cut to 380 m² after his
 * voucher of 6,900 (F-1207, VAT 900): his work carries 855, the advance's 45 is expected once closed / given back.
 */
const plain = (html: string) => html.replace(/[\u2066-\u2069\u2060\u200f\u00a0]/g, (c) => (c === "\u00a0" ? " " : ""));
const ORG = { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", city: "الرياض", logoUrl: null };

describe("the rules the dialog shares with the database", () => {
  it("prefills from the expected VAT at the rate (criterion 18: 300 + 45; 21: 782.60 + 117.39)", () => {
    expect(creditPrefill({ vat: 45, net: 300 }, 15)).toEqual({ net: 300, vat: 45 });
    // criterion 21: the database's 782.61 (900.00 ahead less its VAT), never 782.60 = 899.99
    expect(creditPrefill({ vat: 117.39, net: 782.61 }, 15)).toEqual({ net: 782.61, vat: 117.39 });
    // a figure that doesn't fit the rate is worked back
    expect(creditPrefill({ vat: 117.39, net: 700 }, 15)).toEqual({ net: 782.6, vat: 117.39 });
  });
  it("the VAT must match the rate within a halala (criteria 21–22)", () => {
    expect(creditVatFits(782.61, 117.39, 15)).toBe(true);
    expect(creditVatFits(782.6, 117.39, 15)).toBe(true);
    expect(creditVatFits(782.61, 117.41, 15)).toBe(false);
    expect(creditVatFits(300, 40, 15)).toBe(false);
  });
  it("his invoices a note may lower: with his number and VAT, less live notes on each", () => {
    const pays = [
      { id: "p1", number: "SP-1", paid_on: "2026-12-02", invoice_number: "F-1207", vat: 900 },
      { id: "p2", number: "SP-2", paid_on: "2026-12-05", invoice_number: null, vat: 300 },
      { id: "p3", number: "SP-3", paid_on: "2026-12-06", invoice_number: "F-1300", vat: 0 },
    ];
    expect(creditInvoices(pays).map((p) => [p.id, p.left])).toEqual([["p1", 900]]);
    expect(creditInvoices(pays, [{ payment_id: "p1", vat: 45, removed: false }, { payment_id: "p1", vat: 100, removed: true }]).map((p) => p.left)).toEqual([855]);
    expect(creditInvoices(pays, [{ payment_id: "p1", vat: 900, removed: false }])).toEqual([]);
  });
  it("maps the database's refusals (criteria 17, 22–25, 31)", () => {
    expect(creditNoteError("nothing expected")?.key).toBe("creditNothing");
    expect(creditNoteError("more than expected:45.00")).toEqual({ key: "creditOverExpected", amount: 45 });
    expect(creditNoteError("more than the invoice:12.50")).toEqual({ key: "creditOverInvoice", amount: 12.5 });
    expect(creditNoteError("vat rate")?.key).toBe("creditVatRate");
    expect(creditNoteError("invalid date")?.key).toBe("creditDate");
    expect(creditNoteError("number taken")?.key).toBe("creditNumberTaken");
    expect(creditNoteError("not registered")?.key).toBe("creditNotRegistered");
    expect(creditNoteError("note in a closed quarter")?.key).toBe("creditClosedQuarter");
    expect(creditNoteError("invalid invoice")?.key).toBe("creditInvoice");
    expect(creditNoteError("invalid file")?.key).toBe("invalid");
    expect(creditNoteError("something else")).toBeNull();
  });
});

describe("his card", () => {
  const g = SAMPLE_SUB_LIST.agreements.find((x) => x.id === "g14")!;
  it("says what is expected, on which invoice, with record + ask on WhatsApp for finance.manage (criterion 18)", () => {
    const html = plain(render(<CreditDueLine g={g} sub={{ name: "مؤسسة الجبس الحديث", phone: "966550001414" }} project="أبو فهد" orgName="مؤسسة لاست كوت" rate={15} actions={{ record: async () => ({ ok: true }) }} />));
    expect(html).toMatch(/ينتظر إشعاره الدائن: ضريبة 45\.00 ر\.س\.? على فاتورته F-1207/);
    expect(html).toContain('data-testid="credit-record"');
    expect(html).toContain("اطلبه بالواتساب");
  });
  it("without finance.manage: the line, no record button; nothing expected: nothing at all", () => {
    expect(render(<CreditDueLine g={g} sub={{ name: "x", phone: null }} project="" orgName="" rate={15} />)).not.toContain("credit-record");
    expect(render(<CreditDueLine g={{ ...g, credit_due: null }} sub={{ name: "x", phone: null }} project="" orgName="" rate={15} />)).toBe("");
  });
  it("a removed note stays with its reason; a live one in a closed quarter can't be removed", () => {
    const removed = plain(render(<ul><CreditNoteLine c={g.credit_notes![0]} canSeeFile remove={async () => ({ ok: true })} /></ul>));
    expect(removed).toContain("CN-0041");
    expect(removed).toContain("محذوف");
    expect(removed).toContain("رقم الإشعار غلط");
    expect(removed).not.toContain("credit-more");
    const closed = plain(render(<ul><CreditNoteLine c={{ ...g.credit_notes![0], removed: false, removed_on: null, removed_reason: null, closedQuarter: "2026-10-01" }} canSeeFile remove={async () => ({ ok: true })} /></ul>));
    expect(closed).toContain("داخل ربع ضريبة مقفل");
    expect(closed).not.toContain("credit-more");
    const live = render(<ul><CreditNoteLine c={{ ...g.credit_notes![0], removed: false, removed_on: null, removed_reason: null }} canSeeFile remove={async () => ({ ok: true })} /></ul>);
    expect(live).toContain("credit-more");
    expect(live).toContain("/api/sub-credit-notes/cn1");
  });
});

describe("the statement and his page (criteria 20, 32)", () => {
  it("his note is a line that moves no money: VAT −45.00 under the paid column, the balance unchanged", () => {
    const s = subStatement(
      [{ id: "g", contract: "C-1", client: "c", scope: "s" }],
      [{ agreement_id: "g", work_date: "2026-11-24", quantity_m2: 380, percent: null, amount: 6555, vat: 855, note: null }],
      [{ agreement_id: "g", number: "SP-1", paid_on: "2026-12-02", amount: 6900, method: "transfer", vat: 900, invoice_number: "F-1207" }],
      [], [],
      [{ agreement_id: "g", number: "SR-1", on: "2026-12-14", amount: 345, status: "live" }],
      [{ agreement_id: "g", number: "CN-0042", on: "2026-12-16", vat: 45, invoice_number: "F-1207" }],
    );
    const credit = s.rows.find((r) => r.kind === "credit")!;
    expect(credit).toMatchObject({ voucher: "CN-0042", vat: -45, earned: 0, paid: 0, back: 0, balance: 0, invoice: "F-1207" });
    expect(s.totals).toMatchObject({ balance: 0, paidVat: 900, creditVat: 45 });
    const html = plain(render(<SubStatementDocument org={ORG} data={SAMPLE_SUB_STATEMENT_CREDIT} />));
    expect(html).toContain("إشعاره الدائن");
    expect(html).toContain("CN-0042");
    // named as the note's VAT under the paid column (Sara, 5ج-2), and the formula names what he gave back (5ج-1 round 2)
    expect(html).toMatch(/ضريبة الإشعار − ?45\.00/);
    expect(html).toContain("نقصت بإشعاراته الدائنة 45.00");
    expect(html).toContain("ناقص إجمالي المدفوع زائد المقبوض منه");
  });
  it("his page: the note we wait for with the figures to write, then the one we recorded", () => {
    const waiting = plain(render(<SubPortalView data={sampleSubPageCredit(false)} logoUrl={null} token="previewtoken0001" />));
    expect(waiting).toContain("ننتظر منك إشعاراً دائناً على فاتورتك F-1207");
    expect(waiting).toMatch(/300\.00[\s\S]*45\.00[\s\S]*345\.00/);
    // why we ask, and where it goes (Sara, 5ج-2)
    expect(waiting).toMatch(/لأنك رجّعت 345\.00[\s\S]*SR-2026-003/);
    expect(waiting).toContain("أرسله لنا بالواتساب");
    const recorded = plain(render(<SubPortalView data={sampleSubPageCredit(true)} logoUrl={null} token="previewtoken0001" />));
    expect(recorded).not.toContain("ننتظر منك إشعاراً دائناً");
    expect(recorded).toContain("سجّلنا إشعارك الدائن CN-0042");
  });
});

describe("purchase VAT (criterion 20)", () => {
  it("his note lowers the quarter of its date, said apart under it", () => {
    const s = inputVatSummary([], [], "2027-02-01", [], "2026-01-01", [
      { id: "n", note_number: "CN-0042", note_date: "2027-01-10", recorded_at: "2027-01-10T08:00:00Z", net: 300, vat: 45, contract_id: "c", sub: { number: "SC-1", name: "x" }, sub_vat: "3", invoice_number: "F-1207", payment_number: "SP-1" },
    ]);
    const q = s.periods.find((p) => p.period === "2027-01-01")!;
    expect(q).toMatchObject({ amount: -45, credits: -45, creditSubs: [{ number: "SC-1", name: "x" }] });
  });
});
