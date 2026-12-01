import { describe, expect, it, vi } from "vitest";
import { hrefs, render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

/**
 * A confirmed transfer receipt stays on the contract's payments (owner, Dec 2026: «I confirmed it —
 * where do I find the receipt the client uploaded?»): the line with its amount, date and when it was
 * confirmed, and «عرض الإيصال» opening the client's file.
 */
const proof = { id: "11111111-1111-1111-1111-111111111111", target: "p1", amount: 5200, date: "2026-12-01", reference: "FT1", flags: [], status: "confirmed" as const, reason: null, created_at: "2026-12-01T20:26:44Z", decided_at: "2026-12-01T20:30:03Z", file_type: "image/jpeg", read: null };

describe("a confirmed transfer receipt on the contract's payments", () => {
  it("is listed with a link to the client's file, and offers no decision", async () => {
    const { TransferProofs } = await import("@/components/finance/transfer-proofs");
    const html = render(<TransferProofs proofs={[proof]} left={0} description="C-2026-001 — الأولى" today="2026-12-02" canDecide />);
    expect(html).toContain('data-testid="transfer-confirmed"');
    expect(hrefs(html)).toContain(`/api/transfer-proofs/${proof.id}`);
    expect(html).not.toContain('data-testid="transfer-confirm"');
    expect(html).not.toContain('data-testid="transfer-reject"');
  });
});

describe("what the confirmed line says", () => {
  it("recorded from the receipt, or closed because the money was recorded already", async () => {
    const { TransferProofs } = await import("@/components/finance/transfer-proofs");
    const text = (h: string) => h.replace(/<[^>]+>/g, " ");
    expect(text(render(<TransferProofs proofs={[{ ...proof, recorded: true }]} left={0} description="x" today="2026-12-02" canDecide />))).toContain("سُجّل المبلغ");
    expect(text(render(<TransferProofs proofs={[{ ...proof, recorded: false }]} left={0} description="x" today="2026-12-02" canDecide />))).toContain("المبلغ كان مسجّلاً");
  });
});
