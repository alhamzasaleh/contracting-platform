import type { PlanReadResult } from "@/lib/data/plan-read";

/**
 * The browser side of `/api/survey/plan`. A signed-out user (the server answers with a redirect to
 * the sign-in page) is sent there, as a server action would; a network failure or an answer that
 * isn't ours throws, so the caller reports a connection problem and the sheet isn't retried (the
 * first read may still be running on the server). `signal` stops waiting when the dialog is left.
 */
export async function readPlanRequest(fd: FormData, signal?: AbortSignal): Promise<PlanReadResult> {
  const res = await fetch("/api/survey/plan", { method: "POST", body: fd, credentials: "same-origin", cache: "no-store", redirect: "manual", signal });
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    // a full load: the session is gone, nothing of this page should stay
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
    return { ok: false, error: "noAccess" };
  }
  if (!res.headers.get("content-type")?.includes("application/json")) throw new Error(`plan read ${res.status}`);
  return (await res.json()) as PlanReadResult;
}
