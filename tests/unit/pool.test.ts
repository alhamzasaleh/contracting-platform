import { describe, expect, it } from "vitest";
import { runPool } from "@/lib/pool";

/** Plan sheets are read 3 at a time (owner, Dec 2026: reading one by one became very slow). */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("runPool", () => {
  it("runs at most `limit` at once and keeps results in order", async () => {
    let running = 0;
    let peak = 0;
    const { results, stop } = await runPool([30, 10, 20, 5, 15], 3, async (ms, i) => {
      running++;
      peak = Math.max(peak, running);
      await wait(ms);
      running--;
      return { kind: "ok", value: i };
    });
    expect(peak).toBe(3);
    expect(stop).toBeNull();
    expect(results.map((r) => (r.kind === "ok" ? r.value : r.kind))).toEqual([0, 1, 2, 3, 4]);
  });

  it("is about 3× faster than one by one", async () => {
    const t0 = Date.now();
    await runPool([1, 2, 3, 4, 5, 6], 3, async () => (await wait(40), { kind: "ok", value: 1 }));
    expect(Date.now() - t0).toBeLessThan(150); // 2 rounds of 40 ms, not 6
  });

  it("a stop lets running ones finish, starts nothing new", async () => {
    const started: number[] = [];
    const { results, stop } = await runPool([0, 1, 2, 3, 4], 2, async (_, i) => {
      started.push(i);
      await wait(i === 0 ? 5 : 20);
      return i === 0 ? { kind: "stop", reason: "rateLimited" } : { kind: "ok", value: i };
    });
    expect(stop).toBe("rateLimited");
    expect(started).toEqual([0, 1]);
    expect(results.map((r) => r.kind)).toEqual(["stop", "ok", "skipped", "skipped", "skipped"]);
  });

  it("a thrown worker counts as failed, the others go on", async () => {
    const { results } = await runPool([0, 1, 2], 3, async (_, i) => {
      if (i === 1) throw new Error("x");
      return { kind: "ok", value: i };
    });
    expect(results.map((r) => r.kind)).toEqual(["ok", "failed", "ok"]);
  });

  it("nothing to do", async () => {
    expect(await runPool([], 3, async () => ({ kind: "ok", value: 1 }))).toEqual({ results: [], stop: null });
  });
});
