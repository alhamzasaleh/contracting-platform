/**
 * Sending a reserved queue (push, WhatsApp, client messages). Rows are reserved in small batches
 * (claim_* in the database) within a time budget; what wasn't reached in time, and a row whose
 * handling hit a short error, is given back at once (claimed_until = null) for the next run —
 * never left reserved for minutes, never marked failed for a read that failed.
 */
export class RetryLater extends Error {
  constructor(reason = "retry later") {
    super(reason);
    this.name = "RetryLater";
  }
}

type Opts<T extends { id: string }> = {
  claim: (n: number) => Promise<T[] | null>;
  handle: (row: T) => Promise<void>;
  release: (ids: string[]) => Promise<void>;
  total: number;
  batch?: number;
  /** stop claiming / handling after this long (the function's own time limit is 60 s) */
  budgetMs?: number;
  now?: () => number;
};

export async function drainQueue<T extends { id: string }>({ claim, handle, release, total, batch = 20, budgetMs = 40_000, now = Date.now }: Opts<T>): Promise<void> {
  const deadline = now() + budgetMs;
  let done = 0;
  while (done < total && now() < deadline) {
    const asked = Math.min(batch, total - done);
    const rows = await claim(asked);
    if (!rows?.length) return;
    for (let i = 0; i < rows.length; i++) {
      if (now() >= deadline) {
        await release(rows.slice(i).map((r) => r.id));
        return;
      }
      try {
        await handle(rows[i]);
      } catch {
        await release([rows[i].id]);
      }
      done++;
    }
    if (rows.length < asked) return; // the queue is empty
  }
}
