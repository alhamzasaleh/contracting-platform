import { describe, expect, it, vi } from "vitest";

/**
 * Plan sheets go through a route (server actions are sent one at a time); only the app's own pages
 * may call it, and the answer starts before the AI is done (a renewed session cookie must reach the
 * browser before the next sheet is sent).
 */
let finish: (v: unknown) => void = () => {};
const run = vi.fn(() => new Promise((r) => (finish = r)));
const prepare = vi.fn(async (): Promise<unknown> => ({ ok: true, run }));
vi.mock("@/lib/data/plan-read", () => ({ preparePlanRead: prepare }));

const { POST } = await import("@/app/api/survey/plan/route");
const { sameOrigin } = await import("@/lib/same-origin");
const { NextRequest } = await import("next/server");

const req = (headers: Record<string, string>) => {
  const fd = new FormData();
  fd.set("meta", "{}");
  return new NextRequest("http://localhost:3000/api/survey/plan", { method: "POST", body: fd, headers });
};

describe("/api/survey/plan", () => {
  it("refuses another site or no origin", async () => {
    expect((await POST(req({ origin: "https://evil.example", host: "lastcoat.sa" }))).status).toBe(403);
    expect((await POST(req({ host: "lastcoat.sa" }))).status).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
  });
  it("compares with the host the browser used (an iPad on the office network), not the server's own name", () => {
    const r = (h: Record<string, string>) => new Request("http://localhost:3000/x", { headers: h });
    expect(sameOrigin(r({ origin: "http://192.168.1.5:3000", host: "192.168.1.5:3000" }))).toBe(true);
    expect(sameOrigin(r({ origin: "https://lastcoat.sa", host: "internal:3000", "x-forwarded-host": "lastcoat.sa" }))).toBe(true);
    expect(sameOrigin(r({ origin: "https://lastcoat.sa.evil.example", host: "lastcoat.sa" }))).toBe(false);
  });
  it("answers at once, the reading follows in the body when the AI is done", async () => {
    const res = await POST(req({ origin: "https://lastcoat.sa", host: "lastcoat.sa" }));
    // headers are out while the AI is still reading
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = res.json();
    finish({ ok: true, data: { floor: "GF", rooms: [] } });
    expect(await body).toEqual({ ok: true, data: { floor: "GF", rooms: [] } });
  });
  it("a refusal before reading is answered as JSON at once", async () => {
    prepare.mockResolvedValueOnce({ ok: false, error: "rateLimited" });
    const res = await POST(req({ origin: "https://lastcoat.sa", host: "lastcoat.sa" }));
    expect(await res.json()).toEqual({ ok: false, error: "rateLimited" });
  });
});
