import { describe, expect, it, vi } from "vitest";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SubStatementDocument, SubVoucherDocument } from "@/components/subcontractors/documents";
import { SAMPLE_SUBS, SAMPLE_SUB_LIST, SAMPLE_SUB_PAGE, SAMPLE_SUB_PAGE_RECEIPTS } from "@/app/dev/preview/sample-subs";
import { keepTime, newestUnanswered, receiptAsked, receiptError, receiptState, SUB_RECEIPT_CUTOFF } from "@/lib/subcontractors/receipt";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** Piece 5أ (Abdulaziz's sheet, Dec 2026): «استلمتها» / «ما وصلتني بعد» on his page, and where staff see it. */
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1;

describe("the rules", () => {
  it("a voucher says his confirmation, his report, or waiting — waiting only for vouchers issued after the piece was published", () => {
    expect(receiptState("2026-12-20T10:00:00Z", { status: "received", received_at: "2026-12-20T11:00:00Z", reported_at: null, note: null })).toBe("received");
    expect(receiptState("2026-12-01T10:00:00Z", { status: "reported", received_at: null, reported_at: "2026-12-02T11:00:00Z", note: null })).toBe("reported");
    expect(receiptState("2026-12-20T10:00:00Z", null)).toBe("awaiting");
    expect(receiptState(SUB_RECEIPT_CUTOFF, null)).toBe("awaiting");
    expect(receiptAsked("2026-12-20T10:00:00Z")).toBe(true);
    expect(receiptAsked("2026-12-01T10:00:00Z")).toBe(false);
    expect(receiptAsked(null)).toBe(false);
    // issued before: nobody is pressed for an answer
    expect(receiptState("2026-12-16T20:59:00Z", null)).toBe(null);
    expect(receiptState(undefined, null)).toBe(null);
  });
  it("the clay button goes to the newest voucher he hasn't answered at all — never one he reported (Sara), never an older one", () => {
    const p = (number: string, paid_on: string, status?: "received" | "reported") => ({ number, paid_on, at: `${paid_on}T08:00:00Z`, ack: status ? { status, received_at: null, reported_at: null, note: null } : null });
    expect(newestUnanswered([p("SP-1", "2026-12-18"), p("SP-2", "2026-12-20", "received"), p("SP-3", "2026-12-19", "reported")])).toBe("SP-1");
    expect(newestUnanswered([p("SP-2", "2026-12-20", "received"), p("SP-3", "2026-12-19", "reported")])).toBe(null);
    expect(newestUnanswered([p("SP-4", "2026-12-01")])).toBe(null);
  });
  it("«6:05 م» never splits from its time", () => {
    expect(keepTime("17 ديسمبر 2026، 6:05 م")).toBe("17 ديسمبر 2026، 6:05\u00a0م");
    expect(keepTime("Dec 17, 2026, 6:05 PM")).toBe("Dec 17, 2026, 6:05\u00a0PM");
  });
  it("the database's refusals in the page's words", () => {
    expect(receiptError("already received")).toBe("subReceiptAlready");
    expect(receiptError("already reported")).toBe("subReceiptReported");
    expect(receiptError("invalid note")).toBe("subReceiptNote");
    expect(receiptError("payment not found")).toBe("subReceiptNotFound");
    expect(receiptError("boom")).toBe("error");
  });
});

describe("his page", () => {
  it("each voucher he hasn't answered has «استلمتها» and «ما وصلتني بعد»; one clay button on the newest", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_RECEIPTS} logoUrl={null} token="previewtoken0001" />);
    expect(count(html, "sub-receipt-received")).toBe(1);
    expect(html).toContain("أكّدت استلامها في");
    // reported: his note, and he may still confirm — but not report again
    expect(count(html, "sub-receipt-reported")).toBe(1);
    expect(html).toContain("المبلغ ناقص 200");
    expect(count(html, "sub-receipt-yes")).toBe(2);
    expect(count(html, "sub-receipt-no")).toBe(1);
    // an older voucher: a quiet link, not two buttons (Sara)
    expect(count(html, "sub-receipt-link")).toBe(1);
    const yes = [...html.matchAll(/<button[^>]*data-testid="sub-receipt-yes"[^>]*>/g)].map((m) => m[0]);
    expect(yes.filter((b) => /bg-primary/.test(b))).toHaveLength(1);
    // «ما وصلتني بعد» is a framed button like the others, never bare text (Sara)
    const no = html.match(/<button[^>]*data-testid="sub-receipt-no"[^>]*>/)![0];
    expect(no).not.toMatch(/text-muted-foreground hover:bg-surface-2/);
  });
  it("his statement marks the confirmed voucher «أكّد استلامه» (never «استُلم»: the money's own day is the voucher's — Sara), nothing under the others", () => {
    const html = render(<SubStatementDocument org={{ name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null, logoUrl: null }} data={{ sub: { number: "SC-2026-001", name: "x", phone: null, iban: null, vat_number: null }, statement: SAMPLE_SUB_PAGE_RECEIPTS.statement, agreements: [], today: "2026-12-16" }} />);
    expect(count(html, "statement-received")).toBe(1);
    expect(html).toContain("أكّد استلامه 17 ديسمبر");
    expect(html).not.toContain("استُلم");
  });
  it("a voucher issued before the piece: a quiet link to confirm, no clay button", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="previewtoken0001" />);
    expect(count(html, "sub-receipt-link")).toBe(1);
    expect(count(html, "sub-receipt-yes")).toBe(0);
  });
});

describe("staff", () => {
  it("the card says confirmed (with the device, never the IP), reported (his note), waiting (new vouchers), and on a cancelled one that he had confirmed", () => {
    const html = render(<SubcontractorsView data={SAMPLE_SUBS} />);
    expect(html).toMatch(/data-testid="pay-receipt-received"[^>]*>[^<]*أكّد الاستلام[^<]*iPhone · Safari/);
    // a voucher issued after the piece, no answer: waiting; a cancelled one he had confirmed says so
    const g = SAMPLE_SUBS.agreements[0];
    const more = { ...SAMPLE_SUBS, agreements: [{ ...g, payments: [...g.payments, { id: "pn", number: "SP-2026-050", paid_on: "2026-12-18", amount: 100, method: "cash", reference: null, created_at: "2026-12-18T08:00:00Z" }], voids: [{ ...g.voids![0], received_at: "2026-12-17T18:20:00Z" }] }, ...SAMPLE_SUBS.agreements.slice(1)] };
    const h2 = render(<SubcontractorsView data={more} />);
    expect(h2).toContain('data-testid="pay-receipt-awaiting"');
    expect(h2).toContain('data-testid="void-was-received"');
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.id === "s5")!;
    const his = render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === "s5") }} />);
    expect(his).toContain('data-testid="pay-receipt-reported"');
    expect(his).toContain("المبلغ ناقص 500");
    // his report is in the head of his page too, and the voucher's message answers it — never «انصرف لك» (Sara, round 2)
    expect(his).toMatch(/data-testid="sub-head-reported"[^>]*>[^<]*يقول إن السند[^<]*SP-2026-004/);
    expect(his).toContain("ردّ على بلاغه");
    expect(his).not.toContain("أبلغه بالدفعة");
  });
  it("the list badges the subcontractor who says a voucher never reached him (Sara, round 2)", async () => {
    const { SubList } = await import("@/components/subcontractors/sub-list");
    const html = render(<SubList data={SAMPLE_SUB_LIST} />);
    expect(html).toMatch(/data-testid="sub-flag-reported"[^>]*>[^<]*يقول ما وصله[^<]*SP-2026-004/);
  });
  it("a voucher he says never reached him stays above the fold however old (Sara)", () => {
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.id === "s5")!;
    const g = SAMPLE_SUB_LIST.agreements.find((x) => x.subcontractor_id === "s5")!;
    // five newer work lines push the reported voucher below the first three movements
    const work = [1, 2, 3, 4, 5].map((d) => ({ id: `wx${d}`, work_date: `2026-12-2${d}`, quantity_m2: 1, percent: null, amount: 10, note: null, auto: false }));
    const html = render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: [{ ...g, work: [...g.work, ...work] }] }} />);
    const folded = html.split('data-testid="sub-moves-more"')[1] ?? "";
    expect(html).toContain('data-testid="pay-receipt-reported"');
    expect(folded).not.toContain('data-testid="pay-receipt-reported"');
  });
  it("the printed voucher carries his confirmation near the signatures, never on a cancelled copy", () => {
    const org = { name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null, logoUrl: null };
    const doc = { voucher: { number: "SP-2026-001", paid_on: "2026-11-22", amount: 1800, method: "transfer", reference: null, note: null, received_at: "2026-11-22T18:14:00Z" }, sub: { number: "SC-2026-001", name: "x", iban: null }, agreement: { contract: "C-2026-003", client: "y", scope: "z" } };
    expect(render(<SubVoucherDocument org={org} data={doc} />)).toContain('data-testid="voucher-received"');
    expect(render(<SubVoucherDocument org={org} data={{ ...doc, voucher: { ...doc.voucher, cancelled: { on: "2026-11-23" } } }} />)).not.toContain('data-testid="voucher-received"');
    expect(render(<SubVoucherDocument org={org} data={{ ...doc, voucher: { ...doc.voucher, received_at: null } }} />)).not.toContain('data-testid="voucher-received"');
  });
});

describe("finance is told (bell / WhatsApp text)", () => {
  it("a report names the voucher, its amount and his note; a confirmation after it closes the loop", async () => {
    const { whatsappText } = await import("@/lib/notifications");
    expect(whatsappText("sub_payment_not_received", { name: "مقاول الجبس", number: "SC-2026-004", voucher: "SP-2026-022", amount: 2500, note: "المبلغ ناقص 500" }))
      .toBe("مقاول الباطن مقاول الجبس (SC-2026-004) يقول السند SP-2026-022 (2,500 ر.س) ما وصله: المبلغ ناقص 500");
    expect(whatsappText("sub_payment_not_received", { name: "مقاول الجبس", voucher: "SP-2026-022", amount: 2500, received: true })).toContain("أكّد استلام السند SP-2026-022");
  });
});
