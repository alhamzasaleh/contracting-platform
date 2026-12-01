/**
 * When a WhatsApp message that failed is tried again (pure). Meta's «template not approved yet /
 * paused» errors (132001, 132015, 132016) don't use up a try: the message waits 30 minutes and goes
 * out once the template is approved (the queue drops anything older than 3 days). Other errors wait
 * 2, 4, 8, 16 minutes between tries; a number that isn't on WhatsApp (131026) or bad values fail at
 * once. Five tries at most.
 */
export const WAITING_TEMPLATE = new Set(["132001", "132015", "132016"]);
export const HOPELESS = new Set(["131026", "132000", "bad_values"]);

export function retryPlan(attempts: number, error: string | undefined, now = Date.now()): { failed: boolean; attempts: number; next: string | null } {
  const code = (error ?? "").match(/(\d{6})$/)?.[1] ?? error ?? "";
  if (WAITING_TEMPLATE.has(code)) return { failed: false, attempts, next: new Date(now + 30 * 60_000).toISOString() };
  const tries = attempts + 1;
  if (HOPELESS.has(code) || tries >= 5) return { failed: true, attempts: tries, next: null };
  return { failed: false, attempts: tries, next: new Date(now + 2 ** tries * 60_000).toISOString() };
}
