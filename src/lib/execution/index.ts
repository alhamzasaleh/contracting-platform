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
 * A stage sent to the client is taken as received after this many hours without his remarks
 * (owner, Nov 2026: 24 hours). Contracts he accepted before the change keep the 3 days their text
 * said. Same rule and cutoff as private.stage_ack_hours() — a unit test keeps them equal.
 */
export const STAGE_ACK_CUTOFF = "2026-11-30T20:40:00Z";
export function stageAckHours(acceptedAt: string | null | undefined): 24 | 72 {
  return acceptedAt && Date.parse(acceptedAt) < Date.parse(STAGE_ACK_CUTOFF) ? 72 : 24;
}
type NoteLite = { stage_id: string | null; created_at: string; status: string };
/** The client's remarks on an awaiting stage (as auto_confirm_stages): a note after the notice (this stage or general), or an unresolved one on it. */
export function stageRemarked(stage: { id: string; sent_at?: string | null }, notes: readonly NoteLite[]): boolean {
  const sent = stage.sent_at ? Date.parse(stage.sent_at) : Infinity;
  return notes.some((n) => (Date.parse(n.created_at) >= sent && (n.stage_id === stage.id || n.stage_id == null)) || (n.stage_id === stage.id && n.status !== "resolved"));
}
/**
 * When an awaiting stage is taken as received (null: not sent, the final handover — that one needs
 * a signature — or the client wrote remarks). Stages sent before the change count from the cutoff.
 */
export function deemedAt(stage: { id: string; status: string; is_final: boolean; sent_at?: string | null }, acceptedAt: string | null | undefined, notes: readonly NoteLite[] = []): string | null {
  if (stage.status !== "awaiting_client" || stage.is_final || !stage.sent_at || stageRemarked(stage, notes)) return null;
  const from = Math.max(Date.parse(stage.sent_at), Date.parse(STAGE_ACK_CUTOFF));
  return new Date(from + stageAckHours(acceptedAt) * 3_600_000).toISOString();
}
