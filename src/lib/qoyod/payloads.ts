/**
 * Qoyod (https://apidoc.qoyod.com, API v2) request bodies — pure functions so
 * they can be unit-tested. Field names follow the official docs exactly.
 */

export const QOYOD_BASE = "https://api.qoyod.com/2.0";

/** Qoyod's default taxes: 1 = 15 % VAT, 2 = 0 % VAT, 3 = exempt. */
export const TAX = { vat15: "1", zero: "2", exempt: "3" } as const;

/**
 * Jobs that can't be posted on a draft document in Qoyod (a draft invoice/bill can't be paid;
 * a journal entry posts at once): they wait until sending is "Approved".
 */
export const NEEDS_APPROVED_KINDS = ["invoice_payment", "bill_payment", "payroll", "transfer", "credit_allocation"] as const;
/**
 * The database's `qoyod_claim_jobs` doesn't claim these kinds while sending is "Draft" (the same
 * list, kept in sync by tests/unit/qoyod-petty-r4.test.tsx).
 */
const NEEDS_APPROVED = new Set<string>(NEEDS_APPROVED_KINDS);
export function waitsForApproved(kind: string, invoiceStatus: string | null | undefined): boolean {
  return NEEDS_APPROVED.has(kind) && invoiceStatus !== "Approved";
}

/**
 * Held until their Qoyod form is confirmed on a real account with the accountant (piece 5ج-3): a
 * subcontractor's receipt (money he gave back) and his credit note. `qoyod_claim_jobs` never claims them
 * (the same list, kept in sync by tests/unit/qoyod-held.test.ts); releasing them is a code change, never a setting.
 */
export const HELD_KINDS = ["sub_refund", "sub_credit_note", "owner_movement", "cash_transfer"] as const;

/** A document's status from Qoyod's GET /invoices/:id or /simple_bills/:id answer. */
export function documentStatus(r: unknown, key: "invoice" | "simple_bill" | "credit_note"): string | null {
  const doc = (r as Record<string, { status?: unknown } | undefined> | null)?.[key];
  return typeof doc?.status === "string" ? doc.status : null;
}

/** PATCH /simple_bills/:id — approve a simple bill we sent as a draft. */
export function approveSimpleBillBody() {
  return { simple_bill: { status: "Approved" } };
}

/**
 * Before paying a document we may have sent as a draft (sending was "Draft" then): a draft simple
 * bill is approved through the API first; Qoyod's API has no way to approve an existing invoice,
 * so its payment waits until the owner approves it in Qoyod ("waiting:invoice_draft").
 */
export function paymentStep(kind: "invoice_payment" | "bill_payment", docStatus: string | null): "post" | "approve" | "wait" {
  if (docStatus !== "Draft") return "post";
  return kind === "bill_payment" ? "approve" : "wait";
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** 9665XXXXXXXX → 05XXXXXXXX (the format Qoyod shows); anything else unchanged. */
export function localPhone(phone: string | null | undefined): string | undefined {
  if (!phone) return undefined;
  return phone.startsWith("966") ? `0${phone.slice(3)}` : phone;
}

/** Amount before VAT from a VAT-inclusive amount. */
export function netOf(gross: number, vatPercent: number): number {
  return vatPercent > 0 ? r2(gross / (1 + vatPercent / 100)) : r2(gross);
}

export function customerBody(c: { name: string; phone: string | null; city: string | null; number: string }) {
  return {
    contact: {
      name: c.name,
      organization: "",
      phone_number: localPhone(c.phone),
      status: "Active",
      billing_address: c.city ? { billing_city: c.city, billing_country: "Saudi Arabia" } : undefined,
    },
  };
}

export function vendorBody(v: { name: string; phone: string | null; vat_number: string | null }) {
  return { contact: { name: v.name, phone_number: localPhone(v.phone), tax_number: v.vat_number ?? undefined, status: "Active" } };
}

export type InvoiceInput = {
  contactId: number;
  reference: string;
  description: string;
  issueDate: string;
  dueDate: string;
  status: "Draft" | "Approved";
  inventoryId: number;
  productId: number;
  lineDescription: string;
  /** VAT-inclusive amount the client owes for this line. */
  gross: number;
  vatPercent: number;
};

export function invoiceBody(i: InvoiceInput) {
  return {
    invoice: {
      contact_id: i.contactId,
      reference: i.reference,
      description: i.description,
      issue_date: i.issueDate,
      due_date: i.dueDate < i.issueDate ? i.issueDate : i.dueDate,
      status: i.status,
      inventory_id: i.inventoryId,
      // with VAT the line is sent tax-inclusive: Qoyod's total is then exactly the gross amount
      // (a net unit price rounded to 0.01 can't always reproduce it: 0.01 net = 0.0115 gross)
      line_items: [
        i.vatPercent > 0
          ? { product_id: i.productId, description: i.lineDescription, quantity: 1, unit_price: r2(i.gross), tax_percent: i.vatPercent, is_inclusive: true }
          : { product_id: i.productId, description: i.lineDescription, quantity: 1, unit_price: r2(i.gross), tax_percent: 0 },
      ],
    },
  };
}

/** A credit note (إشعار دائن) — tax-inclusive like the invoice it reduces; its CN number is the reference. */
export function creditNoteBody(c: { contactId: number; reference: string; issueDate: string; status: string; inventoryId: number; productId: number; description: string; gross: number; vatPercent: number }) {
  return {
    credit_note: {
      contact_id: c.contactId,
      reference: c.reference,
      issue_date: c.issueDate,
      status: c.status,
      inventory_id: c.inventoryId,
      notes: c.reference,
      line_items: [
        c.vatPercent > 0
          ? { product_id: c.productId, description: c.description, quantity: 1, unit_price: r2(c.gross), tax_percent: c.vatPercent, is_inclusive: true }
          : { product_id: c.productId, description: c.description, quantity: 1, unit_price: r2(c.gross), tax_percent: 0 },
      ],
    },
  };
}

/**
 * Is this credit note already allocated to the invoice? Looks through Qoyod's GET /invoices/:id answer for an
 * allocation whose source is the credit note — a retry after a lost answer never allocates it twice.
 */
export function allocationExists(invoice: unknown, creditNoteId: number): boolean {
  const seen = new Set<unknown>();
  const walk = (v: unknown): boolean => {
    if (!v || typeof v !== "object" || seen.has(v)) return false;
    seen.add(v);
    if (Array.isArray(v)) return v.some(walk);
    const o = v as Record<string, unknown>;
    const type = String(o.source_type ?? o.allocatable_type ?? "");
    const id = Number(o.source_id ?? o.allocatable_id ?? NaN);
    if (/credit/i.test(type) && id === creditNoteId) return true;
    return Object.values(o).some(walk);
  };
  return walk(invoice);
}

/** Allocate a credit note to the invoice it reduces (both approved in Qoyod). */
export function creditAllocationBody(a: { creditNoteId: number; amount: number; date: string }) {
  return { invoice: { allocations_attributes: [{ source_type: "CreditNote", source_id: a.creditNoteId, amount: r2(a.amount).toFixed(2), date: a.date }] } };
}

/**
 * The receipts an invoice payment job stands for (owner, Nov 2026): receipts are never edited, so by
 * running total (by time) they are those ending in (cumulative − amount, cumulative] — one when the
 * payment was recorded live, possibly several when «استدراك» queued it later. Their method when they
 * all share one (else null → the bank, as before) and the last one's day.
 */
export function receiptsForJob(
  receipts: readonly { amount: number; method: "transfer" | "cash" | "cheque" | "card" | null; created_at: string; paid_on: string | null }[],
  cumulative: number,
  amount: number,
): { method: "transfer" | "cash" | "cheque" | "card" | null; day: string | null } {
  const start = Math.round((cumulative - amount) * 100) / 100;
  let total = 0;
  let covered: typeof receipts[number][] = [];
  let ended = false;
  for (const r of [...receipts].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))) {
    const before = total;
    total = Math.round((total + Number(r.amount)) * 100) / 100;
    if (before >= start - 0.005 && total <= cumulative + 0.005) covered = [...covered, r];
    if (Math.abs(total - cumulative) < 0.005) {
      ended = true;
      break;
    }
  }
  // the span must start on a receipt boundary and end exactly at the job's cumulative amount
  const sum = Math.round(covered.reduce((s, r) => s + Number(r.amount), 0) * 100) / 100;
  if (!ended || !covered.length || Math.abs(sum - amount) >= 0.005) return { method: null, day: null };
  const methods = new Set(covered.map((r) => r.method));
  return { method: methods.size === 1 ? covered[0].method : null, day: covered[covered.length - 1].paid_on };
}

/** A client receipt's Qoyod account: cash → the cash account when one is set (the app's box), else the bank. */
export function receiptAccount(method: string | null, accounts: { receive: number; cash: number | null }): number {
  return method === "cash" && accounts.cash ? accounts.cash : accounts.receive;
}

export function invoicePaymentBody(p: { reference: string; invoiceId: number; accountId: number; date: string; amount: number }) {
  return { invoice_payment: { reference: p.reference, invoice_id: p.invoiceId, account_id: p.accountId, date: p.date, amount: r2(p.amount) } };
}

export function simpleBillBody(b: {
  contactId: number; reference: string; issueDate: string; status: "Draft" | "Approved"; inventoryId: number; expenseAccountId: number;
  description: string; subtotal: number; vat: number; total: number;
  /** a subcontractor's voucher: the part without VAT, its own line (piece 2b) */
  exempt?: number;
  /** a subcontractor's voucher with his invoice's VAT: the taxed part as these lines (2d round 5) */
  lines?: number[];
}) {
  // with VAT on the supplier invoice: net amount + 15 %; without: the whole amount, no VAT
  const withVat = b.vat > 0;
  const exempt = withVat ? r2(b.exempt ?? 0) : 0;
  return {
    simple_bill: {
      contact_id: b.contactId,
      status: b.status,
      issue_date: b.issueDate,
      reference: b.reference,
      inventory_id: b.inventoryId,
      simple_bill_items_attributes: [
        ...(withVat && b.lines?.length
          ? b.lines.map((n) => ({ expense_category_id: b.expenseAccountId, description: b.description, total_amount: r2(n), tax_id: TAX.vat15 }))
          : [{ expense_category_id: b.expenseAccountId, description: b.description, total_amount: r2(withVat ? b.subtotal : b.total), tax_id: withVat ? TAX.vat15 : TAX.zero }]),
        ...(exempt > 0 ? [{ expense_category_id: b.expenseAccountId, description: b.description, total_amount: exempt, tax_id: TAX.zero }] : []),
      ],
    },
  };
}

/**
 * A "bill" job's body from what billSource read — every amount passed through, the part without VAT
 * (a subcontractor's voucher) included (Munira: it was dropped, so the bill fell short of the payment).
 */
export function billJobBody(
  b: { reference: string; contactId: number; issueDate: string; expenseAccountId: number; description: string; subtotal: number; vat: number; total: number; exempt?: number; lines?: number[] },
  s: { invoice_status: "Draft" | "Approved"; inventoryId: number },
) {
  return simpleBillBody({ ...b, status: s.invoice_status, inventoryId: s.inventoryId });
}

export function simpleBillPaymentBody(p: { reference: string; billId: number; accountId: number; date: string; amount: number; description: string }) {
  return { simple_bill_payment: { reference: p.reference, description: p.description, simple_bill_id: String(p.billId), account_id: String(p.accountId), date: p.date, amount: r2(p.amount).toFixed(2) } };
}

/**
 * Payroll (§3.20) as a journal entry: salaries expense (debit) ← bank (credit) for the
 * net salaries paid. The month tag in the description is how a retry finds it again
 * (journal entries have no reference field in Qoyod).
 */
export function payrollJournalBody(j: { month: string; date: string; net: number; employees: number; salaryAccountId: number; bankAccountId: number }) {
  const amount = r2(j.net);
  return {
    journal_entry: {
      description: payrollTag(j.month) + ` — رواتب ${j.month} (${j.employees} موظف)`,
      date: j.date,
      debit_amounts: [{ account_id: j.salaryAccountId, amount, comment: `صافي رواتب ${j.month}` }],
      credit_amounts: [{ account_id: j.bankAccountId, amount, comment: `صرف رواتب ${j.month}` }],
    },
  };
}
export const payrollTag = (month: string) => `[PAYROLL-${month}]`;

/**
 * Petty cash (§3.11): a top-up moves money from the bank to the cash account (cash debit ←
 * bank credit), a return moves it back. Journal entries have no reference: the entry's tag in
 * the description is how a retry finds it again.
 */
export function pettyTransferBody(j: { entryId: string; kind: "topup" | "return"; date: string; amount: number; holder: string; bankAccountId: number; cashAccountId: number; /** its CU voucher (cash sheet piece 3) leads the description */ number?: string | null }) {
  const amount = r2(j.amount);
  const [debit, credit] = j.kind === "topup" ? [j.cashAccountId, j.bankAccountId] : [j.bankAccountId, j.cashAccountId];
  const what = j.kind === "topup" ? "تعبئة عهدة" : "استرجاع عهدة";
  return {
    journal_entry: {
      description: `${j.number ? `${j.number} · ` : ""}${pettyTag(j.entryId)} — ${what}: ${j.holder}`.slice(0, 250),
      date: j.date,
      debit_amounts: [{ account_id: debit, amount, comment: what }],
      credit_amounts: [{ account_id: credit, amount, comment: what }],
    },
  };
}
export const pettyTag = (entryId: string) => `[PETTY-${entryId}]`;

/**
 * A petty-cash reconcile (the database's `qoyod_petty_reconcile`): moves petty cash between the
 * bank and a cash account, or from an older cash account to the new one — debit the account it
 * goes to, credit the one it leaves. Tagged with its job id so a retry finds it instead of posting
 * it twice.
 */
export function pettyOpeningBody(j: { jobId: string; date: string; amount: number; fromAccountId: number; toAccountId: number }) {
  const amount = r2(j.amount);
  const what = "تسوية رصيد العهد";
  return {
    journal_entry: {
      description: `${pettyOpeningTag(j.jobId)} — ${what}`.slice(0, 250),
      date: j.date,
      debit_amounts: [{ account_id: j.toAccountId, amount, comment: what }],
      credit_amounts: [{ account_id: j.fromAccountId, amount, comment: what }],
    },
  };
}
export const pettyOpeningTag = (jobId: string) => `[PETTY-OPEN-${jobId}]`;

/**
 * A reconcile job's two accounts, fixed by the database when it was queued (null = the bank
 * account, resolved now). Both the same (an older cash account that has since become the bank
 * account) → nothing to post.
 */
export function pettyReconcileAccounts(
  job: { from_account_id: number | null; to_account_id: number | null },
  bankAccountId: number | null,
): { fromAccountId: number; toAccountId: number } | { skip: true } | { missing: "receive_account" } {
  const from = job.from_account_id ?? bankAccountId;
  const to = job.to_account_id ?? bankAccountId;
  if (from == null || to == null) return { missing: "receive_account" };
  if (from === to) return { skip: true };
  return { fromAccountId: from, toAccountId: to };
}

/** The cash account is never the bank account (the database refuses it): the automatic setup leaves it empty instead. */
export function cashAccountOrNull(cash: number | null, bank: number | null): number | null {
  return cash != null && cash !== bank ? cash : null;
}

/**
 * Which account a petty-cash job posts against — fixed by the database when the job was queued
 * (`qoyod_sync_jobs.route` + `cash_account_id`), never re-decided from the settings when the
 * worker runs:
 * - "bank": no cash account then — petty cash lived in the bank account, so a top-up / return is
 *   a no-op and an expense is paid from the bank. A cash account chosen later doesn't change it;
 *   the reconcile job moves that balance.
 * - "cash": the cash account stored on the job (the reconcile moved it if the settings changed
 *   since). Older rows without one: the current cash account, else wait.
 * A job without a route (older rows) follows the current settings.
 */
export function pettyPlan(
  route: "bank" | "cash" | null,
  s: { receive_account_id: number | null; cash_account_id: number | null },
  jobCashAccountId: number | null = null,
): { post: "bank" } | { post: "cash"; cashAccountId: number } | { wait: "cash_account" } {
  const cashSet = s.cash_account_id != null && s.cash_account_id !== s.receive_account_id;
  const r = route ?? (cashSet ? "cash" : "bank");
  if (r === "bank") return { post: "bank" };
  if (route === "cash" && jobCashAccountId != null) return { post: "cash", cashAccountId: jobCashAccountId };
  return cashSet ? { post: "cash", cashAccountId: s.cash_account_id as number } : { wait: "cash_account" };
}

/**
 * A petty-cash top-up / return job (cash sheet piece 2, criterion 15): a move between the box and a custody posts
 * nothing (both live in the cash account there; the job stays so the reconciliation counts it); one from / to the
 * bank (or an older entry without a side) follows `pettyPlan`. An expense is never a transfer.
 */
export function pettyEntryPlan(
  entry: { kind: "topup" | "return" | "expense"; cash_side: "bank" | "cash" | null },
  route: "bank" | "cash" | null,
  s: { receive_account_id: number | null; cash_account_id: number | null },
  jobCashAccountId: number | null = null,
): ReturnType<typeof pettyPlan> | { skipped: "box_side" } | { blocked: "unsupported" } {
  if (entry.kind === "expense") return { blocked: "unsupported" };
  if (entry.cash_side === "cash") return { skipped: "box_side" };
  return pettyPlan(route, s, jobCashAccountId);
}

/**
 * A journal entry we posted earlier, found again by the tag in its description (journal entries
 * have no reference). A failed lookup throws (the job retries later) — posting without knowing
 * could create a duplicate.
 */
export async function findJournalEntry(get: (path: string) => Promise<unknown>, tag: string): Promise<number | null> {
  let r: { journal_entries?: { id: number; description?: string }[] } | null;
  try {
    r = (await get(`/journal_entries?q[description_cont]=${encodeURIComponent(tag)}`)) as typeof r;
  } catch (e) {
    // Qoyod answers a search with no match with 404: that is "not found", not a failure
    if ((e as { status?: unknown } | null)?.status === 404) return null;
    throw e;
  }
  return r?.journal_entries?.find((x) => x.description?.startsWith(tag))?.id ?? null;
}

/** A subcontractor bill's account: subcontracting expense when chosen, else the general expense account. */
export function subcontractExpenseAccount(s: { subcontract_account_id: number | null; expense_account_id: number | null }): number | null {
  return s.subcontract_account_id ?? s.expense_account_id ?? null;
}

/** A success partner's reward bill: the rewards / commissions account when chosen, else the general expense account. */
export function commissionExpenseAccount(s: { commission_account_id?: number | null; expense_account_id: number | null }): number | null {
  return s.commission_account_id ?? s.expense_account_id ?? null;
}

/**
 * VAT on a payment to a subcontractor: only when the company is VAT-registered (its VAT %
 * is > 0) and the subcontractor has a VAT number — the amount paid is then VAT-inclusive.
 */
/**
 * A subcontractor's bill from his frozen voucher (piece 2b): the part that carries his VAT (`taxable`,
 * set by the database) as a line Qoyod taxes at 15 %, the rest a line without VAT — the bill's total is
 * the voucher's exactly. The net is the one whose own 15 % (rounded as Qoyod does) gives the taxed part
 * back to the halala. A company not VAT-registered books it all as cost, without VAT.
 */
/** A subcontractor voucher's bill is dated by his tax invoice (Saleh, Dec 2026, Abdulaziz: input VAT
 * belongs to the invoice's date); without his invoice, by the payment. */
export function subBillDate(pay: { paid_on: string; invoice_number?: string | null; invoice_date?: string | null }): string {
  return pay.invoice_number && pay.invoice_date ? pay.invoice_date : pay.paid_on;
}

/** Its payment never comes before its bill in Qoyod (the rule purchases keep — `submit_purchase_paid`):
 * his invoice usually arrives after the transfer, so the payment then takes the invoice's date. */
export function subPaymentDate(pay: { paid_on: string; invoice_number?: string | null; invoice_date?: string | null }): string {
  const bill = subBillDate(pay);
  return bill > pay.paid_on ? bill : pay.paid_on;
}

export function subcontractorBill(amount: number, taxable: number, companyVatPercent: number, invoiceVat?: number | null) {
  const total = r2(amount);
  const t = r2(Math.min(taxable, total));
  if (!(companyVatPercent > 0) || !(t > 0)) return { subtotal: total, vat: 0, total, exempt: 0 };
  const rate = companyVatPercent / 100;
  // his invoice's VAT (Munira, 2d round 5): the taxed part split into a few lines whose own 15 % (half up, as
  // Qoyod taxes each line) adds up to it — so Qoyod's input VAT is his invoice's and the part without VAT the
  // voucher's, to the halala (his lines each rounded on their own, or his system's 15 % of the net)
  const lines = invoiceVat != null && invoiceVat > 0 ? taxedLines(t, r2(invoiceVat), rate) : null;
  // never another figure than his invoice's: the job stops with the reason instead (Munira, round 6)
  if (invoiceVat != null && invoiceVat > 0 && !lines) throw new Error(`vat_split: ${r2(invoiceVat)} on ${t}`);
  if (lines) {
    const net = halfUp(lines.reduce((a, n) => a + n, 0));
    return { subtotal: net, vat: r2(invoiceVat!), total, exempt: halfUp(total - t), lines };
  }
  // Qoyod taxes the net line itself (half up to the halala): the largest net whose taxed total doesn't
  // pass the taxed part; a halala or two left over goes on the line without VAT, so the total is exact
  const tax = (n: number) => halfUp(n * rate);
  let net = halfUp(t / (1 + rate));
  while (net > 0 && halfUp(net + tax(net)) > t) net = halfUp(net - 0.01);
  const vat = tax(net);
  return { subtotal: net, vat, total, exempt: halfUp(total - net - vat) };
}

/**
 * Nets (in halalas) adding up to `taxable − vat` whose own VAT, each rounded half up, adds up to `vat`; null
 * when none fit. Each line moves the VAT by under half a halala from the part's exact figure, so as many lines
 * as the gap needs (up to 80) are laid at the net whose rounding goes the needed way, one line taking the rest
 * (Munira, 2d round 6: a voucher of ten work lines carries 913.13 where the whole figure is 913.10).
 */
function taxedLines(taxable: number, vat: number, rate: number): number[] | null {
  const N = Math.round(halfUp(taxable - vat) * 100);
  const V = Math.round(vat * 100);
  if (!(N > 0) || !(V > 0)) return null;
  const tax = (c: number) => Math.round(Number((c * rate).toFixed(6)));
  if (tax(N) === V) return [N / 100];
  // the residues (mod 100 halalas) whose rounding goes most up / most down
  let up = 0;
  let down = 0;
  for (let r = 0; r < 100; r++) {
    const d = tax(r) - r * rate;
    if (d > tax(up) - up * rate) up = r;
    if (d < tax(down) - down * rate) down = r;
  }
  const dir = V > N * rate ? up : down;
  for (let m = 2; m <= 80; m++) {
    const per = Math.floor(N / m);
    const each = per - ((((per - dir) % 100) + 100) % 100);
    if (each <= 0) break;
    const rest = N - each * (m - 1);
    const fixed = tax(each) * (m - 2);
    for (let d = 0; d <= 300; d++) {
      for (const shift of d === 0 ? [0] : [d, -d]) {
        const first = each + shift;
        const last = rest - shift;
        if (first <= 0 || last <= 0) continue;
        if (fixed + tax(first) + tax(last) === V) return [first / 100, ...Array(m - 2).fill(each / 100), last / 100];
      }
    }
  }
  return null;
}

/** Half up to the halala, without the float error of 391.305 → 391.30. */
const halfUp = (x: number) => Math.sign(x) * Math.round(Number((Math.abs(x) * 100).toFixed(6))) / 100;

type SetupState = {
  inventory_id: number | null; receive_account_id: number | null; expense_account_id: number | null; addendum_product_id: number | null;
  salary_account_id: number | null; cash_account_id: number | null; subcontract_account_id: number | null;
  commission_account_id?: number | null;
  /** the rewards account's own first pick (connections made before it existed get it once) */
  commission_setup_at?: string | null;
  service_products: Record<string, number> | null; auto_setup_at: string | null;
};
/**
 * Whether the worker should run the automatic Qoyod setup: always when something every
 * invoice/bill needs is missing; otherwise only once, the first time (`auto_setup_at` empty) —
 * the optional accounts (salary, cash, subcontracting) are picked then and never again, so an
 * account the owner cleared stays empty.
 */
export function autoSetupDue(s: SetupState): boolean {
  const p = s.service_products ?? {};
  if (!s.inventory_id || !s.receive_account_id || !s.expense_account_id || !s.addendum_product_id || !p.gypsum || !p.interior || !p.exterior || !p.items) return true;
  return !s.auto_setup_at || !s.commission_setup_at;
}

type AutoPicked = Omit<SetupState, "auto_setup_at" | "commission_setup_at" | "service_products"> & { service_products: Record<string, number> };
/**
 * The settings after an automatic setup: only empty settings are filled (the owner's choices
 * stay). Required ones whenever empty; the optional accounts (salary, cash, subcontracting) only
 * at the first setup (`auto_setup_at` empty) — after that an empty one is the owner's choice.
 * The cash account is never the bank account.
 */
export function autoSetupNext(cur: Partial<SetupState> | null | undefined, auto: AutoPicked): AutoPicked {
  const first = !cur?.auto_setup_at;
  const receive = cur?.receive_account_id ?? auto.receive_account_id;
  const optional = (k: "salary_account_id" | "cash_account_id" | "subcontract_account_id" | "commission_account_id") => cur?.[k] ?? (first ? (auto[k] ?? null) : null);
  return {
    inventory_id: cur?.inventory_id ?? auto.inventory_id,
    receive_account_id: receive,
    expense_account_id: cur?.expense_account_id ?? auto.expense_account_id,
    salary_account_id: optional("salary_account_id"),
    cash_account_id: cashAccountOrNull(optional("cash_account_id"), receive),
    subcontract_account_id: optional("subcontract_account_id"),
    // picked once for connections made before rewards existed (commission_setup_at empty)
    commission_account_id: cur?.commission_account_id ?? (first || !cur?.commission_setup_at ? (auto.commission_account_id ?? null) : null),
    service_products: { ...auto.service_products, ...(cur?.service_products ?? {}) },
    addendum_product_id: cur?.addendum_product_id ?? auto.addendum_product_id,
  };
}
/** Qoyod's rules for a document reference (Saleh, 17 Dec 2026: our number is the official one and goes to
 * Qoyod as the reference): letters, digits, hyphen and underscore only, no slash, ending with a digit, ≤ 50. */
export const qoyodRefOk = (ref: string) => /^[A-Za-z0-9_-]{0,49}[0-9]$/.test(ref);
/** A bill's payment: PAY- before the bill's own reference (which ends with a digit). */
export const billPaymentRef = (billReference: string) => `PAY-${billReference}`;
/** A subcontractor's voucher goes to Qoyod by its own number (SP-…). */
export const subcontractorBillRef = (voucherNumber: string) => voucherNumber;
/** Petty-cash expenses have no document number: the entry's id in decimal digits (unique, ends with a digit). */
export const pettyBillRef = (entryId: string) => `PC-${BigInt(`0x${entryId.replace(/-/g, "")}`).toString()}`;
/** A reward paid to a success partner: its payment voucher number (PV-…) is the bill's reference. */
export const commissionBillRef = (voucherNumber: string) => voucherNumber;
/** The vendor used for petty-cash expenses with no supplier name on the receipt. */
export const PETTY_VENDOR = "مصروفات نثرية";

/** Readable, unique references in Qoyod: a payment without an app invoice (C-2026-001 payment 2 → "C-2026-001-2"),
 * and a payment received on an invoice by what was paid so far, in halalas ("INV-2026-014-P500000"). */
export const invoiceRef = (contractNumber: string, seq: number) => `${contractNumber}-${seq}`;
export const paymentRef = (invoiceReference: string, paidSoFar: number) => `${invoiceReference}-P${Math.round(r2(paidSoFar) * 100)}`;

/** Pull a short, log-safe message out of a Qoyod error body. */
export function errorText(status: number, body: unknown): string {
  let msg = "";
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    const e = b.errors ?? b.error ?? b.message;
    msg = typeof e === "string" ? e : e ? JSON.stringify(e) : "";
  } else if (typeof body === "string") msg = body;
  return `HTTP ${status}${msg ? `: ${msg}` : ""}`.slice(0, 300);
}
