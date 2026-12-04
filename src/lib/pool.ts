/**
 * Run `work` over `items`, at most `limit` at a time, keeping each result at its item's place.
 * A worker answering `stop` (offline, hourly limit, AI off…) lets the ones already running finish but
 * starts no new item; items never started come back as `skipped`. Pure — no timers, no I/O.
 */
export type PoolOutcome<R> = { kind: "ok"; value: R } | { kind: "failed" } | { kind: "stop"; reason: string };
export type PoolResult<R> = PoolOutcome<R> | { kind: "skipped" };

export async function runPool<T, R>(items: T[], limit: number, work: (item: T, index: number) => Promise<PoolOutcome<R>>): Promise<{ results: PoolResult<R>[]; stop: string | null }> {
  const results: PoolResult<R>[] = items.map(() => ({ kind: "skipped" }));
  let next = 0;
  let stop: string | null = null;
  const lane = async () => {
    while (stop == null && next < items.length) {
      const i = next++;
      let out: PoolOutcome<R>;
      try {
        out = await work(items[i], i);
      } catch {
        out = { kind: "failed" };
      }
      results[i] = out;
      if (out.kind === "stop" && stop == null) stop = out.reason;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
  return { results, stop };
}
