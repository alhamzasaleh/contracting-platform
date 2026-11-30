import { beforeEach, describe, expect, it, vi } from "vitest";

/** flushPush sends only reserved rows and gives back a row whose read failed (never «failed / no device»). */
const updates: Array<{ table: string; patch: Record<string, unknown>; ids: string[] }> = [];
let readError = false;
let claimed: Array<{ id: string; notification_id: string; user_id: string; attempts: number }> = [];

function query(table: string) {
  const q = {
    select: () => q,
    eq: () => q,
    in: () => q,
    maybeSingle: async () => (readError ? { data: null, error: { code: "503" } } : { data: { kind: "approval", params: {}, link: "/", organization_id: "o1", name: "Org" }, error: null }),
    update: (patch: Record<string, unknown>) => ({
      eq: async (_c: string, id: string) => (updates.push({ table, patch, ids: [id] }), { error: null }),
      in: async (_c: string, ids: string[]) => (updates.push({ table, patch, ids }), { error: null }),
    }),
    then: (res: (v: unknown) => unknown) => res(readError ? { data: null, error: { code: "503" } } : { data: [], error: null }),
  };
  return q;
}
const rpc = vi.fn(async (fn: string) => {
  if (fn === "claim_deliveries") {
    const out = claimed;
    claimed = [];
    return { data: out, error: null };
  }
  return { data: { public_key: "p", private_key: "k" }, error: null };
});

vi.mock("server-only", () => ({}));
vi.mock("web-push", () => ({ default: { sendNotification: vi.fn(), generateVAPIDKeys: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc, from: (t: string) => query(t) }) }));

beforeEach(() => {
  updates.length = 0;
  rpc.mockClear();
});

describe("flushPush", () => {
  it("reads the queue only through the reservation", async () => {
    claimed = [];
    const { flushPush } = await import("@/lib/notifications/push");
    await flushPush(10);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["claim_deliveries"]);
  });

  it("a read that failed gives the row back for the next run — not failed", async () => {
    readError = true;
    claimed = [{ id: "d1", notification_id: "n1", user_id: "u1", attempts: 0 }];
    const { flushPush } = await import("@/lib/notifications/push");
    await flushPush(10);
    readError = false;
    expect(updates).toEqual([{ table: "notification_deliveries", patch: { claimed_until: null }, ids: ["d1"] }]);
  });

  it("no device on file → failed, and the reservation is cleared", async () => {
    claimed = [{ id: "d2", notification_id: "n2", user_id: "u1", attempts: 0 }];
    const { flushPush } = await import("@/lib/notifications/push");
    await flushPush(10);
    expect(updates).toHaveLength(1);
    expect(updates[0].patch).toMatchObject({ status: "failed", last_error: "no device", claimed_until: null });
  });
});
