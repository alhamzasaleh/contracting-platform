import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /api/background: the database calls it after queuing a push / WhatsApp / client message
 * (tests/db/background-wake.test.ts). It must check the shared secret and only then send the queue —
 * after answering, so the database's call never waits for the sending.
 */
const SECRET = "a".repeat(64);
const rpc = vi.fn<(fn: string, args: unknown) => Promise<{ data: string | null; error: null }>>(async () => ({ data: SECRET, error: null }));
let limit: "ok" | "limited" | "unavailable" = "ok";
const ran = vi.fn(async () => undefined);
const afterCalls: Array<() => unknown> = [];

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: async () => "1.2.3.4", rateLimit: async () => limit }));
vi.mock("@/lib/notifications/flush", () => ({ flushWhatsApp: ran }));
vi.mock("@/lib/notifications/push", () => ({ flushPush: ran }));
vi.mock("@/lib/qoyod/sync", () => ({ runQoyodSync: ran }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => afterCalls.push(fn) }));

const post = async (auth?: string) => {
  const { POST } = await import("@/app/api/background/route");
  return POST(new Request("https://lastcoat.sa/api/background", { method: "POST", headers: auth ? { authorization: auth } : {}, body: "{}" }));
};

beforeEach(() => {
  vi.resetModules();
  rpc.mockClear();
  ran.mockClear();
  afterCalls.length = 0;
  limit = "ok";
  vi.unstubAllEnvs();
});

describe("/api/background", () => {
  it("sends the queue after answering when the secret matches", async () => {
    const r = await post(`Bearer ${SECRET}`);
    expect(r.status).toBe(202);
    expect(afterCalls).toHaveLength(1);
    expect(ran).not.toHaveBeenCalled();
    await afterCalls[0]();
    expect(ran).toHaveBeenCalled();
  });

  it("refuses without the secret, with another one, or one of another length", async () => {
    for (const auth of [undefined, `Bearer ${"b".repeat(64)}`, "Bearer short", SECRET]) {
      const r = await post(auth);
      expect(r.status).toBe(401);
    }
    expect(afterCalls).toHaveLength(0);
  });

  it("refuses when the database has no secret", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    try {
      expect((await post(`Bearer ${SECRET}`)).status).toBe(401);
    } finally {
      rpc.mockResolvedValue({ data: SECRET, error: null });
    }
  });

  it("a rate check that's briefly down never drops a genuine wake-up", async () => {
    limit = "unavailable";
    expect((await post(`Bearer ${SECRET}`)).status).toBe(202);
  });

  it("reads the secret once per server, not on every call", async () => {
    await post(`Bearer ${SECRET}`);
    await post(`Bearer ${SECRET}`);
    expect(rpc).toHaveBeenCalledTimes(1);
    // wrong secrets: one re-read at most per minute, however many arrive
    await post(`Bearer ${"c".repeat(64)}`);
    await post(`Bearer ${"c".repeat(64)}`);
    await post(`Bearer ${"c".repeat(64)}`);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("a secret changed since it was kept: read again once before refusing", async () => {
    await post(`Bearer ${SECRET}`);
    const NEW = "d".repeat(64);
    rpc.mockResolvedValue({ data: NEW, error: null });
    try {
      expect((await post(`Bearer ${NEW}`)).status).toBe(202);
      expect(rpc).toHaveBeenCalledTimes(2);
      // a wrong secret still costs at most one re-read per call, and is refused
      expect((await post(`Bearer ${"e".repeat(64)}`)).status).toBe(401);
    } finally {
      rpc.mockResolvedValue({ data: SECRET, error: null });
    }
  });

  it("is rate-limited before reading the secret", async () => {
    limit = "limited";
    expect((await post(`Bearer ${SECRET}`)).status).toBe(429);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("tells the database its production address only (never a preview's)", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://lastcoat.sa");
    const { backgroundHookUrl } = await import("@/lib/background-hook");
    expect(backgroundHookUrl()).toBe("https://lastcoat.sa");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(backgroundHookUrl()).toBeNull();
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://lastcoat.sa");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
    expect(backgroundHookUrl()).toBeNull();
    // the site address isn't set: Vercel's own production address
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "lastcoat.sa");
    expect(backgroundHookUrl()).toBe("https://lastcoat.sa");
    // never a www address (it redirects; the database's call doesn't follow redirects)
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.lastcoat.sa");
    expect(backgroundHookUrl()).toBe("https://lastcoat.sa");
  });
});
