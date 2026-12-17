import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SubReceiptDocument } from "@/components/subcontractors/documents";
import { SAMPLE_SUB_RECEIPT } from "@/app/dev/preview/sample-subs";
import { moveHref } from "@/lib/finance/cash";
import { owedUsOn, owedUsOverall, receiptAbout, receiptError, receiptMax, receiptTarget, SUB_RECEIPT_RE } from "@/lib/subcontractors/receipts";
import { paidOf, receivedOf, subStatement, subTotals } from "@/lib/subcontractors/statement";
import { amountInWords } from "@/lib/tafqeet";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/**
 * A receipt voucher (SR-) for money a subcontractor gives back (piece 5ج-1, Abdulaziz's sheet).
 * Example أ: 15/m² × 400 m², paid 6,000, his work trimmed to 380 m² (5,700) → he holds 300 of ours.
 */
const plain = (html: string) => html.replace(/[⁠‏]/g, "");
const ORG = { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010123456", city: "الرياض", signatory_name: "صالح", signatory_title: "المدير", logoUrl: null };
const A = { id: "g1", basis: "per_m2" as const, rate: 15, quantity_m2: 400, work: [{ amount: 5700 }], payments: [{ amount: 6000 }], backcharges: [] as { amount: number; status: string }[], receipts: [] as { amount: number; status: string }[] };

describe("what he owes us", () => {
  it("example أ: 300 on the agreement and overall; the receipt settles money paid ahead", () => {
    expect(owedUsOn(A)).toBe(300);
    expect(owedUsOverall([A])).toBe(300);
    expect(receiptMax(A, [A])).toBe(300);
    expect(receiptTarget([A])).toBe(A);
    expect(receiptAbout(A)).toBe("refund");
  });
  it("a live receipt lowers it, a cancelled one doesn't", () => {
    const g = { ...A, receipts: [{ amount: 120, status: "live" }, { amount: 50, status: "cancelled" }] };
    expect(receivedOf([g])).toBe(120);
    expect(paidOf([g])).toBe(5880);
    expect(owedUsOn(g)).toBe(180);
    const done = { ...A, receipts: [{ amount: 300, status: "live" }] };
    expect(owedUsOn(done)).toBe(0);
    expect(receiptTarget([done])).toBeNull();
  });
  it("his other project's dues come off it (overall), so the most is the smaller", () => {
    const other = { ...A, id: "g2", work: [{ amount: 1000 }], payments: [{ amount: 800 }], receipts: [] };
    expect(owedUsOverall([A, other])).toBe(100);
    expect(receiptMax(A, [A, other])).toBe(100);
    // he is owed more elsewhere than he holds here: nothing to receive
    const more = { ...other, payments: [{ amount: 500 }] };
    expect(receiptTarget([A, more])).toBeNull();
  });
  it("a repair taken off him after he was paid in full: about = repair", () => {
    const g = { work: [{ amount: 1200 }], payments: [{ amount: 1200 }], backcharges: [{ amount: 180, status: "approved" }], receipts: [{ amount: 100, status: "live" }] };
    expect(owedUsOn(g)).toBe(80);
    expect(receiptAbout(g)).toBe("repair");
  });
  it("the database's refusals → the screen's words", () => {
    expect(receiptError("more than he owes us:300.00")).toBe("receiptOverAll");
    expect(receiptError("more than owed here:120.00")).toBe("receiptOverHere");
    expect(receiptError("future date")).toBe("futureDate");
    expect(receiptError("key changed")).toBe("receiptKeyChanged");
    expect(receiptError("invalid amount")).toBe("invalid");
    expect(receiptError("already cancelled")).toBe("subReceiptAlreadyCancelled");
    expect(receiptError("something else")).toBeNull();
    expect(SUB_RECEIPT_RE.test("SR-2026-001")).toBe(true);
    expect(SUB_RECEIPT_RE.test("SP-2026-001")).toBe(false);
  });
});

describe("his account with a receipt", () => {
  const ag = [{ id: "g1", contract: "C-2026-001", client: "خالد", scope: "دهانات", stages: false }];
  const work = [{ agreement_id: "g1", work_date: "2026-11-30", quantity_m2: 380, percent: null, amount: 5700, note: null }];
  const pays = [{ agreement_id: "g1", number: "SP-2026-001", paid_on: "2026-11-01", amount: 6000, method: "transfer" }];
  it("the statement: his vouchers stay «paid», what he gave back has its own column (Sara); balance back to 0", () => {
    const st = subStatement(ag, work, pays, [], [], [{ agreement_id: "g1", number: "SR-2026-001", on: "2026-12-10", amount: 300, status: "live" }]);
    const r = st.rows.find((x) => x.kind === "receipt")!;
    expect(r.voucher).toBe("SR-2026-001");
    expect([r.paid, r.back]).toEqual([0, 300]);
    expect(st.totals).toMatchObject({ paid: 6000, back: 300, balance: 0 });
  });
  it("a cancelled receipt is listed and moves nothing", () => {
    const st = subStatement(ag, work, pays, [], [], [{ agreement_id: "g1", number: "SR-2026-001", on: "2026-12-10", amount: 300, status: "cancelled" }]);
    expect(st.rows.find((x) => x.kind === "receipt_void")!.paid).toBe(0);
    expect(st.totals).toMatchObject({ back: 0, balance: -300 });
  });
  it("his totals: the net for the math, his vouchers and what he gave back to show", () => {
    const t = subTotals([{ ...A, work: [{ amount: 5700, quantity_m2: 380 }], receipts: [{ amount: 300, status: "live" }] }]);
    expect(t).toMatchObject({ paid: 5700, vouchers: 6000, received: 300, due: 0 });
  });
});

describe("the printed receipt voucher", () => {
  it("amount in words, what it settled, his account after it; our signature only", () => {
    expect(amountInWords(345, "ar")).toContain("ثلاثمائة وخمسة وأربعون");
    const html = plain(render(<SubReceiptDocument org={ORG} data={SAMPLE_SUB_RECEIPT} />));
    expect(html).toContain("SR-2026-001");
    expect(html).toContain(amountInWords(100, "ar"));
    expect(html).toMatch(/data-testid="receipt-about"[^>]*>[^<]*إصلاح/);
    // 1,200 earned − 1,200 paid − 180 taken + 100 this receipt → he still holds 80.00 of ours; the sum is on the paper (Sara)
    expect(html).toMatch(/data-testid="receipt-this"[^>]*>100\.00/);
    expect(html).toMatch(/data-testid="receipt-after"[^>]*>80\.00/);
    expect(html).toContain("طريقة القبض");
    expect(html).not.toContain("طريقة الصرف");
    expect(html).toContain("receipt-sign");
  });
  it("a cancelled one: stamped, no account lines, no signature line", () => {
    const html = plain(render(<SubReceiptDocument org={ORG} data={{ ...SAMPLE_SUB_RECEIPT, receipt: { ...SAMPLE_SUB_RECEIPT.receipt, cancelled: { on: "2026-12-11", reason: "مكرر" } } }} />));
    expect(html).toContain("receipt-void-mark");
    expect(html).not.toContain("receipt-account");
    expect(html).not.toContain("receipt-sign");
  });
});

describe("the bank / box movement", () => {
  it("opens the receipt with finance and purchases, never without", () => {
    const m = { kind: "sub_refund", number: "SR-2026-001", on: "2026-12-10", amount: 300, account: "bank" } as unknown as Parameters<typeof moveHref>[0];
    expect(moveHref(m, { purchases: true, finance: true, hr: false, projects: false })).toBe("/print/sub-receipts/SR-2026-001");
    expect(moveHref(m, { purchases: false, finance: true, hr: false, projects: false })).toBeNull();
  });
});

// criterion 16: every place that sums what he was paid takes his receipts off it — one rule (`paidOf`),
// and every loader reading his payments for a balance reads his receipts too
describe("every balance reader counts his receipts", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
  const src = files(join(process.cwd(), "src"));
  it("no screen sums `payments` by hand", () => {
    const allowed = new Set(["src/lib/subcontractors/statement.ts", "src/lib/subcontractors/index.ts", "src/app/dev/preview/sample-subs.ts"]);
    for (const f of src) {
      const rel = f.slice(process.cwd().length + 1);
      if (allowed.has(rel)) continue;
      const text = readFileSync(f, "utf8");
      expect(text, rel).not.toMatch(/\bg\.payments\.reduce\(/);
      expect(text, rel).not.toMatch(/\bagreement\.payments\.reduce\(/);
    }
  });
  // every file that reads his payments (Abdulaziz: a fixed list would miss a new one); the few that read a single
  // voucher (its proof, its Qoyod job) and never a balance are named here on purpose
  it("every file reading his payments reads his receipts, unless it never makes a balance", () => {
    const noBalance = new Set(["src/app/api/sub-payments/[id]/route.ts", "src/lib/data/qoyod.ts", "src/lib/qoyod/sync.ts", "src/lib/data/maintenance.ts"]);
    const readers = src.filter((f) => readFileSync(f, "utf8").includes('"subcontractor_payments"')).map((f) => f.slice(process.cwd().length + 1));
    expect(readers).toEqual(expect.arrayContaining(["src/lib/data/finance.ts", "src/lib/data/projects.ts", "src/lib/data/subcontractors.ts"]));
    for (const rel of readers) {
      if (noBalance.has(rel)) continue;
      expect(readFileSync(join(process.cwd(), rel), "utf8"), rel).toContain('"subcontractor_receipts"');
    }
  });
});
