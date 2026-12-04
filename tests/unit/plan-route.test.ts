import { describe, expect, it, vi } from "vitest";

/** Plan sheets go through a route (server actions are sent one at a time); only the app's own pages may call it. */
const read = vi.fn(async () => ({ ok: true, data: { floor: "GF", rooms: [] } }));
vi.mock("@/lib/data/plan-read", () => ({ readPlanSheet: read }));

const { POST } = await import("@/app/api/survey/plan/route");
const { NextRequest } = await import("next/server");

const req = (origin: string | null) => {
  const fd = new FormData();
  fd.set("meta", "{}");
  return new NextRequest("https://lastcoat.sa/api/survey/plan", { method: "POST", body: fd, headers: origin ? { origin } : {} });
};

describe("/api/survey/plan", () => {
  it("refuses another site or no origin", async () => {
    expect((await POST(req("https://evil.example"))).status).toBe(403);
    expect((await POST(req(null))).status).toBe(403);
    expect(read).not.toHaveBeenCalled();
  });
  it("answers the app's own page with the reading, never cached", async () => {
    const res = await POST(req("https://lastcoat.sa"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, data: { floor: "GF", rooms: [] } });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
