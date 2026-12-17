"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldErrors, type ActionResult } from "@/lib/actions";
import { draftStageReport } from "@/lib/ai/stage-report";
import { can, getSession } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { sendProblem } from "@/lib/execution";
import { visitRefusal } from "@/lib/geo";
import { linkCoords } from "@/lib/geo-server";
import { measurementError } from "@/lib/measurements";

const id = z.uuid();
const MAX_BYTES = 4 * 1024 * 1024;
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

async function authorize() {
  const session = await getSession();
  if (!can(session, "projects.manage")) return { ok: false, error: "noAccess" } as const;
  return { supabase: await createClient(), orgId: session.organization.id, userId: session.userId, session };
}
type Ctx = Exclude<Awaited<ReturnType<typeof authorize>>, { ok: false }>;
const isCtx = (c: Awaited<ReturnType<typeof authorize>>): c is Ctx => !("ok" in c);

function fail(error: { code?: string; message?: string } | null, what: string): ActionResult<never> {
  console.error(`[projects] ${what} failed`, { code: error?.code });
  if (error?.code === "42501") return { ok: false, error: "noAccess" };
  if (error?.message?.includes("accepts the contract")) return { ok: false, error: "notAccepted" };
  return { ok: false, error: "error" };
}
const done = <T,>(data?: T): ActionResult<T> => {
  revalidatePath("/projects", "layout");
  return { ok: true, data };
};

/** The contract must be this organization's and accepted. */
async function contractOf(ctx: Ctx, contractId: string) {
  // through the function: a field supervisor (projects.manage) can't read contracts himself
  const { data } = await ctx.supabase.rpc("project_contracts", { p_org: ctx.orgId });
  const c = (data ?? []).find((x) => x.id === contractId);
  return c?.status === "accepted" ? { id: c.id, status: c.status, service: c.service } : null;
}

export async function checkIn(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({
      contract_id: id,
      latitude: z.number().min(-90).max(90).nullable(),
      longitude: z.number().min(-180).max(180).nullable(),
      accuracy_m: z.number().min(0).max(100_000).nullable(),
      note: z.string().trim().max(500).nullable(),
    })
    .strict()
    .refine((v) => (v.latitude == null) === (v.longitude == null))
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const { error } = await ctx.supabase.from("site_visits").insert({
    organization_id: ctx.orgId, contract_id: v.contract_id, latitude: v.latitude, longitude: v.longitude,
    accuracy_m: v.accuracy_m == null ? null : Math.round(v.accuracy_m * 10) / 10, note: v.note || null,
  });
  if (error) {
    // check-in only on site (owner, Nov 2026): the database says why — far (with the distance), no site, no / poor position
    const refused = visitRefusal(error.message);
    if (refused) return { ok: false, error: "meters" in refused ? `${refused.key}:${refused.meters}` : refused.key };
    return fail(error, "check in");
  }
  return done();
}

/** «موقع هذا المشروع» (projects.manage): its own pin (a client with two villas); null = back to the client's. */
export async function saveProjectSite(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({ contract_id: id, latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable() })
    .strict()
    .refine((v) => (v.latitude == null) === (v.longitude == null))
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  if (!(await contractOf(ctx, v.contract_id))) return { ok: false, error: "notAccepted" };
  const { error } =
    v.latitude == null || v.longitude == null
      ? // «ارجع للموقع الأساسي»: back to the pin copied at acceptance, else none (database rule)
        await ctx.supabase.rpc("reset_project_site", { p_contract: v.contract_id })
      : await ctx.supabase.from("project_sites").upsert({
          contract_id: v.contract_id, organization_id: ctx.orgId,
          latitude: Math.round(v.latitude * 1e6) / 1e6, longitude: Math.round(v.longitude * 1e6) / 1e6, from_survey: false, from_client: false,
        });
  if (error) return fail(error, "save site");
  return done();
}

/** «من الرابط» on the project page (projects.manage). */
export async function readSiteLink(input: unknown): Promise<ActionResult<{ lat: number; lng: number } | null>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ url: z.url({ protocol: /^https$/ }).max(500) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "urlInvalid" };
  const r = await linkCoords(ctx.userId, parsed.data.url);
  if (r.rateLimited) return { ok: false, error: "rateLimited" };
  return { ok: true, data: r.pin };
}

/** «تحديث المراحل من إعدادات الخدمة» (owner, Dec 2026): only while nothing has started — the database decides. */
export async function resyncStages(input: unknown): Promise<ActionResult<{ count: number }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ contract_id: id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data, error } = await ctx.supabase.rpc("resync_project_stages", { p_contract: parsed.data.contract_id });
  if (error) {
    if (error.message?.includes("work started")) return { ok: false, error: "stagesStarted" };
    if (error.message?.includes("client notes open")) return { ok: false, error: "stageNotesOpen" };
    return fail(error, "resync stages");
  }
  return done({ count: Number(data) });
}

/** One site photo (already shrunk to JPEG in the browser) → private bucket. */
export async function uploadPhoto(fd: FormData): Promise<ActionResult<{ path: string }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const contractId = String(fd.get("contract_id") ?? "");
  const file = fd.get("file");
  if (!id.safeParse(contractId).success || !(file instanceof File) || file.size === 0) return { ok: false, error: "fileMissing" };
  if (file.size > MAX_BYTES) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isJpeg(bytes)) return { ok: false, error: "fileType" };
  if (!(await contractOf(ctx, contractId))) return { ok: false, error: "notAccepted" };
  // measurement-sheet photos live in their own folder (the sheet accepts only <org>/<contract>/measure/<uuid>.jpg)
  const path = fd.get("kind") === "measure" ? `${ctx.orgId}/${contractId}/measure/${randomUUID()}.jpg` : `${ctx.orgId}/${contractId}/${randomUUID()}.jpg`;
  const { error } = await ctx.supabase.storage.from("project-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) {
    console.error("[projects] photo upload failed");
    return { ok: false, error: "error" };
  }
  return { ok: true, data: { path } };
}

/**
 * The stages were replaced from the service's («تحديث المراحل», owner Dec 2026) after the page /
 * offline update was made: the new stage of the same name, else the project's current stage —
 * an update from site is never lost.
 */
async function replacedStage(ctx: Ctx, contractId: string, name: string | undefined) {
  const { data } = await ctx.supabase
    .from("project_stages")
    .select("id, contract_id, status, name, seq")
    .eq("contract_id", contractId)
    .eq("organization_id", ctx.orgId)
    .neq("status", "confirmed")
    .order("seq");
  const open = data ?? [];
  return open.find((x) => name && x.name === name) ?? open[0] ?? null;
}

/** A stage photo of this contract taken by staff: <org>/<contract>/<uuid>.jpg (never the client's or the measurement folder). */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const STAFF_PHOTO = new RegExp(`^(${UUID})/(${UUID})/${UUID}\\.jpg$`);
const ownPhoto = (p: string, org: string, contract: string) => {
  const m = STAFF_PHOTO.exec(p);
  return !!m && m[1] === org && m[2] === contract;
};

/**
 * One stage form (owner, Dec 2026: «حفظ التحديث» and «إرسال للعميل» clashed, and a 50 % report sent
 * with «إرسال للعميل» handed the stage over). `send`:
 * - `none` — the update is saved, nothing goes to the client (also the offline outbox);
 * - `update` — a progress report on a stage still under way: the update's text becomes the stage's
 *   report on the client's page and the client gets «يوجد تحديث على مراحل العمل» — no handover;
 * - `handover` — only at 100 %: the stage is sent to the client to confirm (his deadline starts).
 */
export async function saveProgress(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({
      stage_id: id,
      // the stage as the page / the offline outbox knew it: after «تحديث المراحل» its id is gone
      contract_id: id.optional(),
      stage_name: z.string().trim().max(120).optional(),
      progress: z.number().int().min(0).max(100),
      note: z.string().trim().max(1000).nullable(),
      photos: z.array(z.string().max(200)).max(12),
      visible: z.boolean(),
      send: z.enum(["none", "update", "handover"]).optional(),
      ai: z.boolean().optional(),
    })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const send = v.send ?? "none";
  // what the client reads must be visible to him and say something (a supply-only delivery: a photo, below)
  if (send !== "none" && !v.visible) return { ok: false, error: "invalid" };
  let { data: stage } = await ctx.supabase.from("project_stages").select("id, contract_id, status").eq("id", v.stage_id).eq("organization_id", ctx.orgId).maybeSingle();
  // a send never goes to another stage than the one on screen
  if (!stage && v.contract_id && send === "none") stage = await replacedStage(ctx, v.contract_id, v.stage_name);
  if (!stage) return { ok: false, error: "stagesChanged" };
  if (stage.status === "confirmed") return { ok: false, error: "invalid" };
  if (send !== "none") {
    // «توريد فقط» (Dec 2026): the delivery goes to the client with a photo of the items on site, its note optional
    const supply = await isSupplyOnly(ctx, stage.contract_id);
    const problem = sendProblem({ send, visible: v.visible, note: v.note, progress: v.progress, photos: v.photos }, supply);
    if (problem) return { ok: false, error: problem };
  }
  // a stage already with the client: only a new handover notice, never a progress report
  if (send === "update" && stage.status === "awaiting_client") return { ok: false, error: "invalid" };
  // only this project's own staff photos (never the client's, a measurement sheet's or another project's)
  if (!v.photos.every((p) => ownPhoto(p, ctx.orgId, stage.contract_id))) return { ok: false, error: "invalid" };
  const now = new Date().toISOString();
  // a stage already with the client is complete: an update saved for it (e.g. from the offline outbox,
  // made before the handover) is kept, but never lowers its progress (the database refuses it)
  const patch =
    send === "handover"
      ? { status: "awaiting_client" as const, progress: v.progress, report: v.note, report_ai: v.ai ?? false, sent_at: now }
      : send === "update"
        ? { status: "in_progress" as const, progress: v.progress, report: v.note, report_ai: v.ai ?? false, report_sent_at: now }
        : stage.status === "awaiting_client"
          ? null
          : { progress: v.progress, ...(stage.status === "pending" ? { status: "in_progress" as const } : {}) };
  // the stage first: a refused send leaves no update behind on the client's page
  if (patch) {
    const { data: updated, error: e2 } = await ctx.supabase
      .from("project_stages")
      .update(patch)
      .eq("id", stage.id)
      .eq("organization_id", ctx.orgId)
      // a report never pulls back a stage handed over meanwhile
      .in("status", send === "update" ? ["pending", "in_progress"] : ["pending", "in_progress", "awaiting_client"])
      .select("id");
    if (e2?.message?.includes("stage not complete")) return { ok: false, error: "stageNotComplete" };
    if (e2?.message?.includes("earlier stage open")) return { ok: false, error: "stageEarlierOpen" };
    if (e2) return fail(e2, "stage progress");
    // nothing updated: the stage was confirmed / handed over meanwhile, or replaced — never a false success
    if (!updated?.length) return { ok: false, error: "stagesChanged" };
  }
  const { error } = await ctx.supabase.from("progress_updates").insert({
    organization_id: ctx.orgId, contract_id: stage.contract_id, stage_id: stage.id, progress: v.progress, note: v.note || null, photos: v.photos, visible_to_client: v.visible,
  });
  if (error) return fail(error, "progress");
  return done();
}

/** Whether a contract is a supply-only order (read through project_contracts: the field supervisor too). */
async function isSupplyOnly(ctx: { supabase: Awaited<ReturnType<typeof createClient>>; orgId: string }, contractId: string): Promise<boolean> {
  // this contract's row only (the function lists every project of the organization)
  const { data } = await ctx.supabase.rpc("project_contracts", { p_org: ctx.orgId }).eq("id", contractId);
  return Array.isArray(data) && !!data.find((x) => x.id === contractId)?.supply_only;
}

/**
 * AI draft of the client report for a stage. It reads the update form as it is on screen
 * (progress, note, photos already uploaded — owner, Dec 2026: drafted before «حفظ التحديث» it
 * reported 0 % and «no photos» against a photo of the delivered materials), then the saved
 * updates the client can see. The form's photos come first; at most 4 photos in all.
 */
export async function draftReport(input: unknown): Promise<ActionResult<{ text: string }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({
      stage_id: id,
      progress: z.number().int().min(0).max(100).optional(),
      note: z.string().trim().max(1000).optional(),
      photos: z.array(z.string().max(200).regex(STAFF_PHOTO)).max(12).optional(),
      // «يظهر للعميل» off: the form's note and photos are internal and never reach a client report
      visible: z.boolean().optional(),
    })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const { data: stage } = await ctx.supabase.from("project_stages").select("id, name, progress, contract_id, seq").eq("id", v.stage_id).eq("organization_id", ctx.orgId).maybeSingle();
  // the page was opened before «تحديث المراحل»
  if (!stage) return { ok: false, error: "stagesChanged" };
  // the form's photos must be this project's own (checked before spending an AI call)
  const formPhotos = v.photos ?? [];
  if (!formPhotos.every((p) => ownPhoto(p, ctx.orgId, stage.contract_id))) return { ok: false, error: "invalid" };
  const internal = v.visible === false;
  const limit = await rateLimit(`ai:report:${ctx.userId}`, 30, 3600);
  if (limit !== "ok") return { ok: false, error: limit === "limited" ? "rateLimited" : "error" };
  const [{ data: contract }, { data: updates }, { data: next }] = await Promise.all([
    ctx.supabase.rpc("project_contracts", { p_org: ctx.orgId }).then(({ data }) => ({ data: (data ?? []).find((x) => x.id === stage.contract_id) ?? null })),
    ctx.supabase.from("progress_updates").select("note, photos").eq("stage_id", stage.id).eq("visible_to_client", true).order("created_at", { ascending: false }).limit(10),
    // the next stage, so the report closes with the plan («وسيبدأ الفريق …»), never with work it didn't see
    ctx.supabase.from("project_stages").select("name").eq("contract_id", stage.contract_id).gt("seq", stage.seq).order("seq").limit(1).maybeSingle(),
  ]);
  const saved = (updates ?? []).flatMap((u) => (u.photos as string[]).filter((p) => ownPhoto(p, ctx.orgId, stage.contract_id)));
  const photoPaths = [...new Set([...(internal ? [] : formPhotos), ...saved])].slice(0, 4);
  const photos: Uint8Array[] = [];
  for (const p of photoPaths) {
    const { data } = await ctx.supabase.storage.from("project-photos").download(p);
    if (data) photos.push(new Uint8Array(await data.arrayBuffer()));
  }
  const notes = [internal ? null : v.note, ...(updates ?? []).map((u) => u.note as string | null)].filter((n): n is string => !!n);
  const service = { gypsum: "جبس بورد", interior: "دهانات داخلية", exterior: "دهانات خارجية", items: "توريد وتركيب" }[contract?.service ?? "gypsum"] ?? "";
  const r = await draftStageReport({ service, stage: stage.name, next: next?.name ?? null, progress: v.progress ?? stage.progress, notes, photos });
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, data: { text: r.text } };
}

/** Send a finished stage to the client page for confirmation. */
export async function updateNote(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id, status: z.enum(["seen", "resolved"]), reply: z.string().trim().max(2000).nullable() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.from("client_notes").update({ status: parsed.data.status, reply: parsed.data.reply || null }).eq("id", parsed.data.id).eq("organization_id", ctx.orgId);
  if (error) return fail(error, "note");
  return done();
}

// --- Measurement sheets (owner, Nov 2026) -------------------------------------------------------

function measureFail(error: { code?: string; message?: string } | null, what: string): ActionResult<never> {
  console.error(`[projects] ${what} failed`, { code: error?.code });
  if (error?.code === "42501" && !error.message?.includes("can't")) return { ok: false, error: "noAccess" };
  return { ok: false, error: measurementError(error?.message) };
}

const measureSchema = z
  .object({
    id: id.nullable(),
    contract_id: id,
    lines: z.array(z.object({ work_type: z.string().min(1).max(40), measured_area: z.number().min(0).max(1_000_000) }).strict()).min(1).max(20),
    notes: z.string().trim().max(2000).nullable(),
    photos: z.array(z.string().max(200)).max(12),
  })
  .strict()
  .refine((v) => new Set(v.lines.map((l) => l.work_type)).size === v.lines.length);

/** Save a draft sheet (new or edited while draft / objected); the database computes agreed m² and money. */
export async function saveMeasurement(input: unknown): Promise<ActionResult<{ id: string; number: string }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = measureSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const row = { lines: v.lines, notes: v.notes || null, photos: v.photos };
  const q = v.id
    ? ctx.supabase.from("contract_measurements").update(row).eq("id", v.id).eq("organization_id", ctx.orgId).eq("contract_id", v.contract_id).select("id, number").single()
    : ctx.supabase.from("contract_measurements").insert({ ...row, organization_id: ctx.orgId, contract_id: v.contract_id }).select("id, number").single();
  const { data, error } = await q;
  if (error || !data) return measureFail(error, "save measurement");
  return done(data);
}

export async function sendMeasurement(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.rpc("send_measurement", { p_id: parsed.data.id });
  if (error) return measureFail(error, "send measurement");
  return done();
}

export async function deleteMeasurement(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error, count } = await ctx.supabase.from("contract_measurements").delete({ count: "exact" }).eq("id", parsed.data.id).eq("organization_id", ctx.orgId);
  if (error) return measureFail(error, "delete measurement");
  if (!count) return { ok: false, error: "noAccess" };
  return done();
}

/** Money owed back to the client after a measurement (finance.manage). */
export async function recordMeasurementRefund(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({ id, paid_on: z.iso.date(), method: z.enum(["transfer", "cash", "cheque", "card"]), reference: z.string().trim().max(80).nullable() })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_measurement_refund", { p_id: v.id, p_paid_on: v.paid_on, p_method: v.method, p_reference: v.reference || null });
  if (error) return measureFail(error, "measurement refund");
  revalidatePath("/projects", "layout");
  revalidatePath("/contracts", "layout");
  return { ok: true };
}
