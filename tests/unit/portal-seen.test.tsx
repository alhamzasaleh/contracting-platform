import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";

/**
 * «The client opened the quote / contract» (owner, Nov 2026): the page tells the server once it
 * runs in the client's browser; the server checks the link format, limits calls per IP and asks
 * the database (public.portal_seen, service role) — which decides whom to tell.
 */
let single = false;
const rpc = vi.fn(async (name: string) => ({ data: name === "portal_link_single" ? single : true, error: null }));
let limit: "ok" | "limited" | "error" = "ok";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: async () => "1.2.3.4", rateLimit: async () => limit }));
// a signed-in staff member opening the client's link to check it is not the client
let staff: string | null = null;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: staff ? { claims: { sub: staff } } : null }) } }) }));

const post = async (body: unknown) => {
  const { POST } = await import("@/app/api/portal/seen/route");
  return POST(new Request("http://x/api/portal/seen", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
};
const TOKEN = "AbCdEfGhIjKlMnOp";

beforeEach(() => {
  rpc.mockClear();
  limit = "ok";
  staff = null;
  single = false;
});

describe("POST /api/portal/seen", () => {
  it("a valid link reaches portal_seen once", async () => {
    const r = await post({ number: "Q-2026-001", token: TOKEN });
    expect(r.status).toBe(204);
    expect(rpc).toHaveBeenCalledWith("portal_seen", { p_number: "Q-2026-001", p_token: TOKEN });
  });
  it("a view-only link (someone other than the client) never counts as the client opening it", async () => {
    single = true;
    expect((await post({ number: "Q-2026-001", token: TOKEN })).status).toBe(204);
    expect(rpc).not.toHaveBeenCalledWith("portal_seen", expect.anything());
  });
  it("a signed-in staff member checking the link never counts as the client", async () => {
    staff = "u1";
    expect((await post({ number: "Q-2026-001", token: TOKEN })).status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a malformed number / token or extra fields never reach the database", async () => {
    for (const b of [{ number: "x", token: TOKEN }, { number: "Q-2026-001", token: "short" }, { number: "Q-2026-001", token: TOKEN, extra: 1 }, "nope"]) {
      expect((await post(b)).status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rate-limited per IP (and refused when the limit can't be checked)", async () => {
    limit = "limited";
    expect((await post({ number: "C-2026-001", token: TOKEN })).status).toBe(429);
    limit = "error";
    expect((await post({ number: "C-2026-001", token: TOKEN })).status).toBe(429);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the client page reports itself only from the browser", () => {
  it("renders nothing (a link preview fetching the HTML sends nothing)", async () => {
    const { PortalSeen } = await import("@/components/portal/portal-seen");
    expect(render(<PortalSeen number="Q-2026-001" token={TOKEN} />)).toBe("");
  });
});
