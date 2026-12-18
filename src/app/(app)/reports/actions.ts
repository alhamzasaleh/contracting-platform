"use server";

import { backchargeError } from "@/lib/maintenance-backcharge";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { runBackground } from "@/lib/background";
import { recordAddendumPayment, requestPayment as requestContractPayment } from "@/app/(app)/contracts/actions";
import { decideApproval } from "@/app/(app)/quotations/actions";
import type { ActionResult } from "@/lib/actions";
import { can, getSession } from "@/lib/auth/session";
import { paymentRecordError } from "@/lib/finance";
import { inputVatError } from "@/lib/finance/input-vat";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { transferFile, transferFileExt } from "@/lib/transfer-file";

const id = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function fail(error: { code?: string } | null, what: string): ActionResult<never> {
  console.error(`[finance] ${what} failed`, { code: error?.code });
  return { ok: false, error: error?.code === "42501" ? "noAccess" : "error" };
}
const done = (): ActionResult => {
  revalidatePath("/", "layout");
  return { ok: true };
};

/** Money received from a client: a contract payment (by the database function) or an addendum's own payment. */
export async function recordPayment(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({
      payment_id: z.string().regex(/^(ad:)?[0-9a-f-]{36}$/),
      paid_on: day,
      amount: z.number().positive().max(100_000_000),
      method: z.enum(["transfer", "cash", "cheque", "card"]),
      reference: z.string().trim().max(80).nullable(),
    })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  // an addendum's own payment: the same database rules (cumulative, partial stays requested, receipt)
  if (v.payment_id.startsWith("ad:")) {
    return recordAddendumPayment({ addendum_id: v.payment_id.slice(3), paid_on: v.paid_on, amount: v.amount, method: v.method, reference: v.reference });
  }
  const { error } = await supabase.rpc("record_client_payment", { p_payment: v.payment_id, p_paid_on: v.paid_on, p_amount: v.amount, p_method: v.method, p_reference: v.reference });
  if (error) {
    const why = error.code === "22023" ? paymentRecordError(error.message) : null;
    if (why) return { ok: false, error: why };
    return fail(error, "record payment");
  }
  after(runBackground);
  return done();
}

/**
 * Money received by bank transfer with the bank's proof attached (owner, Dec 2026). The file is checked
 * (bytes, ≤ 4 MB), stored by the server under the payment's contract, then the database records the
 * money and keeps the file as a confirmed receipt in one transaction; a refusal removes the file.
 */
export async function recordPaymentProof(fd: FormData): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({
      target: z.string().regex(/^(ad:)?[0-9a-f-]{36}$/),
      paid_on: day,
      amount: z.number().positive().max(100_000_000),
      reference: z.string().trim().max(80).nullable(),
    })
    .strict()
    .safeParse({
      target: fd.get("target"),
      paid_on: fd.get("paid_on"),
      amount: Number(fd.get("amount")),
      reference: (fd.get("reference") as string | null) || null,
    });
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const file = await transferFile(fd.get("file"));
  if (!file.ok) return file;
  const supabase = await createClient();
  const orgId = session.organization.id;
  // the payment's contract, read as the user (RLS + project scope): the file goes under it
  const isAd = v.target.startsWith("ad:");
  // read with the server's client: an addendum is readable to quotes / projects viewers only, while
  // finance may record its money — record_payment_with_proof checks membership, finance.manage and
  // project access itself
  const admin = createAdminClient();
  const { data: row } = await admin
    .from(isAd ? "addenda" : "contract_payments")
    .select("contract_id")
    .eq("id", isAd ? v.target.slice(3) : v.target)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!row?.contract_id) return { ok: false, error: "noAccess" };
  const path = `${orgId}/${row.contract_id}/${crypto.randomUUID()}.${transferFileExt(file.type)}`;
  const up = await admin.storage.from("transfer-proofs").upload(path, file.bytes, { contentType: file.type, upsert: false });
  if (up.error) {
    console.error("[finance] transfer proof upload failed");
    return { ok: false, error: "error" };
  }
  const { error } = await supabase.rpc("record_payment_with_proof", {
    p_target: v.target, p_paid_on: v.paid_on, p_amount: v.amount, p_reference: v.reference, p_path: path, p_type: file.type, p_hash: file.hash,
  });
  if (error) {
    // remove the file only when the database refused (a lost answer may hide a saved record that names it)
    if (error.code) {
      const { error: rm } = await admin.storage.from("transfer-proofs").remove([path]);
      if (rm) console.error("[transfer-proof] file not removed", rm.message);
    }
    const why = error.code === "22023" ? paymentRecordError(error.message) : null;
    if (why) return { ok: false, error: why };
    return fail(error, "record payment with proof");
  }
  after(runBackground);
  return done();
}

/** Ask the client for a material-supply / custom payment (the database checks the rules). */
export async function requestPayment(input: unknown): Promise<ActionResult> {
  return requestContractPayment(input);
}

export async function setExpectedDate(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ payment_id: id, date: day.nullable() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("contract_payments").update({ expected_date: parsed.data.date }).eq("id", parsed.data.payment_id).eq("organization_id", session.organization.id);
  return error ? fail(error, "expected date") : done();
}

/** Cash in the bank today and the monthly payday (the forecast starts from them). */
export async function saveCashSettings(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const money = z.number().min(-100_000_000).max(1_000_000_000);
  const parsed = z
    .object({ cash_balance: money, cash_balance_on: day, box_balance: money.nullable().optional(), box_balance_on: day.nullable().optional(), payday: z.number().int().min(1).max(28), sub_payday: z.number().int().min(0).max(6).optional() })
    .strict()
    // the box: both or neither; a balance's day can't be in the future (it's the end of that day)
    .refine((v) => (v.box_balance == null) === (v.box_balance_on == null), { message: "boxPair" })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
  if (parsed.data.cash_balance_on > today || (parsed.data.box_balance_on ?? "") > today) return { ok: false, error: "balanceFuture" };
  const supabase = await createClient();
  const { error } = await supabase.from("finance_settings").upsert({ organization_id: session.organization.id, ...parsed.data });
  return error ? fail(error, "cash settings") : done();
}

/** One-tap decision from the owner's home: the database applies it to the quote, purchase or addendum. */
export async function decideFromDashboard(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "approvals.decide")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ approval_id: id, decision: z.enum(["approved", "rejected"]) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data: a } = await supabase.from("approvals").select("entity").eq("id", parsed.data.approval_id).eq("organization_id", session.organization.id).maybeSingle();
  if (!a) {
    // a repair cost waiting to be taken off a subcontractor (piece 4هـ-2): its own table, its own function
    const { data: b } = await supabase.from("subcontractor_backcharges").select("id").eq("id", parsed.data.approval_id).eq("organization_id", session.organization.id).maybeSingle();
    if (!b) return { ok: false, error: "invalid" };
    const { error } = await supabase.rpc("decide_sub_backcharge", { p_id: b.id, p_approve: parsed.data.decision === "approved" });
    if (error) return { ok: false, error: backchargeError(error.message) };
    revalidatePath("/", "layout");
    return { ok: true };
  }
  if (a.entity === "quote") {
    const r = await decideApproval({ id: parsed.data.approval_id, decision: parsed.data.decision, note: null });
    if (r.ok) revalidatePath("/", "layout");
    return r;
  }
  const { error } = await supabase.from("approvals").update({ status: parsed.data.decision }).eq("id", parsed.data.approval_id).eq("status", "pending");
  if (!error) after(runBackground);
  return error ? fail(error, "decide") : done();
}

/** A refused receipt decision → the screen's message (never the database text). */
function transferError(error: { code?: string; message?: string }): ActionResult<never> {
  if (error.code === "22023" && /not pending/.test(error.message ?? "")) return { ok: false, error: "transferDecided" };
  if (error.code === "22023" && /reason/.test(error.message ?? "")) return { ok: false, error: "transferReason" };
  if (error.code === "22023" && /recorded since/.test(error.message ?? "")) return { ok: false, error: "transferRecordedSince" };
  const why = error.code === "22023" ? paymentRecordError(error.message ?? "") : null;
  if (why) return { ok: false, error: why };
  return fail(error, "transfer receipt");
}

/**
 * A transfer receipt from the client page, after checking the bank (owner, Nov 2026): record the money
 * (the same database recording as «تسجيل استلام»), or — `record: false` — close a receipt whose money
 * was already recorded another way.
 */
export async function confirmTransferProof(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z
    .discriminatedUnion("record", [
      z.object({ id, record: z.literal(true), paid_on: day, amount: z.number().positive().max(100_000_000), reference: z.string().trim().max(80).nullable() }).strict(),
      z.object({ id, record: z.literal(false) }).strict(),
    ])
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_transfer_proof", {
    p_id: v.id, p_record: v.record, p_paid_on: v.record ? v.paid_on : null, p_amount: v.record ? v.amount : null, p_reference: v.record ? v.reference || null : null,
  });
  if (error) return transferError(error);
  if (v.record) after(runBackground);
  return done();
}

/** The money didn't arrive (or the receipt is wrong): the client reads the reason on his page. */
export async function rejectTransferProof(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id, reason: z.string().trim().min(3, "required").max(500) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "transferReason" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_transfer_proof", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  return error ? transferError(error) : done();
}

/** A quarter's purchase VAT came back: «حصّلتها» closes it (finance.manage; the database checks it again). */
export async function closeInputVat(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage") || !can(session, "purchases.view")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({ period: z.string().regex(/^\d{4}-(01|04|07|10)-01$/), amount: z.number().min(0).max(1e9), on: day, note: z.string().trim().max(500).nullable().optional() })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_input_vat_period", { p_org: session.organization.id, p_period: v.period, p_recovered: v.amount, p_on: v.on, p_note: v.note ?? null });
  if (error) {
    const known = inputVatError(error.message);
    return known ? { ok: false, error: known } : fail(error, "close input vat");
  }
  return done();
}

/** Undo a closing (a wrong amount): the quarter is open again and the projects' cost goes back. */
export async function reopenInputVat(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage") || !can(session, "purchases.view")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reopen_input_vat_period", { p_id: parsed.data.id });
  if (error) {
    const known = inputVatError(error.message);
    return known ? { ok: false, error: known } : fail(error, "reopen input vat");
  }
  return done();
}

/*
 * «جاري المالك» (piece 5د-1): the owner's own money in and out — drawings, an advance to himself, its
 * repayment, a deposit. The owner only (the database checks private.is_owner again); never edited: a
 * mistake is cancelled with a reason and recorded again.
 */
const ownerMoveInput = z.object({
  key: z.uuid(),
  kind: z.enum(["drawing", "advance", "repay", "deposit"]),
  account: z.enum(["bank", "cash"]),
  amount: z.number().positive().max(100_000_000).refine((v) => Math.round(v * 100) / 100 === v, "number"),
  day,
  reference: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  due: day.nullable().optional(),
}).strict();

/** the database's refusals, by what it said */
function ownerMoveError(message: string): string | null {
  if (message.includes("more than owed")) return "ownerMoreThanOwed";
  if (message.includes("repay before advance")) return "ownerRepayBefore";
  if (message.includes("cancel the repayment first")) return "ownerCancelRepayFirst";
  if (message.includes("future date")) return "futureDate";
  if (message.includes("invalid due date")) return "ownerDueBefore";
  if (message.includes("key changed")) return "ownerKeyChanged";
  if (message.includes("already cancelled")) return "ownerAlreadyCancelled";
  if (message.includes("reason required")) return "reasonShort";
  // its job reached Qoyod (for the day they are released, Munira): a correction there, not a cancellation here
  if (message.includes("sent to qoyod")) return "subPaySentQoyod";
  return null;
}

export async function recordOwnerMovement(input: unknown): Promise<ActionResult<{ number: string }>> {
  const session = await getSession();
  if (session.role !== "owner") return { ok: false, error: "noAccess" };
  const parsed = ownerMoveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  if (v.due && (v.kind !== "advance" || v.due < v.day)) return { ok: false, error: "ownerDueBefore", fieldErrors: { due: "ownerDueBefore" } };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_owner_movement", {
    p_org: session.organization.id, p_kind: v.kind, p_account: v.account, p_amount: v.amount, p_day: v.day,
    p_reference: v.reference || null, p_note: v.note || null, p_due: v.kind === "advance" ? v.due ?? null : null, p_key: v.key,
  });
  if (error) {
    const known = ownerMoveError(error.message ?? "");
    if (known) return { ok: false, error: known, fieldErrors: known === "ownerMoreThanOwed" ? { amount: known } : known === "futureDate" || known === "ownerRepayBefore" ? { day: known } : known === "ownerDueBefore" ? { due: known } : undefined };
    return fail(error, "record owner movement");
  }
  revalidatePath("/", "layout");
  return { ok: true, data: { number: data as string } };
}

export async function cancelOwnerMovement(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (session.role !== "owner") return { ok: false, error: "noAccess" };
  const parsed = z.object({ id, reason: z.string().trim().min(3).max(300) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: { reason: "reasonShort" } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_owner_movement", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    const known = ownerMoveError(error.message ?? "");
    return known ? { ok: false, error: known } : fail(error, "cancel owner movement");
  }
  return done();
}

/*
 * «سند تحويل داخلي» (TR-, cash sheet piece 1): cash drawn from the bank into the box, or deposited from the box
 * into the bank. finance.manage records (the database checks again); the owner alone cancels; never edited.
 */
const cashTransferInput = z.object({
  key: z.uuid(),
  direction: z.enum(["to_cash", "to_bank"]),
  amount: z.number().positive().max(100_000_000).refine((v) => Math.round(v * 100) / 100 === v, "number"),
  day,
  reason: z.string().trim().min(3).max(300),
  reference: z.string().trim().max(80).nullable().optional(),
}).strict();

function cashTransferError(message: string): string | null {
  if (message.includes("future date")) return "futureDate";
  if (message.includes("key changed")) return "ownerKeyChanged";
  if (message.includes("already cancelled")) return "ownerAlreadyCancelled";
  if (message.includes("reason required")) return "reasonShort";
  if (message.includes("sent to qoyod")) return "subPaySentQoyod";
  return null;
}

export async function recordCashTransfer(input: unknown): Promise<ActionResult<{ number: string }>> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = cashTransferInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: parsed.error.issues.some((i) => i.path[0] === "reason") ? { reason: "reasonShort" } : undefined };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_cash_transfer", {
    p_org: session.organization.id, p_direction: v.direction, p_amount: v.amount, p_day: v.day, p_reason: v.reason, p_reference: v.reference || null, p_key: v.key,
  });
  if (error) {
    const known = cashTransferError(error.message ?? "");
    if (known) return { ok: false, error: known, fieldErrors: known === "futureDate" ? { day: known } : known === "reasonShort" ? { reason: known } : undefined };
    return fail(error, "record cash transfer");
  }
  revalidatePath("/", "layout");
  return { ok: true, data: { number: data as string } };
}

export async function cancelCashTransfer(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (session.role !== "owner") return { ok: false, error: "noAccess" };
  const parsed = z.object({ id, reason: z.string().trim().min(3).max(300) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: { reason: "reasonShort" } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_cash_transfer", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    const known = cashTransferError(error.message ?? "");
    return known ? { ok: false, error: known } : fail(error, "cancel cash transfer");
  }
  return done();
}
