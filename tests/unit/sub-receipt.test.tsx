import { describe, expect, it, vi } from "vitest";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SubStatementDocument, SubVoucherDocument } from "@/components/subcontractors/documents";
import { SAMPLE_SUBS, SAMPLE_SUB_LIST, SAMPLE_SUB_PAGE, SAMPLE_SUB_PAGE_RECEIPTS } from "@/app/dev/preview/sample-subs";
import { newestUnanswered, receiptError, receiptState, SUB_RECEIPT_CUTOFF } from "@/lib/subcontractors/receipt";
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
    // issued before: nobody is pressed for an answer
    expect(receiptState("2026-12-16T20:59:00Z", null)).toBe(null);
    expect(receiptState(undefined, null)).toBe(null);
  });
  it("the clay button goes to the newest voucher he hasn't confirmed (a reported one too)", () => {
    const p = (number: string, paid_on: string, status?: "received" | "reported") => ({ number, paid_on, ack: status ? { status, received_at: null, reported_at: null, note: null } : null });
    expect(newestUnanswered([p("SP-1", "2026-12-01"), p("SP-2", "2026-12-10", "received"), p("SP-3", "2026-12-05", "reported")])).toBe("SP-3");
    expect(newestUnanswered([p("SP-2", "2026-12-10", "received")])).toBe(null);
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
    const yes = [...html.matchAll(/<button[^>]*data-testid="sub-receipt-yes"[^>]*>/g)].map((m) => m[0]);
    expect(yes.filter((b) => /bg-primary/.test(b))).toHaveLength(1);
  });
  it("his statement marks the confirmed voucher «استُلم», nothing under the others", () => {
    const html = render(<SubStatementDocument org={{ name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, vat_number: null, city: null, address: null, signatory_name: null, signatory_title: null, logoUrl: null }} data={{ sub: { number: "SC-2026-001", name: "x", phone: null, iban: null, vat_number: null }, statement: SAMPLE_SUB_PAGE_RECEIPTS.statement, agreements: [], today: "2026-12-16" }} />);
    expect(count(html, "statement-received")).toBe(1);
    expect(html).toContain("استُلم");
  });
  it("the main page still shows his voucher with the buttons (nothing answered)", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="previewtoken0001" />);
    expect(count(html, "sub-receipt-yes")).toBe(1);
  });
});

describe("staff", () => {
  it("the card says confirmed (with the device, never the IP), reported (his note), waiting (new vouchers), and on a cancelled one that he had confirmed", () => {
    const html = render(<SubcontractorsView data={SAMPLE_SUBS} />);
    expect(html).toMatch(/data-testid="pay-receipt-received"[^>]*>[^<]*أكّد الاستلام[^<]*iPhone · Safari/);
    expect(html).toContain('data-testid="pay-receipt-awaiting"');
    const sub = SAMPLE_SUB_LIST.subs.find((x) => x.id === "s5")!;
    const his = render(<SubcontractorsView single data={{ ...SAMPLE_SUB_LIST, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === "s5") }} />);
    expect(his).toContain('data-testid="pay-receipt-reported"');
    expect(his).toContain("المبلغ ناقص 500");
    expect(html).toContain('data-testid="void-was-received"');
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
