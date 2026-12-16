import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Piece 5أ: his answer on a voucher goes through the per-IP limit (20 per 10 minutes, key sub:receipt)
 * before the database is asked; a refused one keeps nothing. The IP / device reach only the database.
 */
let limit: "ok" | "limited" = "ok";
const calls: { fn: string; args: Record<string, unknown> }[] = [];
const keys: string[] = [];
let answer: { data: unknown; error: { code?: string; message: string } | null } = { data: { status: "received", received_at: "2026-12-17T10:00:00Z", reported_at: null, note: null }, error: null };

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "203.0.113.9", "user-agent": "Mozilla/5.0 (iPhone)" }) }));
vi.mock("@/lib/background", () => ({ runBackground: async () => undefined }));
vi.mock("@/lib/rate-limit", () => ({
  clientIp: async () => "203.0.113.9",
  rateLimit: async (key: string, max: number, seconds: number) => (keys.push(`${key}|${max}|${seconds}`), limit),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), answer) }),
}));

const input = (over: Record<string, unknown> = {}) => ({ number: "SC-2026-001", token: "AbCdEfGhIjKlMnOp", voucher: "SP-2026-011", action: "received", ...over });

beforeEach(() => {
  limit = "ok";
  calls.length = 0;
  keys.length = 0;
  answer = { data: { status: "received", received_at: "2026-12-17T10:00:00Z", reported_at: null, note: null }, error: null };
});

describe("answerSubPayment", () => {
  it("over the limit: rateLimited and the database is never asked", async () => {
    const { answerSubPayment } = await import("@/app/s/actions");
    limit = "limited";
    expect(await answerSubPayment(input())).toEqual({ ok: false, error: "rateLimited" });
    expect(calls).toHaveLength(0);
    expect(keys).toEqual(["sub:receipt:203.0.113.9|20|600"]);
  });
  it("passes his device and IP to the database only, and a report's note trimmed", async () => {
    const { answerSubPayment } = await import("@/app/s/actions");
    await answerSubPayment(input({ action: "reported", note: "  المبلغ ناقص 500 " }));
    expect(calls[0]).toEqual({ fn: "subcontractor_portal_payment_ack", args: { p_number: "SC-2026-001", p_token: "AbCdEfGhIjKlMnOp", p_voucher: "SP-2026-011", p_action: "reported", p_note: "المبلغ ناقص 500", p_ip: "203.0.113.9", p_user_agent: "Mozilla/5.0 (iPhone)" } });
  });
  it("a short note is refused before anything; a dead link says so; the database's refusals in words", async () => {
    const { answerSubPayment } = await import("@/app/s/actions");
    expect(await answerSubPayment(input({ action: "reported", note: "ab" }))).toEqual({ ok: false, error: "subReceiptNote" });
    expect(calls).toHaveLength(0);
    answer = { data: null, error: null };
    expect(await answerSubPayment(input())).toEqual({ ok: false, error: "linkInvalid" });
    answer = { data: null, error: { code: "22023", message: "already received" } };
    expect(await answerSubPayment(input({ action: "reported" }))).toEqual({ ok: false, error: "subReceiptAlready" });
    expect(await answerSubPayment(input({ voucher: "C-2026-001" }))).toEqual({ ok: false, error: "invalid" });
  });
});
