import type { PlanReadResult } from "@/lib/data/plan-read";

/**
 * The browser side of `/api/survey/plan`. A network failure / an answer that isn't ours (signed
 * out → the sign-in page) throws, so the caller reports it as a connection problem and the sheet
 * isn't retried (the first read may still be running on the server).
 */
export async function readPlanRequest(fd: FormData): Promise<PlanReadResult> {
  const res = await fetch("/api/survey/plan", { method: "POST", body: fd, credentials: "same-origin", cache: "no-store" });
  if (!res.headers.get("content-type")?.includes("application/json")) throw new Error(`plan read ${res.status}`);
  return (await res.json()) as PlanReadResult;
}
