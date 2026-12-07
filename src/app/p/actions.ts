"use server";

import { clientIdNumber } from "@/lib/validation/national-id";
import { createHash, randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/lib/actions";
import { NUMBER_RE, TOKEN_RE } from "@/lib/portal";
import { quoteDecisionError } from "@/lib/portal-flow";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { runBackground } from "@/lib/background";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { readTransferReceipt, type TransferMedia } from "@/lib/ai/transfer";
import { asRead, pdfPages, prefillFromRead, transferFlags, transferSendSchema, type TransferRead } from "@/lib/transfers";

/**
 * Why this link can't act for the client, or null when it can: a link given to someone else (this
 * project only) shows the page but never answers for him; a stopped / expired link does nothing.
 */
async function sharedLink(number: string, token: string): Promise<"sharedLink" | "linkInvalid" | "error" | null> {
  const { data, error } = await createAdminClient().rpc("portal_link_single", { p_number: number, p_token: token });
  if (error) return "error";
  if (data === null) return "linkInvalid";
  return data === false ? null : "sharedLink";
}

const acceptSchema = z
  .object({
    number: z.string().regex(NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    name: z.string().trim().min(2, "required").max(160),
    agree: z.literal(true),
    // optional drawn signature as a PNG data URL (size-limited)
    signature: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(200_000).nullable(),
    /** the option the client chose (contracts offered with options) */
    version: z.number().int().min(1).max(1000).nullable().optional(),
    /** asked only when the client's record has no ID number (the database ignores it otherwise) */
    id_number: clientIdNumber.nullable().optional(),
  })
  .strict();

/** The client accepts the quote and contract from their page. */
export async function acceptPortal(input: unknown): Promise<ActionResult> {
  const parsed = acceptSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const ip = await clientIp();
  if ((await rateLimit(`portal:accept:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const ua = (await headers()).get("user-agent") ?? "";
  const v = parsed.data;
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_accept", {
    p_number: v.number, p_token: v.token, p_name: v.name, p_signature: v.signature, p_ip: ip, p_user_agent: ua, p_version: v.version ?? null, p_id_number: v.id_number ?? null,
  });
  if (error) {
    if (error.code === "22023" && /choose an option/.test(error.message)) return { ok: false, error: "chooseOption" };
    if (error.code === "22023" && /id required/.test(error.message)) return { ok: false, error: "idRequired" };
    console.error("[portal] accept failed", { code: error.code });
    return { ok: false, error: "error" };
  }
  if (data) after(runBackground);
  return data ? { ok: true } : { ok: false, error: "linkInvalid" };
}

const confirmSchema = z
  .object({
    number: z.string().regex(NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    stage_id: z.uuid(),
    name: z.string().trim().min(2, "required").max(160),
    signature: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(200_000).nullable(),
  })
  .strict();

/** The client confirms receipt of a stage (the final one with a signature = handover certificate). */
export async function confirmStagePortal(input: unknown): Promise<ActionResult> {
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:confirm:${ip}`, 20, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const ua = (await headers()).get("user-agent") ?? "";
  const v = parsed.data;
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_confirm_stage", {
    p_number: v.number, p_token: v.token, p_stage: v.stage_id, p_name: v.name, p_signature: v.signature, p_ip: ip, p_user_agent: ua,
  });
  if (error) {
    console.error("[portal] confirm failed", { code: error.code });
    if (error.message?.includes("measurement pending")) return { ok: false, error: "measurePending" };
    return { ok: false, error: error.message?.includes("signature") ? "signatureRequired" : "error" };
  }
  if (data) after(runBackground);
  if (data) return { ok: true };
  // already received (the client confirmed in another tab, or its remark period passed): not a dead link
  const { data: st } = await createAdminClient().from("project_stages").select("status").eq("id", v.stage_id).maybeSingle();
  return { ok: false, error: st?.status === "confirmed" ? "stageAlready" : "linkInvalid" };
}

const MAX_PHOTO = 4 * 1024 * 1024;

/** The client posts a note (with up to 6 photos, already shrunk to JPEG in the browser). */
export async function addNotePortal(fd: FormData): Promise<ActionResult> {
  const number = String(fd.get("number") ?? "");
  const token = String(fd.get("token") ?? "");
  const body = String(fd.get("body") ?? "").trim();
  const stage = String(fd.get("stage_id") ?? "");
  const files = fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (!NUMBER_RE.test(number) || !TOKEN_RE.test(token) || body.length < 1 || body.length > 2000 || files.length > 6) return { ok: false, error: "invalid" };
  if (stage && !z.uuid().safeParse(stage).success) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:note:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };

  const admin = createAdminClient();
  // the token decides which contract the photos belong to
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(number, token); if (refused) return { ok: false, error: refused }; }
  const { data: ex } = await admin.rpc("portal_execution", { p_number: number, p_token: token });
  const e = ex as unknown as { org_id: string; contract_id: string } | null;
  if (!e) return { ok: false, error: "linkInvalid" };
  // notes are for accepted contracts only — check before storing any photo
  const { data: c } = await admin.from("contracts").select("status").eq("id", e.contract_id).maybeSingle();
  if (c?.status !== "accepted") return { ok: false, error: "linkInvalid" };

  const paths: string[] = [];
  for (const f of files) {
    if (f.size > MAX_PHOTO) return { ok: false, error: "fileTooLarge" };
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return { ok: false, error: "fileType" };
    const path = `${e.org_id}/${e.contract_id}/client/${randomUUID()}.jpg`;
    const { error } = await admin.storage.from("project-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    if (error) {
      console.error("[portal] note photo upload failed");
      return { ok: false, error: "error" };
    }
    paths.push(path);
  }
  const { data, error } = await admin.rpc("portal_add_note", { p_number: number, p_token: token, p_stage: stage || null, p_body: body, p_photos: paths });
  if (error?.message?.includes("stages changed")) {
    // the page was opened before the project's stages were updated: nothing kept, it reloads them
    await admin.storage.from("project-photos").remove(paths);
    return { ok: false, error: "stagesChanged" };
  }
  if (error || !data) {
    console.error("[portal] add note failed", { code: error?.code });
    return { ok: false, error: "error" };
  }
  after(runBackground);
  return { ok: true };
}

const addendumSchema = z
  .object({
    number: z.string().regex(NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    addendum_id: z.uuid(),
    name: z.string().trim().min(2, "required").max(160),
    agree: z.literal(true),
    signature: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(200_000).nullable(),
  })
  .strict();

/** The client accepts additional works (addendum) from their page. */
export async function acceptAddendumPortal(input: unknown): Promise<ActionResult> {
  const parsed = addendumSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:addendum:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const ua = (await headers()).get("user-agent") ?? "";
  const v = parsed.data;
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_accept_addendum", {
    p_number: v.number, p_token: v.token, p_addendum: v.addendum_id, p_name: v.name, p_signature: v.signature, p_ip: ip, p_user_agent: ua,
  });
  if (error) {
    console.error("[portal] addendum accept failed", { code: error.code });
    return { ok: false, error: "error" };
  }
  if (data) after(runBackground);
  return data ? { ok: true } : { ok: false, error: "linkInvalid" };
}

/** The client opens a maintenance request during the warranty (text + up to 6 photos, JPEG from the browser). */
export async function addMaintenancePortal(fd: FormData): Promise<ActionResult> {
  const number = String(fd.get("number") ?? "");
  const token = String(fd.get("token") ?? "");
  const body = String(fd.get("body") ?? "").trim();
  const files = fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (!NUMBER_RE.test(number) || !TOKEN_RE.test(token) || body.length < 1 || body.length > 2000 || files.length > 6) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:maint:${ip}`, 6, 600)) !== "ok") return { ok: false, error: "rateLimited" };

  const admin = createAdminClient();
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(number, token); if (refused) return { ok: false, error: refused }; }
  const { data: w } = await admin.rpc("portal_warranty", { p_number: number, p_token: token });
  const x = w as unknown as { org_id: string; contract_id: string; active: boolean } | null;
  if (!x) return { ok: false, error: "linkInvalid" };
  if (!x.active) return { ok: false, error: "warrantyEnded" };

  const paths: string[] = [];
  for (const f of files) {
    if (f.size > MAX_PHOTO) return { ok: false, error: "fileTooLarge" };
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return { ok: false, error: "fileType" };
    const path = `${x.org_id}/${x.contract_id}/client/${randomUUID()}.jpg`;
    const { error } = await admin.storage.from("project-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    if (error) {
      console.error("[portal] maintenance photo upload failed");
      return { ok: false, error: "error" };
    }
    paths.push(path);
  }
  const { data, error } = await admin.rpc("portal_add_maintenance", { p_number: number, p_token: token, p_body: body, p_photos: paths });
  if (error || !data) {
    console.error("[portal] maintenance request failed", { code: error?.code });
    return { ok: false, error: "error" };
  }
  after(runBackground);
  return { ok: true, message: data };
}

/** The client confirms a maintenance request was fixed. */
export async function confirmMaintenancePortal(input: unknown): Promise<ActionResult> {
  const parsed = z.object({ number: z.string().regex(NUMBER_RE), token: z.string().regex(TOKEN_RE), request_id: z.uuid() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:maintok:${ip}`, 20, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(parsed.data.number, parsed.data.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_confirm_maintenance", { p_number: parsed.data.number, p_token: parsed.data.token, p_request: parsed.data.request_id });
  if (error) {
    console.error("[portal] maintenance confirm failed", { code: error.code });
    return { ok: false, error: "error" };
  }
  return data ? { ok: true } : { ok: false, error: "linkInvalid" };
}

// --- The quote stage (one link for every stage; owner, Nov 2026) -------------------------------

const quoteRef = { number: z.string().regex(NUMBER_RE), token: z.string().regex(TOKEN_RE) };

/** A refused answer → the client's message (never the database text). */
function quoteRefused(error: { code?: string; message?: string }, what: string): ActionResult {
  const why = quoteDecisionError(error);
  if (why) return { ok: false, error: why };
  console.error(`[portal] quote ${what} failed`, { code: error.code });
  return { ok: false, error: "error" };
}

const acceptQuoteSchema = z
  .object({
    ...quoteRef,
    name: z.string().trim().min(2, "required").max(160),
    agree: z.literal(true),
    /** the option the client chose (quotes offered with options) */
    version: z.number().int().min(1).max(1000).nullable().optional(),
    /** asked only when the client's record has no ID number (the database ignores it otherwise) */
    id_number: clientIdNumber.nullable().optional(),
  })
  .strict();

/** The client accepts the quote (name; the option when several are offered). Prices don't change. */
export async function acceptQuotePortal(input: unknown): Promise<ActionResult> {
  const parsed = acceptQuoteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:quote:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const ua = (await headers()).get("user-agent") ?? "";
  const v = parsed.data;
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_accept_quote", {
    p_number: v.number, p_token: v.token, p_name: v.name, p_ip: ip, p_user_agent: ua, p_version: v.version ?? null, p_id_number: v.id_number ?? null,
  });
  if (error) return quoteRefused(error, "accept");
  if (data) after(runBackground);
  return data ? { ok: true } : { ok: false, error: "linkInvalid" };
}

const changesSchema = z.object({ ...quoteRef, note: z.string().trim().min(1, "required").max(2000) }).strict();

/** The client asks for changes (a note); a new version of the quote clears it. */
export async function requestQuoteChangesPortal(input: unknown): Promise<ActionResult> {
  const parsed = changesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:quote:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const ua = (await headers()).get("user-agent") ?? "";
  const v = parsed.data;
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_request_quote_changes", { p_number: v.number, p_token: v.token, p_note: v.note, p_ip: ip, p_user_agent: ua });
  if (error) return quoteRefused(error, "changes");
  if (data) after(runBackground);
  return data ? { ok: true } : { ok: false, error: "linkInvalid" };
}

const rejectSchema = z.object({ ...quoteRef, reason: z.string().trim().max(2000).nullable() }).strict();

/** The client declines the quote (optional reason). Final. */
export async function rejectQuotePortal(input: unknown): Promise<ActionResult> {
  const parsed = rejectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:quote:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const ua = (await headers()).get("user-agent") ?? "";
  const v = parsed.data;
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_reject_quote", { p_number: v.number, p_token: v.token, p_reason: v.reason || null, p_ip: ip, p_user_agent: ua });
  if (error) return quoteRefused(error, "reject");
  if (data) after(runBackground);
  return data ? { ok: true } : { ok: false, error: "linkInvalid" };
}

const measureSchema = z
  .object({
    number: z.string().regex(NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    measurement_id: z.uuid(),
    approve: z.boolean(),
    name: z.string().trim().min(2, "required").max(160),
    note: z.string().trim().max(2000).nullable(),
    signature: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(200_000).nullable(),
  })
  .strict()
  // approving needs the signature; a comment needs the text
  .refine((v) => (v.approve ? !!v.signature : (v.note ?? "").length >= 3), { path: ["note"], message: "required" });

/** The client signs a measurement sheet, or sends a comment on it (owner, Nov 2026). */
export async function answerMeasurementPortal(input: unknown): Promise<ActionResult> {
  const parsed = measureSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const ip = await clientIp();
  if ((await rateLimit(`portal:measure:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const ua = (await headers()).get("user-agent") ?? "";
  const v = parsed.data;
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data, error } = await createAdminClient().rpc("portal_answer_measurement", {
    p_number: v.number, p_token: v.token, p_measurement: v.measurement_id, p_approve: v.approve, p_name: v.name, p_note: v.note,
    p_signature: v.approve ? v.signature : null, p_ip: ip, p_user_agent: ua,
  });
  if (error) {
    console.error("[portal] measurement answer failed", { code: error.code });
    return { ok: false, error: error.message?.includes("signature") ? "signatureRequired" : "error" };
  }
  if (data) after(runBackground);
  return data ? { ok: true } : { ok: false, error: "linkInvalid" };
}

// --- Transfer receipts (owner, Nov 2026) --------------------------------------------------------
// The client uploads the bank's receipt for a payment asked for. «read» fills his form (AI); «send»
// stores the file and the receipt for finance to confirm — it never records the money by itself.

const MAX_RECEIPT = 4 * 1024 * 1024;

/** the file's own bytes decide its type (never the name or the browser's claim) */
function receiptType(b: Uint8Array): TransferMedia | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf";
  return null;
}

async function receiptFile(fd: FormData): Promise<{ ok: true; bytes: Uint8Array; type: TransferMedia; hash: string } | { ok: false; error: string }> {
  const f = fd.get("file");
  if (!(f instanceof File) || f.size === 0) return { ok: false, error: "invalid" };
  if (f.size > MAX_RECEIPT) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = receiptType(bytes);
  if (!type) return { ok: false, error: "fileType" };
  return { ok: true, bytes, type, hash: createHash("sha256").update(bytes).digest("hex") };
}

type TransferContext = { org_id: string; contract_id: string; iban: string | null; due: { target: string; amount: number }[]; pending: number; allow_read: boolean; read: unknown };

/** a PDF longer than a receipt (3 pages) is never sent to the AI */
const MAX_AI_PAGES = 3;

/**
 * One AI reading of the file — only when the database allows it (something to pay, room for another
 * receipt, ≤ 15 readings a day per contract). Kept a day by its hash (a failed one too: it counts).
 */
async function readOnce(number: string, token: string, file: { bytes: Uint8Array; type: TransferMedia; hash: string }, ctx: TransferContext): Promise<TransferRead | null> {
  if (ctx.read) return asRead(ctx.read);
  if (!ctx.allow_read) return null;
  if (file.type === "application/pdf" && pdfPages(file.bytes) > MAX_AI_PAGES) return null;
  const r = await readTransferReceipt(file.bytes, file.type);
  await createAdminClient().rpc("portal_keep_transfer_read", { p_number: number, p_token: token, p_hash: file.hash, p_read: (r.ok ? r.read : { failed: true }) as unknown as Json });
  return r.ok ? r.read : null;
}

/** Reads the receipt so the client's form is filled (amount, date, reference). Nothing is stored but the reading. */
export async function readTransferPortal(fd: FormData): Promise<ActionResult<{ amount: number | null; date: string | null; reference: string | null }>> {
  const number = String(fd.get("number") ?? "");
  const token = String(fd.get("token") ?? "");
  if (!NUMBER_RE.test(number) || !TOKEN_RE.test(token)) return { ok: false, error: "invalid" };
  const ip = await clientIp();
  if ((await rateLimit(`portal:transfer-read:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const file = await receiptFile(fd);
  if (!file.ok) return file;
  const admin = createAdminClient();
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(number, token); if (refused) return { ok: false, error: refused }; }
  const { data } = await admin.rpc("portal_transfer_context", { p_number: number, p_token: token, p_hash: file.hash });
  const ctx = data as unknown as TransferContext | null;
  if (!ctx) return { ok: false, error: "linkInvalid" };
  // no reading (AI off / failed / not allowed now): the client fills the form himself — never an error for him
  return { ok: true, data: prefillFromRead(await readOnce(number, token, file, ctx)) };
}

/** Sends the receipt: stores the file, then the receipt (pending) — finance is told and confirms. */
export async function sendTransferPortal(fd: FormData): Promise<ActionResult> {
  const parsed = transferSendSchema.safeParse({
    number: fd.get("number"), token: fd.get("token"), target: fd.get("target"), amount: fd.get("amount"), date: fd.get("date"), reference: fd.get("reference") ?? null,
  });
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const v = parsed.data;
  const ip = await clientIp();
  if ((await rateLimit(`portal:transfer:${ip}`, 10, 600)) !== "ok") return { ok: false, error: "rateLimited" };
  const file = await receiptFile(fd);
  if (!file.ok) return file;
  const admin = createAdminClient();
  // a link shared with someone else (this project only) never answers for the client
  { const refused = await sharedLink(v.number, v.token); if (refused) return { ok: false, error: refused }; }
  const { data } = await admin.rpc("portal_transfer_context", { p_number: v.number, p_token: v.token, p_hash: file.hash });
  const ctx = data as unknown as TransferContext | null;
  if (!ctx) return { ok: false, error: "linkInvalid" };
  if (!ctx.due.some((d) => d.target === v.target)) return { ok: false, error: "transferNothingDue" };
  // refused anyway: no AI reading spent on it
  if (ctx.pending >= 5) return { ok: false, error: "transferTooMany" };
  // the reading made when he chose the file (else read now; no reading is itself a flag)
  const read = await readOnce(v.number, v.token, file, ctx);
  const flags = transferFlags(read, { amount: v.amount, date: v.date, reference: v.reference }, ctx.iban);
  const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
  const path = `${ctx.org_id}/${ctx.contract_id}/${randomUUID()}.${ext}`;
  const up = await admin.storage.from("transfer-proofs").upload(path, file.bytes, { contentType: file.type, upsert: false });
  if (up.error) {
    console.error("[portal] transfer receipt upload failed");
    return { ok: false, error: "error" };
  }
  const ua = (await headers()).get("user-agent") ?? "";
  const { data: id, error } = await admin.rpc("portal_add_transfer_proof", {
    p_number: v.number, p_token: v.token, p_target: v.target, p_amount: v.amount, p_date: v.date, p_reference: v.reference,
    p_path: path, p_type: file.type, p_ai: (read as unknown as Json) ?? null, p_flags: flags, p_ip: ip, p_user_agent: ua, p_hash: file.hash,
  });
  if (error || !id) {
    // the receipt wasn't kept: its file goes too
    await admin.storage.from("transfer-proofs").remove([path]);
    if (error?.message?.includes("too many")) return { ok: false, error: "transferTooMany" };
    if (error?.message?.includes("nothing due")) return { ok: false, error: "transferNothingDue" };
    if (error?.message?.includes("invalid receipt")) return { ok: false, error: "invalid" };
    if (error) console.error("[portal] transfer receipt failed", { code: error.code });
    return { ok: false, error: error ? "error" : "linkInvalid" };
  }
  after(runBackground);
  return { ok: true };
}
