import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { QoyodJobRow, QoyodSettingsRow } from "@/lib/supabase/database.types";
import { qoyod, QoyodError } from "./client";
import { qoyodAutoSetup } from "./setup";
import { effectiveVatPercent } from "@/lib/costing";
import { arabicInvoiceTexts, invoiceLine } from "@/lib/invoices";
import ar from "../../../messages/ar.json";
import { approveSimpleBillBody, autoSetupDue, autoSetupNext, billPaymentRef, customerBody, documentStatus, invoiceBody, invoicePaymentBody, invoiceRef, receiptAccount, receiptsForJob, paymentRef, paymentStep, findJournalEntry, payrollJournalBody, payrollTag, PETTY_VENDOR, pettyBillRef, pettyOpeningBody, pettyOpeningTag, pettyEntryPlan, pettyPlan, pettyReconcileAccounts, pettyTag, pettyTransferBody, billJobBody, simpleBillPaymentBody, commissionBillRef, commissionExpenseAccount, subcontractExpenseAccount, subBillDate, subPaymentDate, subcontractorBill, subcontractorBillRef, vendorBody, waitsForApproved, allocationExists, creditAllocationBody, creditNoteBody } from "./payloads";

type Admin = ReturnType<typeof createAdminClient>;
type Ctx = { admin: Admin; key: string; s: QoyodSettingsRow };

/** Jobs that can't run yet (missing setting, waiting for the invoice) carry a code the settings page explains. */
class Blocked extends Error {}
/** Not an error: the job waits (e.g. for sending to be switched to "Approved") without using up its tries. */
class Deferred extends Error {}

const MAX_ATTEMPTS = 6;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }) : today());

/**
 * Send queued records to Qoyod. Called right after events (`after()`), by the
 * daily job and by "sync now". Safe to run twice: references are unique in
 * Qoyod, and a record that already exists is found by its reference.
 */
export async function runQoyodSync(limit = 20): Promise<{ done: number; failed: number }> {
  const result = { done: 0, failed: 0 };
  let admin: Admin;
  try {
    admin = createAdminClient();
  } catch {
    return result;
  }
  const { data: jobs, error } = await admin.rpc("qoyod_claim_jobs", { p_limit: limit });
  if (error || !jobs?.length) return result;
  const ctxs = new Map<string, Ctx | null>();
  for (const job of jobs as QoyodJobRow[]) {
    if (!ctxs.has(job.organization_id)) {
      const [{ data: s }, { data: key }] = await Promise.all([
        admin.from("qoyod_settings").select("*").eq("organization_id", job.organization_id).maybeSingle(),
        admin.rpc("qoyod_api_key", { p_org: job.organization_id }),
      ]);
      let settings = s as QoyodSettingsRow | null;
      if (settings && key) settings = await fillMissing(admin, key as string, settings);
      ctxs.set(job.organization_id, settings && key ? { admin, key: key as string, s: settings } : null);
    }
    const ctx = ctxs.get(job.organization_id);
    try {
      if (!ctx) throw new Blocked("missing:key");
      const id = await runJob(ctx, job);
      // a job with nothing to post (e.g. a petty-cash transfer within one account) is done with its reason
      const skipped = typeof id === "object" ? id.skipped : null;
      await admin.from("qoyod_sync_jobs").update({ status: "done", qoyod_id: skipped ? null : (id as number), done_at: new Date().toISOString(), last_error: skipped ? `skipped:${skipped}` : null }).eq("id", job.id);
      result.done++;
    } catch (e) {
      if (e instanceof Deferred) {
        await admin.rpc("qoyod_defer_job", { p_job: job.id, p_minutes: 720, p_reason: e.message });
        continue;
      }
      const msg = e instanceof Blocked || e instanceof QoyodError ? e.message : "error";
      const permanent = job.attempts >= MAX_ATTEMPTS || (e instanceof QoyodError && e.status === 401);
      const wait = Math.min(2 ** job.attempts, 60) * 60_000;
      await admin
        .from("qoyod_sync_jobs")
        .update({ status: permanent ? "failed" : "queued", last_error: msg.slice(0, 500), next_attempt_at: new Date(Date.now() + wait).toISOString() })
        .eq("id", job.id);
      if (permanent) result.failed++;
      console.error("[qoyod] job failed", { kind: job.kind, attempts: job.attempts, error: msg.slice(0, 80) });
    }
  }
  return result;
}

/**
 * Something we create ourselves is missing (e.g. a service product) → prepare it in Qoyod now.
 * The optional accounts (salary, cash, subcontracting) only at the very first setup: one the
 * owner cleared afterwards is never picked again (`autoSetupNext`).
 */
async function fillMissing(admin: Admin, key: string, s: QoyodSettingsRow): Promise<QoyodSettingsRow> {
  if (!autoSetupDue(s)) return s;
  try {
    const { data: org } = await admin.from("organizations").select("vat_number").eq("id", s.organization_id).single();
    const auto = await qoyodAutoSetup(key, !!org?.vat_number);
    const next = autoSetupNext(s, auto);
    const attempt = new Date().toISOString();
    await admin.from("qoyod_settings").update({ ...next, auto_setup_at: attempt, commission_setup_at: attempt }).eq("organization_id", s.organization_id);
    return { ...s, ...next, auto_setup_at: attempt, commission_setup_at: attempt };
  } catch {
    return s;
  }
}

function need<T>(v: T | null | undefined, code: string): T {
  if (v == null || v === ("" as unknown)) throw new Blocked(`missing:${code}`);
  return v;
}

async function doneId(ctx: Ctx, kind: QoyodJobRow["kind"], ref: string): Promise<number | null> {
  const { data } = await ctx.admin.from("qoyod_sync_jobs").select("qoyod_id").eq("organization_id", ctx.s.organization_id).eq("kind", kind).eq("ref", ref).eq("status", "done").maybeSingle();
  return data?.qoyod_id ?? null;
}

async function remember(ctx: Ctx, kind: "customer" | "vendor", entityType: "client" | "supplier" | "subcontractor" | "marketer", entityId: string, ref: string, id: number) {
  await ctx.admin.from("qoyod_sync_jobs").upsert(
    { organization_id: ctx.s.organization_id, kind, entity_type: entityType, entity_id: entityId, ref, status: "done", qoyod_id: id, done_at: new Date().toISOString() },
    { onConflict: "organization_id,kind,ref" },
  );
}

/** Create in Qoyod; if the reference already exists there (an earlier try that timed out), find it instead. */
async function createOrFind(ctx: Ctx, path: string, listKey: string, reference: string, body: unknown, pick: (r: Record<string, unknown>) => unknown): Promise<number> {
  try {
    const r = await qoyod<Record<string, unknown>>(ctx.key, "POST", path, body);
    const id = Number(pick(r));
    if (!id) throw new QoyodError(500, "no id returned");
    return id;
  } catch (e) {
    if (!(e instanceof QoyodError) || e.status < 400 || e.status >= 500 || e.status === 401) throw e;
    const found = await qoyod<Record<string, { id: number; reference?: string }[]>>(ctx.key, "GET", `${path}?q[reference_eq]=${encodeURIComponent(reference)}`).catch(() => null);
    const hit = found?.[listKey]?.find((x) => x.reference === reference);
    if (hit) return hit.id;
    throw e;
  }
}

async function customerId(ctx: Ctx, clientId: string): Promise<number> {
  const ref = `cl:${clientId}`;
  const known = await doneId(ctx, "customer", ref);
  if (known) return known;
  const { data: c } = await ctx.admin.from("clients").select("name, phone, city, number").eq("id", clientId).single();
  const r = await qoyod<{ contact?: { id: number } }>(ctx.key, "POST", "/customers", customerBody(need(c, "client")));
  const id = need(r.contact?.id, "customer");
  await remember(ctx, "customer", "client", clientId, ref, id);
  return id;
}

async function vendorId(ctx: Ctx, p: { supplier_id: string | null; supplier_name: string | null; supplier_vat: string | null; id: string }): Promise<number> {
  let v: { name: string; phone: string | null; vat_number: string | null };
  let ref: string;
  if (p.supplier_id) {
    ref = `sup:${p.supplier_id}`;
    const { data } = await ctx.admin.from("suppliers").select("name, phone, vat_number").eq("id", p.supplier_id).single();
    v = need(data, "supplier");
  } else {
    const name = need(p.supplier_name?.trim(), "supplier");
    ref = `supname:${name.toLowerCase()}`.slice(0, 120);
    v = { name, phone: null, vat_number: p.supplier_vat };
  }
  const known = await doneId(ctx, "vendor", ref);
  if (known) return known;
  const r = await qoyod<{ contact?: { id: number } }>(ctx.key, "POST", "/vendors", vendorBody(v));
  const id = need(r.contact?.id, "vendor");
  await remember(ctx, "vendor", "supplier", p.supplier_id ?? p.id, ref, id);
  return id;
}

/** A subcontractor is a vendor in Qoyod too (created on demand, remembered). */
async function subcontractorVendorId(ctx: Ctx, subcontractorId: string): Promise<number> {
  const ref = `sub:${subcontractorId}`;
  const known = await doneId(ctx, "vendor", ref);
  if (known) return known;
  const { data } = await ctx.admin.from("subcontractors").select("name, phone, vat_number").eq("id", subcontractorId).single();
  const r = await qoyod<{ contact?: { id: number } }>(ctx.key, "POST", "/vendors", vendorBody(need(data, "subcontractor")));
  const id = need(r.contact?.id, "vendor");
  await remember(ctx, "vendor", "subcontractor", subcontractorId, ref, id);
  return id;
}

/** A success partner is a vendor in Qoyod (created on demand, remembered; name and phone only). */
async function marketerVendorId(ctx: Ctx, marketerId: string): Promise<number> {
  const ref = `mkt:${marketerId}`;
  const known = await doneId(ctx, "vendor", ref);
  if (known) return known;
  const { data } = await ctx.admin.from("marketers").select("name, phone").eq("id", marketerId).single();
  const m = need(data, "marketer");
  const r = await qoyod<{ contact?: { id: number } }>(ctx.key, "POST", "/vendors", vendorBody({ ...m, vat_number: null }));
  const id = need(r.contact?.id, "vendor");
  await remember(ctx, "vendor", "marketer", marketerId, ref, id);
  return id;
}

/**
 * What a "bill" job sends: a supplier purchase, a payment to a subcontractor (subcontracting
 * expense; VAT-inclusive when both sides are VAT-registered) or a petty-cash expense (expense
 * account; petty-cash entries record no VAT, so none is claimed).
 */
type BillSource = { reference: string; contactId: number; issueDate: string; expenseAccountId: number; description: string; subtotal: number; vat: number; total: number; /** a subcontractor voucher's part without VAT */ exempt?: number; /** with his invoice's VAT: the taxed part as these lines */ lines?: number[] };

/** The company's VAT % — 0 without a VAT number (§3.3). */
async function companyVatPercent(ctx: Ctx): Promise<number> {
  const [{ data: org }, { data: ps }] = await Promise.all([
    ctx.admin.from("organizations").select("vat_number").eq("id", ctx.s.organization_id).maybeSingle(),
    ctx.admin.from("pricing_settings").select("vat_percent").eq("organization_id", ctx.s.organization_id).maybeSingle(),
  ]);
  return effectiveVatPercent(org?.vat_number, Number(ps?.vat_percent ?? 15));
}

async function billSource(ctx: Ctx, job: QoyodJobRow): Promise<BillSource> {
  const { admin, s } = ctx;
  if (job.entity_type === "subcontractor_payment") {
    const { data: p } = await admin.from("subcontractor_payments").select("id, number, agreement_id, paid_on, amount, taxable, vat, reference, note, invoice_number, invoice_date").neq("method", "offset").eq("id", job.entity_id).single();
    const pay = need(p, "subcontractor_payment");
    const { data: g } = await admin.from("subcontractor_agreements").select("subcontractor_id, contract_id, scope").eq("id", pay.agreement_id).single();
    const agr = need(g, "agreement");
    const { data: c } = await admin.from("contracts").select("number").eq("id", agr.contract_id).maybeSingle();
    // the subcontracting account when chosen, else the general expense account
    const expenseAccountId = need(subcontractExpenseAccount(s), "expense_account");
    const contactId = await subcontractorVendorId(ctx, agr.subcontractor_id);
    // his VAT as on his invoice (piece 2b): the taxed part + the rest without VAT. Without his invoice the
    // queue holds it until the wait is over (qoyod_claim_jobs), then it goes with no VAT — input VAT is
    // deducted only on his tax invoice (Abdulaziz)
    const amounts = subcontractorBill(Number(pay.amount), pay.invoice_number ? Number(pay.taxable ?? 0) : 0, await companyVatPercent(ctx), pay.invoice_number ? Number(pay.vat ?? 0) : null);
    return {
      reference: subcontractorBillRef(pay.number), contactId, issueDate: subBillDate(pay), expenseAccountId,
      // his tax invoice number when written by the time it is sent (Munira)
      description: [pay.number, c?.number, agr.scope, pay.reference, pay.invoice_number].filter(Boolean).join(" — ").slice(0, 250), ...amounts,
    };
  }
  if (job.entity_type === "commission_payment") {
    // a success partner's reward: an expense (rewards account, else the general expense account), no VAT
    const { data: p } = await admin.from("commission_payments").select("number, marketer_id, contract_id, paid_on, amount").eq("id", job.entity_id).single();
    const pay = need(p, "commission_payment");
    const { data: c } = await admin.from("contracts").select("number").eq("id", pay.contract_id).maybeSingle();
    const expenseAccountId = need(commissionExpenseAccount(s), "expense_account");
    const contactId = await marketerVendorId(ctx, pay.marketer_id);
    const amount = Number(pay.amount);
    return { reference: commissionBillRef(pay.number), contactId, issueDate: pay.paid_on, expenseAccountId, description: [pay.number, c?.number].filter(Boolean).join(" — "), subtotal: amount, vat: 0, total: amount };
  }
  if (job.entity_type === "petty_cash") {
    const { data: e } = await admin.from("petty_cash_entries").select("id, entry_date, amount, description, supplier_name, contract_id").eq("id", job.entity_id).single();
    const entry = need(e, "petty_cash");
    const { data: c } = entry.contract_id ? await admin.from("contracts").select("number").eq("id", entry.contract_id).maybeSingle() : { data: null };
    const expenseAccountId = need(s.expense_account_id, "expense_account");
    const contactId = await vendorId(ctx, { supplier_id: null, supplier_name: entry.supplier_name?.trim() || PETTY_VENDOR, supplier_vat: null, id: entry.id });
    const amount = Number(entry.amount);
    return {
      reference: pettyBillRef(entry.id), contactId, issueDate: entry.entry_date, expenseAccountId,
      description: [c?.number, entry.description].filter(Boolean).join(" — ").slice(0, 250), subtotal: amount, vat: 0, total: amount,
    };
  }
  const { data: p } = await admin.from("purchases").select("id, number, supplier_id, supplier_name, supplier_vat, invoice_number, invoice_date, subtotal, vat, total, recorded_at, created_at").eq("id", job.entity_id).single();
  const pur = need(p, "purchase");
  const expenseAccountId = need(s.expense_account_id, "expense_account");
  const contactId = await vendorId(ctx, pur);
  return {
    reference: pur.number, contactId, issueDate: pur.invoice_date ?? day(pur.recorded_at ?? pur.created_at), expenseAccountId,
    description: pur.invoice_number ? `${pur.number} — ${pur.invoice_number}` : pur.number, subtotal: Number(pur.subtotal), vat: Number(pur.vat), total: Number(pur.total),
  };
}

/** The bill job a payment belongs to, and how/when it was paid. */
async function billPayment(ctx: Ctx, job: QoyodJobRow): Promise<{ billRef: string; reference: string; from: "bank" | "cash"; cashAccountId?: number; date: string; amount: number; description: string }> {
  const { admin } = ctx;
  if (job.entity_type === "subcontractor_payment") {
    const { data: p } = await admin.from("subcontractor_payments").select("id, number, paid_on, amount, method, reference, invoice_number, invoice_date").neq("method", "offset").eq("id", job.entity_id).single();
    const pay = need(p, "subcontractor_payment");
    const ref = subcontractorBillRef(pay.number);
    return { billRef: `sb:${pay.id}`, reference: billPaymentRef(ref), from: pay.method === "cash" ? "cash" : "bank", date: subPaymentDate(pay), amount: Number(job.amount ?? pay.amount), description: [ref, pay.reference].filter(Boolean).join(" — ") };
  }
  if (job.entity_type === "commission_payment") {
    const { data: p } = await admin.from("commission_payments").select("id, number, paid_on, amount, method, reference").eq("id", job.entity_id).single();
    const pay = need(p, "commission_payment");
    const ref = commissionBillRef(pay.number);
    return { billRef: `mk:${pay.id}`, reference: billPaymentRef(ref), from: pay.method === "cash" ? "cash" : "bank", date: pay.paid_on, amount: Number(job.amount ?? pay.amount), description: pay.reference ? `${ref} — ${pay.reference}` : ref };
  }
  if (job.entity_type === "petty_cash") {
    const { data: e } = await admin.from("petty_cash_entries").select("id, entry_date, amount").eq("id", job.entity_id).single();
    const entry = need(e, "petty_cash");
    const ref = pettyBillRef(entry.id);
    // paid from the account the job was routed to when queued (cash in the holder's hands, or the bank without a cash account)
    const plan = pettyPlan(job.route, ctx.s, job.cash_account_id);
    if ("wait" in plan) throw new Deferred(`waiting:${plan.wait}`);
    return { billRef: `pc:${entry.id}`, reference: billPaymentRef(ref), from: plan.post, cashAccountId: plan.post === "cash" ? plan.cashAccountId : undefined, date: entry.entry_date, amount: Number(job.amount ?? entry.amount), description: ref };
  }
  const { data: p } = await admin.from("purchases").select("number, paid_on, paid_from, paid_reference, total").eq("id", job.entity_id).single();
  const pur = need(p, "purchase");
  return {
    billRef: `po:${job.entity_id}`, reference: billPaymentRef(pur.number), from: pur.paid_from === "cash" ? "cash" : "bank", date: pur.paid_on ?? today(),
    amount: Number(job.amount ?? pur.total), description: pur.paid_reference ? `${pur.number} — ${pur.paid_reference}` : pur.number,
  };
}

type InvoiceSource = { reference: string; clientId: string; description: string; line: string; gross: number; vat: number; productId: number; issued: string; due: string };

async function invoiceSource(ctx: Ctx, job: QoyodJobRow): Promise<InvoiceSource> {
  const { admin, s } = ctx;
  if (job.entity_type === "contract_payment") {
    const { data: p } = await admin.from("contract_payments").select("contract_id, seq, label, due_event, kind, amount, requested_at, expected_date, created_at").eq("id", job.entity_id).single();
    const pay = need(p, "payment");
    // the line as the app's invoice says it («الدفعة 1 من 4 — الأولى — تستحق عند توقيع العقد»), in Arabic
    const { count: scheduled, error: countErr } = await admin.from("contract_payments").select("id", { count: "exact", head: true }).eq("contract_id", pay.contract_id).neq("kind", "measurement");
    if (countErr) throw countErr;
    const { data: c } = await admin.from("contracts").select("number, client_id, service, title, supply_only").eq("id", pay.contract_id).single();
    const con = need(c, "contract");
    const line = invoiceLine({ seq: pay.seq, count: scheduled ?? null, label: pay.label, due_event: pay.due_event, kind: pay.kind, service: con.service, supply: !!con.supply_only }, arabicInvoiceTexts(ar)).line;
    // VAT exactly as on the app's own invoice (0 % without a company VAT number at issue)
    const { data: inv } = await admin.from("invoices").select("number, kind, vat_percent, total").eq("party", "client").eq("payment_id", job.entity_id).maybeSingle();
    return {
      reference: inv?.number ?? invoiceRef(con.number, pay.seq),
      clientId: con.client_id,
      // the project's name too, so the official invoice says which of his projects it bills
      description: con.title ? `${con.number} · ${con.title} · ${line}` : `${con.number} · ${line}`,
      line,
      // the app's invoice as issued (a measurement may later take part of the payment off with a credit note)
      gross: inv ? Number(inv.total) : Number(pay.amount),
      vat: inv?.kind === "tax" ? Number(inv.vat_percent ?? 0) : 0,
      productId: need(s.service_products?.[con.service], `product_${con.service}`),
      issued: day(pay.requested_at ?? pay.created_at),
      due: pay.expected_date ?? day(pay.requested_at ?? pay.created_at),
    };
  }
  const { data: a } = await admin.from("addenda").select("number, title, total, contract_id, accepted_at, created_at").eq("id", job.entity_id).single();
  const ad = need(a, "addendum");
  const { data: c } = await admin.from("contracts").select("number, client_id, service").eq("id", ad.contract_id).single();
  const con = need(c, "contract");
  const { data: inv } = await admin.from("invoices").select("number, kind, vat_percent").eq("party", "client").eq("addendum_id", job.entity_id).maybeSingle();
  return {
    reference: inv?.number ?? ad.number,
    clientId: con.client_id,
    description: `${ad.number} — ${con.number}`,
    line: ad.title,
    gross: Number(ad.total),
    vat: inv?.kind === "tax" ? Number(inv.vat_percent ?? 0) : 0,
    productId: need(s.addendum_product_id ?? s.service_products?.[con.service], "product_addendum"),
    issued: day(ad.accepted_at ?? ad.created_at),
    due: day(ad.accepted_at ?? ad.created_at),
  };
}

/** Journal entries we posted earlier, found by their tag; a failed lookup throws (retried later, never a duplicate). */
const journalEntry = (ctx: Ctx, tag: string) => findJournalEntry((path) => qoyod<unknown>(ctx.key, "GET", path), tag);

async function runJob(ctx: Ctx, job: QoyodJobRow): Promise<number | { skipped: string }> {
  const { s } = ctx;
  // payments on draft invoices/bills and journal entries wait until sending is "Approved"
  if (waitsForApproved(job.kind, s.invoice_status)) throw new Deferred("waiting:approved");
  switch (job.kind) {
    case "invoice": {
      const src = await invoiceSource(ctx, job);
      const inventoryId = need(s.inventory_id, "inventory");
      const contactId = await customerId(ctx, src.clientId);
      const body = invoiceBody({
        contactId, reference: src.reference, description: src.description, issueDate: src.issued, dueDate: src.due, status: s.invoice_status,
        inventoryId, productId: src.productId, lineDescription: src.line, gross: src.gross, vatPercent: src.vat,
      });
      return createOrFind(ctx, "/invoices", "invoices", src.reference, body, (r) => (r.invoice as { id?: number } | undefined)?.id);
    }
    case "invoice_payment": {
      const bankId = need(s.receive_account_id, "receive_account");
      const invoiceJobRef = job.entity_type === "contract_payment" ? `cp:${job.entity_id}` : `ad:${job.entity_id}`;
      const invoiceId = await doneId(ctx, "invoice", invoiceJobRef);
      if (!invoiceId) throw new Blocked("waiting:invoice");
      // an invoice sent while sending was "Draft" can't be paid, and the API can't approve it:
      // the payment waits until the owner approves it in Qoyod (listed on /settings/qoyod)
      const invoice = await qoyod<unknown>(ctx.key, "GET", `/invoices/${invoiceId}`);
      if (paymentStep("invoice_payment", documentStatus(invoice, "invoice")) === "wait") throw new Deferred("waiting:invoice_draft");
      const src = await invoiceSource(ctx, job);
      const paidSoFar = Number(job.ref.split(":").pop());
      const table = job.entity_type === "contract_payment" ? "contract_payments" : "addenda";
      const { data: row } = await ctx.admin.from(table).select("paid_at").eq("id", job.entity_id).maybeSingle();
      const reference = paymentRef(src.reference, paidSoFar);
      // a receipt taken in cash goes to the cash account, like the app's box (its receipt voucher says how it was paid)
      // a read failure throws (retried later): never booked to the bank by mistake, then found again by its reference forever
      const { data: receipts, error: rErr } = await ctx.admin
        .from("client_receipts")
        .select("amount, method, created_at, paid_on")
        .eq(job.entity_type === "contract_payment" ? "payment_id" : "addendum_id", job.entity_id);
      if (rErr) throw new Error("receipts read failed");
      const amount = Number(job.amount ?? 0);
      const paid = receiptsForJob(receipts ?? [], paidSoFar, amount);
      const accountId = receiptAccount(paid.method, { receive: bankId, cash: s.cash_account_id ?? null });
      // dated by its own receipt (a later partial payment never re-dates an earlier one)
      const body = invoicePaymentBody({ reference, invoiceId, accountId, date: paid.day ?? day(row?.paid_at ?? null), amount });
      return createOrFind(ctx, "/invoice_payments", "invoice_payments", reference, body, (r) => r.id ?? (r.invoice_payment as { id?: number } | undefined)?.id);
    }
    case "credit_note": {
      const { data: n } = await ctx.admin.from("credit_notes").select("number, contract_id, issue_date, description, total, vat_percent, kind").eq("party", "client").eq("id", job.entity_id).single();
      const cn = need(n, "credit_note");
      const { data: c } = await ctx.admin.from("contracts").select("client_id, service").eq("id", cn.contract_id).single();
      const con = need(c, "contract");
      const body = creditNoteBody({
        contactId: await customerId(ctx, con.client_id), reference: cn.number, issueDate: cn.issue_date, status: s.invoice_status,
        inventoryId: need(s.inventory_id, "inventory"), productId: need(s.service_products?.[con.service], `product_${con.service}`),
        description: cn.description, gross: Number(cn.total), vatPercent: cn.kind === "tax" ? Number(cn.vat_percent) : 0,
      });
      return createOrFind(ctx, "/credit_notes", "credit_notes", cn.number, body, (r) => (r.credit_note as { id?: number } | undefined)?.id);
    }
    case "credit_allocation": {
      const creditNoteId = await doneId(ctx, "credit_note", `cn:${job.entity_id}`);
      if (!creditNoteId) throw new Blocked("waiting:credit_note");
      const { data: n } = await ctx.admin.from("credit_notes").select("payment_id, issue_date, total").eq("party", "client").eq("id", job.entity_id).single();
      const cn = need(n, "credit_note");
      const invoiceId = await doneId(ctx, "invoice", `cp:${need(cn.payment_id, "payment")}`);
      if (!invoiceId) throw new Blocked("waiting:invoice");
      const invoice = await qoyod<unknown>(ctx.key, "GET", `/invoices/${invoiceId}`);
      if (paymentStep("invoice_payment", documentStatus(invoice, "invoice")) === "wait") throw new Deferred("waiting:invoice_draft");
      // a credit note sent while sending was "Draft" must be approved in Qoyod before it can be allocated
      const note = await qoyod<unknown>(ctx.key, "GET", `/credit_notes/${creditNoteId}`);
      if (documentStatus(note, "credit_note") === "Draft") throw new Deferred("waiting:credit_note_draft");
      // already allocated (an earlier try whose answer was lost): done, never twice
      if (allocationExists(invoice, creditNoteId)) return creditNoteId;
      await qoyod(ctx.key, "POST", `/invoices/${invoiceId}/allocations`, creditAllocationBody({ creditNoteId, amount: Number(job.amount ?? cn.total), date: cn.issue_date }));
      return creditNoteId;
    }
    case "bill": {
      const inventoryId = need(s.inventory_id, "inventory");
      const b = await billSource(ctx, job);
      const body = billJobBody(b, { invoice_status: s.invoice_status, inventoryId });
      return createOrFind(ctx, "/simple_bills", "simple_bills", b.reference, body, (r) => (r.simple_bill as { id?: number } | undefined)?.id);
    }
    case "bill_payment": {
      const pay = await billPayment(ctx, job);
      const billId = await doneId(ctx, "bill", pay.billRef);
      if (!billId) throw new Blocked("waiting:bill");
      // a simple bill sent while sending was "Draft" is approved first (the API allows it for bills)
      const bill = await qoyod<unknown>(ctx.key, "GET", `/simple_bills/${billId}`);
      if (paymentStep("bill_payment", documentStatus(bill, "simple_bill")) === "approve") {
        await qoyod(ctx.key, "PATCH", `/simple_bills/${billId}`, approveSimpleBillBody());
      }
      const accountId = pay.from === "cash" ? (pay.cashAccountId ?? need(s.cash_account_id ?? s.receive_account_id, "cash_account")) : need(s.receive_account_id, "receive_account");
      const body = simpleBillPaymentBody({ reference: pay.reference, billId, accountId, date: pay.date, amount: pay.amount, description: pay.description });
      return createOrFind(ctx, "/simple_bill_payments", "simple_bill_payments", pay.reference, body, (r) => (r.payment as { id?: number } | undefined)?.id ?? (r.simple_bill_payment as { id?: number } | undefined)?.id);
    }
    case "payroll": {
      const salaryAccountId = need(s.salary_account_id, "salary_account");
      const bankAccountId = need(s.receive_account_id, "receive_account");
      const { data: run } = await ctx.admin.from("payroll_runs").select("month, paid_on").eq("id", job.entity_id).single();
      const r = need(run, "payroll");
      const { count } = await ctx.admin.from("payroll_lines").select("id", { count: "exact", head: true }).eq("run_id", job.entity_id);
      const month = r.month.slice(0, 7);
      const tag = payrollTag(month);
      // found again by its month tag if an earlier try reached Qoyod
      const hit = await journalEntry(ctx, tag);
      if (hit) return hit;
      const body = payrollJournalBody({ month, date: r.paid_on ?? today(), net: Number(job.amount ?? 0), employees: count ?? 0, salaryAccountId, bankAccountId });
      const created = await qoyod<{ id?: number; journal_entry?: { id?: number } }>(ctx.key, "POST", "/journal_entries", body);
      const id = Number(created.id ?? created.journal_entry?.id);
      if (!id) throw new QoyodError(500, "no id returned");
      return id;
    }
    case "transfer": {
      // petty cash top-up (bank → cash) or return (cash → bank)
      if (job.entity_type === "petty_cash_opening") {
        // a reconcile: from → to as fixed when it was queued (null = the bank account)
        const acc = pettyReconcileAccounts(job, s.receive_account_id);
        if ("missing" in acc) throw new Blocked(`missing:${acc.missing}`);
        // its two accounts became the same (an older cash account is now the bank account)
        if ("skip" in acc) return { skipped: "same_account_reconcile" };
        const { fromAccountId, toAccountId } = acc;
        const hit = await journalEntry(ctx, pettyOpeningTag(job.id));
        if (hit) return hit;
        const body = pettyOpeningBody({ jobId: job.id, date: day(job.created_at), amount: Number(job.amount ?? 0), fromAccountId, toAccountId });
        const created = await qoyod<{ id?: number; journal_entry?: { id?: number } }>(ctx.key, "POST", "/journal_entries", body);
        const id = Number(created.id ?? created.journal_entry?.id);
        if (!id) throw new QoyodError(500, "no id returned");
        return id;
      }
      const { data: e } = await ctx.admin.from("petty_cash_entries").select("id, kind, entry_date, amount, account_id, cash_side, number").eq("id", job.entity_id).single();
      const entry = need(e, "petty_cash");
      // an expense is no transfer; a move between the box and a custody (cash sheet piece 2) posts nothing — the job
      // stays so the petty-cash reconciliation counts it as before; routed "bank" when queued (no cash account
      // then): petty cash lived in the bank account, nothing to move
      const plan = pettyEntryPlan(entry, job.route, s, job.cash_account_id);
      if ("blocked" in plan) throw new Blocked(plan.blocked);
      if ("skipped" in plan) return plan;
      const bankAccountId = need(s.receive_account_id, "receive_account");
      if ("wait" in plan) throw new Deferred(`waiting:${plan.wait}`);
      if (plan.post === "bank") return { skipped: "same_account" };
      const cashAccountId = plan.cashAccountId;
      const { data: acc } = await ctx.admin.from("petty_cash_accounts").select("name").eq("id", entry.account_id).maybeSingle();
      const tag = pettyTag(entry.id);
      const hit = await journalEntry(ctx, tag);
      if (hit) return hit;
      const body = pettyTransferBody({ entryId: entry.id, kind: entry.kind as "topup" | "return", date: entry.entry_date, amount: Number(job.amount ?? entry.amount), holder: acc?.name ?? "", bankAccountId, cashAccountId, number: entry.number });
      const created = await qoyod<{ id?: number; journal_entry?: { id?: number } }>(ctx.key, "POST", "/journal_entries", body);
      const id = Number(created.id ?? created.journal_entry?.id);
      if (!id) throw new QoyodError(500, "no id returned");
      return id;
    }
    default:
      throw new Blocked("unsupported");
  }
}

/** A fresh (short-lived) link to Qoyod's official invoice PDF. */
export async function qoyodInvoicePdf(orgId: string, invoiceId: number): Promise<string | null> {
  const admin = createAdminClient();
  const { data: key } = await admin.rpc("qoyod_api_key", { p_org: orgId });
  if (!key) return null;
  const r = await qoyod<{ pdf_file?: string }>(key as string, "GET", `/invoices/${invoiceId}/pdf`).catch(() => null);
  const url = r?.pdf_file;
  if (!url) return null;
  try {
    const u = new URL(url);
    // only Qoyod's own hosts (qoyod.com or a subdomain of it), over https
    return u.protocol === "https:" && (u.hostname === "qoyod.com" || u.hostname.endsWith(".qoyod.com")) ? u.toString() : null;
  } catch {
    return null;
  }
}
