import { describe, expect, it, vi } from "vitest";
import { drainQueue, RetryLater } from "@/lib/notifications/drain";

/**
 * Senders reserve before sending (claim_deliveries / claim_client_messages). drainQueue reserves in
 * small batches within a time budget, and gives back what it couldn't send — so a slow push service
 * or a short read error never leaves rows reserved (and unsent) for minutes, nor marks them failed.
 */
type Row = { id: string };
const rows = (n: number, from = 0): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}` }));

function queue(n: number) {
  let next = 0;
  const claim = vi.fn(async (k: number) => {
    const out = rows(Math.min(k, n - next), next);
    next += out.length;
    return out;
  });
  return claim;
}

describe("drainQueue", () => {
  it("claims in small batches until the total or an empty queue", async () => {
    const claim = queue(45);
    const handle = vi.fn(async () => undefined);
    const release = vi.fn(async () => undefined);
    await drainQueue({ claim, handle, release, total: 200, batch: 20, budgetMs: 1000 });
    expect(claim.mock.calls.map((c) => c[0])).toEqual([20, 20, 20]);
    expect(handle).toHaveBeenCalledTimes(45);
    expect(release).not.toHaveBeenCalled();
  });

  it("never claims past the total", async () => {
    const claim = queue(100);
    await drainQueue({ claim, handle: async () => undefined, release: async () => undefined, total: 30, batch: 20, budgetMs: 1000 });
    expect(claim.mock.calls.map((c) => c[0])).toEqual([20, 10]);
  });

  it("out of time: gives back the reserved rows it didn't reach and claims no more", async () => {
    let t = 0;
    const claim = queue(40);
    const handle = vi.fn(async () => {
      t += 400;
    });
    const release = vi.fn<(ids: string[]) => Promise<void>>(async () => undefined);
    await drainQueue({ claim, handle, release, total: 200, batch: 20, budgetMs: 1000, now: () => t });
    // 0 → 400 → 800 → 1200: three sent, the other 17 of the batch given back
    expect(handle).toHaveBeenCalledTimes(3);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release.mock.calls[0][0]).toHaveLength(17);
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it("a short error on one row gives that row back for the next run (never failed) and goes on", async () => {
    const claim = queue(3);
    const release = vi.fn<(ids: string[]) => Promise<void>>(async () => undefined);
    const handle = vi.fn(async (r: Row) => {
      if (r.id === "r1") throw new RetryLater();
    });
    await drainQueue({ claim, handle, release, total: 10, batch: 20, budgetMs: 1000 });
    expect(handle).toHaveBeenCalledTimes(3);
    expect(release.mock.calls).toEqual([[["r1"]]]);
  });

  it("an unexpected error on one row is given back too, never stops the others", async () => {
    const claim = queue(2);
    const release = vi.fn<(ids: string[]) => Promise<void>>(async () => undefined);
    await drainQueue({
      claim,
      handle: async (r: Row) => {
        if (r.id === "r0") throw new Error("boom");
      },
      release,
      total: 10,
      batch: 20,
      budgetMs: 1000,
    });
    expect(release.mock.calls).toEqual([[["r0"]]]);
  });

  it("a failed claim ends quietly", async () => {
    const claim = vi.fn(async () => null);
    await drainQueue({ claim, handle: async () => undefined, release: async () => undefined, total: 10 });
    expect(claim).toHaveBeenCalledTimes(1);
  });
});
