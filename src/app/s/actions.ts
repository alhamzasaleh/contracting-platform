"use server";

import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { runBackground } from "@/lib/background";
import { answerError } from "@/lib/maintenance-forward";
import { orderAnswerError } from "@/lib/maintenance-order";
import { TOKEN_RE } from "@/lib/portal-token";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { SUB_NUMBER_RE, SUB_VOUCHER_RE } from "@/lib/subcontractors/statement";
import { receiptError } from "@/lib/subcontractors/receipt";
import { agreementError, SUB_AGREEMENT_RE } from "@/lib/subcontractors/agreement";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The subcontractor answers a warranty request on his own page (piece 4هـ-1):
 * accept with a visit day, decline with a reason, or say it's finished with
 * photos. Read by the server only: rate limited per IP, then the database
 * checks his link (hash, expiry, revocation, active) and that the request is his.
 */

const MAX_PHOTO = 4 * 1024 * 1024;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const answerSchema = z
  .object({
    number: z.string().regex(SUB_NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    forward: z.uuid(),
    action: z.enum(["accept", "decline"]),
    visit: z.string().regex(DAY).nullable().optional(),
    reason: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

async function limited(): Promise<ActionResult | null> {
  const rl = await rateLimit(`sub:maint:${await clientIp()}`, 20, 600);
  return rl === "ok" ? null : { ok: false, error: "rateLimited" };
}

/** He accepts (with the day he'll come) or declines (with his reason). */
export async function answerSubMaintenance(input: unknown): Promise<ActionResult> {
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  if (v.action === "accept" && !v.visit) return { ok: false, error: "subVisitNeeded" };
  if (v.action === "decline" && (v.reason?.length ?? 0) < 3) return { ok: false, error: "subReasonNeeded" };
  { const refused = await limited(); if (refused) return refused; }
  const { data, error } = await createAdminClient().rpc("subcontractor_portal_answer_maintenance", {
    p_number: v.number, p_token: v.token, p_forward: v.forward, p_action: v.action,
    p_visit: v.action === "accept" ? (v.visit ?? null) : null, p_reason: v.action === "decline" ? (v.reason ?? null) : null, p_photos: [],
  });
  if (error) {
    console.error("[sub-portal] maintenance answer failed", { code: error.code }); // never the message
    return { ok: false, error: answerError(error.message) };
  }
  if (!data) return { ok: false, error: "linkInvalid" };
  after(runBackground);
  return { ok: true };
}

/** He says the repair is done, with up to 4 photos (uploaded by the server to the project's folder). */
export async function finishSubMaintenance(fd: FormData): Promise<ActionResult> {
  const number = String(fd.get("number") ?? "");
  const token = String(fd.get("token") ?? "");
  const forward = String(fd.get("forward") ?? "");
  const files = fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (!SUB_NUMBER_RE.test(number) || !TOKEN_RE.test(token) || !z.uuid().safeParse(forward).success || files.length > 4) return { ok: false, error: "invalid" };
  { const refused = await limited(); if (refused) return refused; }
  const admin = createAdminClient();
  const { data: target } = await admin.rpc("subcontractor_portal_forward_target", { p_number: number, p_token: token, p_forward: forward });
  const x = target as unknown as { org: string; contract: string } | null;
  if (!x) {
    // an expired / revoked link says so, not «accept it first» (Munira)
    const { data: live } = await admin.rpc("subcontractor_portal_maintenance", { p_number: number, p_token: token });
    return { ok: false, error: live == null ? "linkInvalid" : "subNotAccepted" };
  }

  const paths: string[] = [];
  const drop = async () => { if (paths.length) await admin.storage.from("project-photos").remove(paths); };
  for (const f of files) {
    if (f.size > MAX_PHOTO) { await drop(); return { ok: false, error: "fileTooLarge" }; }
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) { await drop(); return { ok: false, error: "fileType" }; }
    const path = `${x.org}/${x.contract}/sub/${randomUUID()}.jpg`;
    const { error } = await admin.storage.from("project-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    if (error) {
      console.error("[sub-portal] maintenance photo upload failed");
      await drop();
      return { ok: false, error: "error" };
    }
    paths.push(path);
  }
  const { data, error } = await admin.rpc("subcontractor_portal_answer_maintenance", {
    p_number: number, p_token: token, p_forward: forward, p_action: "done", p_visit: null, p_reason: null, p_photos: paths,
  });
  if (error || !data) {
    // a refused «done» keeps no files behind
    await drop();
    if (error) console.error("[sub-portal] maintenance done failed", { code: error.code });
    return { ok: false, error: error ? answerError(error.message) : "linkInvalid" };
  }
  after(runBackground);
  return { ok: true };
}

const receiptSchema = z
  .object({
    number: z.string().regex(SUB_NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    voucher: z.string().regex(SUB_VOUCHER_RE),
    action: z.enum(["received", "reported"]),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

export type SubReceipt = { status: "received" | "reported"; received_at: string | null; reported_at: string | null; note: string | null };

/**
 * He says a voucher reached him («استلمتها», final) or not yet («ما وصلتني بعد», once, optional note) — piece 5أ.
 * Nothing about his money moves. Rate limited per IP; the database checks his link and that the voucher is his.
 */
export async function answerSubPayment(input: unknown): Promise<ActionResult<SubReceipt>> {
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const note = v.action === "reported" ? (v.note?.trim() || null) : null;
  if (note && note.length < 3) return { ok: false, error: "subReceiptNote" };
  const ip = await clientIp();
  const rl = await rateLimit(`sub:receipt:${ip}`, 20, 600);
  if (rl !== "ok") return { ok: false, error: "rateLimited" };
  const agent = (await headers()).get("user-agent")?.slice(0, 500) ?? null;
  const { data, error } = await createAdminClient().rpc("subcontractor_portal_payment_ack", {
    p_number: v.number, p_token: v.token, p_voucher: v.voucher, p_action: v.action, p_note: note, p_ip: ip === "unknown" ? null : ip.slice(0, 64), p_user_agent: agent,
  });
  if (error) {
    console.error("[sub-portal] payment answer failed", { code: error.code }); // never the message
    return { ok: false, error: receiptError(error.message) };
  }
  if (!data) return { ok: false, error: "linkInvalid" };
  after(runBackground);
  return { ok: true, data: data as unknown as SubReceipt };
}

const agreementSchema = z
  .object({
    number: z.string().regex(SUB_NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    agreement: z.string().regex(SUB_AGREEMENT_RE),
    version: z.number().int().min(1).max(9999),
    action: z.enum(["sign", "remark"]),
    name: z.string().trim().max(160).nullable().optional(),
    signature: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(200_000).nullable().optional(),
    id_number: z.string().regex(/^\d{10}$/).nullable().optional(),
    remark: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export type SubAgreementAnswer = { status: "sent" | "signed"; signed_at: string | null; signed_name: string | null; remark?: string | null; remark_at?: string | null };

/**
 * He signs his agreement (name, drawn signature, his ID only when asked) or writes a remark instead (piece 5ب, ق7).
 * The version he read is named: a version staff withdrew meanwhile is refused («تغيّرت الاتفاقية»). Rate limited per IP.
 */
export async function signSubAgreementPortal(input: unknown): Promise<ActionResult<SubAgreementAnswer>> {
  const parsed = agreementSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  if (v.action === "sign") {
    if ((v.name?.length ?? 0) < 2) return { ok: false, error: "subAgreementName" };
    if (!v.signature) return { ok: false, error: "subAgreementSignature" };
  } else if ((v.remark?.length ?? 0) < 3) return { ok: false, error: "subAgreementRemark" };
  const ip = await clientIp();
  if ((await rateLimit(`sub:agreement:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const agent = (await headers()).get("user-agent")?.slice(0, 500) ?? null;
  const sign = v.action === "sign";
  const { data, error } = await createAdminClient().rpc("subcontractor_portal_sign_agreement", {
    p_number: v.number, p_token: v.token, p_agreement: v.agreement, p_version: v.version, p_action: v.action,
    p_name: sign ? (v.name ?? null) : null, p_signature: sign ? (v.signature ?? null) : null, p_id_number: sign ? (v.id_number ?? null) : null,
    p_remark: sign ? null : (v.remark ?? null), p_ip: ip === "unknown" ? null : ip.slice(0, 64), p_user_agent: agent,
  });
  if (error) {
    console.error("[sub-portal] agreement answer failed", { code: error.code }); // never the message
    return { ok: false, error: agreementError(error.message) };
  }
  if (!data) return { ok: false, error: "linkInvalid" };
  after(runBackground);
  return { ok: true, data: data as unknown as SubAgreementAnswer };
}

const orderSchema = z
  .object({
    number: z.string().regex(SUB_NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    order: z.uuid(),
    accept: z.boolean(),
    reason: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

/** He accepts an extra-work order (an agreement on that project is made for its amount) or declines it with a reason. */
export async function answerSubOrder(input: unknown): Promise<ActionResult> {
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  if (!v.accept && (v.reason?.length ?? 0) < 3) return { ok: false, error: "subReasonNeeded" };
  if ((await rateLimit(`sub:order:${await clientIp()}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const { data, error } = await createAdminClient().rpc("subcontractor_portal_answer_order", {
    p_number: v.number, p_token: v.token, p_order: v.order, p_accept: v.accept, p_reason: v.accept ? null : (v.reason ?? null),
  });
  if (error) {
    console.error("[sub-portal] order answer failed", { code: error.code }); // never the message
    return { ok: false, error: orderAnswerError(error.message) };
  }
  if (!data) return { ok: false, error: "linkInvalid" };
  after(runBackground);
  return { ok: true };
}
