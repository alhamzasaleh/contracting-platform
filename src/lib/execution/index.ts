/**
 * Execution (Phase 7) — pure helpers shared by the app and the client page.
 */
export type StageLite = { seq: number; status: "pending" | "in_progress" | "awaiting_client" | "confirmed"; progress: number; is_final: boolean };

/** Overall progress: the average of the stages (each stage counts equally). */
export function overallProgress(stages: Pick<StageLite, "progress" | "status">[]): number {
  if (!stages.length) return 0;
  return Math.round(stages.reduce((s, x) => s + (x.status === "confirmed" ? 100 : x.progress), 0) / stages.length);
}

/** The stage being worked on: the first one not yet confirmed. */
export function currentStage<S extends StageLite>(stages: S[]): S | null {
  return [...stages].sort((a, b) => a.seq - b.seq).find((s) => s.status !== "confirmed") ?? null;
}

/**
 * The stage the team works on now: the first one neither confirmed nor waiting for the client's
 * confirmation; when every stage left is with the client, the first of those. (A stage sent to the client
 * stays «عند العميل» — the site moves on to the next one.)
 */
export function workingStage<S extends StageLite>(stages: S[]): S | null {
  const left = [...stages].sort((a, b) => a.seq - b.seq).filter((s) => s.status !== "confirmed");
  return left.find((s) => s.status !== "awaiting_client") ?? left[0] ?? null;
}

/** «سير العمل» in the project file: the last stage finished, the one worked on now (workingStage) and the one after it. */
export function stageFlow<S extends StageLite & { name: string }>(stages: S[]) {
  const sorted = [...stages].sort((a, b) => a.seq - b.seq);
  const now = workingStage(sorted);
  const done = sorted.filter((s) => s.status === "confirmed").at(-1) ?? null;
  const next = now ? (sorted.slice(sorted.indexOf(now) + 1).find((s) => s.status !== "confirmed") ?? null) : null;
  return { done: done?.name ?? null, now: now?.name ?? null, next: next?.name ?? null };
}

/** Client page timeline: quote → contract → accepted → work → handover → warranty. */
export function portalStep(contractStatus: string, stages: StageLite[]): number {
  if (contractStatus !== "accepted") return 1;
  const final = stages.find((s) => s.is_final);
  if (final?.status === "confirmed") return 5;
  if (final?.status === "awaiting_client") return 4;
  if (stages.some((s) => s.status !== "pending" || s.progress > 0)) return 3;
  return 2;
}

// one rule for map links and distances: src/lib/geo.ts
export { distanceMeters, parseMapCoords as coordsFromMapLink } from "@/lib/geo";

/**
 * A stage sent to the client is taken as received two working days after the notice (owner, Nov
 * 2026), unless he confirmed it or wrote remarks. The database fixes the deadline when the stage
 * is sent (project_stages.deemed_at — private.stage_deadline: the company's working days, same
 * Riyadh hour). Contracts he accepted before the change keep the 3 days their text said — same
 * cutoff as private.stage_ack_cutoff() (a unit test keeps them equal).
 */
export const STAGE_ACK_CUTOFF = "2026-11-30T20:40:00Z";
/** Which period the contract states: two working days, or the old 3 days. */
export function stagePeriod(acceptedAt: string | null | undefined): "work2" | "days3" {
  return acceptedAt && Date.parse(acceptedAt) < Date.parse(STAGE_ACK_CUTOFF) ? "days3" : "work2";
}

type NoteLite = { stage_id: string | null; created_at: string; status: string };
/** The client's remarks on an awaiting stage (as auto_confirm_stages): a note after the notice (this stage or general), or an unresolved one on it. */
export function stageRemarked(stage: { id: string; sent_at?: string | null; deemed_at?: string | null }, notes: readonly NoteLite[]): boolean {
  const sent = stage.sent_at ? Date.parse(stage.sent_at) : Infinity;
  // a note written after the deadline came too late
  const until = stage.deemed_at ? Date.parse(stage.deemed_at) : Infinity;
  return notes.some((n) => {
    const at = Date.parse(n.created_at);
    if (at >= until) return false;
    return (at >= sent && (n.stage_id === stage.id || n.stage_id == null)) || (n.stage_id === stage.id && n.status !== "resolved");
  });
}
/** When an awaiting stage is taken as received: the database's deadline, unless the client wrote remarks (null also for the final handover — that one needs a signature). */
export function deemedAt(
  stage: { id: string; seq?: number; status: string; is_final: boolean; sent_at?: string | null; deemed_at?: string | null },
  notes: readonly NoteLite[] = [],
  /** the contract's stages: one held back by an earlier stage has no date yet (its period starts when that one is received) */
  stages?: readonly { seq: number; status: string }[],
  /** «توريد فقط» (Dec 2026): its one (final) stage is taken as received too, when he wrote nothing */
  supply = false,
): string | null {
  if (stage.status !== "awaiting_client" || (stage.is_final && !supply) || !stage.deemed_at || stageRemarked(stage, notes)) return null;
  if (stages && stage.seq !== undefined && clientConfirmsAfter(stages, { seq: stage.seq })) return null;
  return stage.deemed_at;
}

/** The client confirms stages in order: the earlier stage he has to confirm first (null = he can confirm this one). */
export function clientConfirmsAfter<S extends { seq: number; status: string }>(stages: readonly S[], stage: { seq: number }): S | null {
  return [...stages].sort((a, b) => a.seq - b.seq).find((x) => x.seq < stage.seq && x.status !== "confirmed") ?? null;
}

/**
 * Stages go to the client in order (owner, Dec 2026 — the database refuses it too: `earlier stage open`):
 * the first earlier stage not yet sent to him nor received, or null when this one may be handed over.
 */
export function stageWaitsFor<S extends { seq: number; status: string }>(stages: readonly S[], stage: { seq: number }): S | null {
  return [...stages].sort((a, b) => a.seq - b.seq).find((x) => x.seq < stage.seq && x.status !== "awaiting_client" && x.status !== "confirmed") ?? null;
}

/**
 * What a stage update sent to the client must carry (saveProgress; owner, Dec 2026 + «توريد فقط»):
 * visible to him; a report / handover says something — except a supply-only order's delivery, which
 * proves itself with at least one photo of the items on site (its note is optional); a progress report
 * is for a stage under way, a handover for a complete one; a supply-only order has no progress reports.
 */
export function sendProblem(
  v: { send: "none" | "update" | "handover"; visible: boolean; note: string | null; progress: number; photos: readonly string[] },
  supply = false,
): "invalid" | "reportRequired" | "stageNotComplete" | "supplyPhotoRequired" | null {
  if (v.send === "none") return null;
  if (!v.visible) return "invalid";
  if (supply) {
    if (v.send !== "handover") return "invalid";
    if (v.progress < 100) return "stageNotComplete";
    return v.photos.length ? null : "supplyPhotoRequired";
  }
  if (!v.note) return "reportRequired";
  if (v.send === "handover" && v.progress < 100) return "stageNotComplete";
  if (v.send === "update" && v.progress >= 100) return "invalid";
  return null;
}
