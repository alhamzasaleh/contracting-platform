import "server-only";
import type { ActionResult } from "@/lib/actions";
import { readPlan, type PlanTile } from "@/lib/ai/plan";
import { can, getSession } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { cleanPlanDraft, planSheetSchema, PLAN_SHEET_MAX_BYTES, PLAN_TILE_MAX_BYTES, type PlanSheet } from "@/lib/survey/plan";

export type PlanReadResult = ActionResult<ReturnType<typeof cleanPlanDraft>>;

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/**
 * One floor-plan sheet, cropped and tiled in the browser (the PDF itself never leaves the device)
 * → a rooms draft. Nothing is saved: the owner reviews the rows and adds them with saveRoom.
 * clients.manage, the survey checked under RLS, 40 sheet reads per hour per user (a failed sheet
 * is retried once); the drawing is never stored or logged. Served by `/api/survey/plan` (a route,
 * not a server action: Next sends a page's server actions one at a time, and sheets are read
 * several at once).
 */
export async function readPlanSheet(fd: FormData): Promise<PlanReadResult> {
  const prep = await preparePlanRead(fd);
  return prep.ok ? prep.run() : prep;
}

/**
 * Everything checked before the AI is asked (session, permission, the sheet, the survey, the hourly
 * limit) → the reading itself as `run`. The route answers as soon as this is done, so a renewed
 * session cookie reaches the browser at once (sheets are read several at once, for minutes each).
 */
export async function preparePlanRead(fd: FormData): Promise<{ ok: false; error: string } | { ok: true; run: () => Promise<PlanReadResult> }> {
  const session = await getSession();
  if (!can(session, "clients.manage")) return { ok: false, error: "noAccess" };
  const meta = fd.get("meta");
  let sheet: PlanSheet;
  try {
    const parsed = planSheetSchema.safeParse(typeof meta === "string" && meta.length < 400_000 ? JSON.parse(meta) : null);
    if (!parsed.success) return { ok: false, error: "invalid" };
    sheet = parsed.data;
  } catch {
    return { ok: false, error: "invalid" };
  }
  const files = fd.getAll("tiles").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length !== sheet.tiles.length) return { ok: false, error: "invalid" };
  if (files.reduce((n, f) => n + f.size, 0) > PLAN_SHEET_MAX_BYTES) return { ok: false, error: "fileTooLarge" };
  const tiles: PlanTile[] = [];
  for (const f of files) {
    if (f.size > PLAN_TILE_MAX_BYTES) return { ok: false, error: "fileTooLarge" };
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!isJpeg(bytes)) return { ok: false, error: "fileType" };
    tiles.push({ bytes });
  }
  const supabase = await createClient();
  const { data: survey } = await supabase.from("surveys").select("id").eq("id", sheet.survey_id).eq("organization_id", session.organization.id).maybeSingle();
  if (!survey) return { ok: false, error: "invalid" };
  const limit = await rateLimit(`ai:plan:${session.userId}`, 40, 3600);
  if (limit !== "ok") return { ok: false, error: limit === "limited" ? "rateLimited" : "aiFailed" };
  return {
    ok: true,
    run: async () => {
      const r = await readPlan(sheet, tiles);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, data: cleanPlanDraft(r.draft, sheet, sheet.title) };
    },
  };
}
