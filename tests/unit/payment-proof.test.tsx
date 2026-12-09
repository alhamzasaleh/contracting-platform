import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));
import { render } from "./helpers/render";
import { TransferProofs } from "@/components/finance/transfer-proofs";
import { transferFileType } from "@/lib/transfer-file";

/** Staff attach the bank's transfer proof when recording the money (owner, Dec 2026). */
describe("transfer proof attached by staff", () => {
  it("its line says it was recorded with the payment (not «the client's receipt») and opens the file", () => {
    const html = render(
      <TransferProofs
        proofs={[{ id: "tp-s", target: "p1", amount: 1000, date: "2026-11-18", reference: "B1", by_staff: true, flags: [], status: "confirmed", reason: null, recorded: true, created_at: "2026-11-18T09:10:00Z", decided_at: "2026-11-18T09:10:00Z", file_type: "image/jpeg", read: null }]}
        left={0}
        description="C-1"
        today="2026-12-08"
        canDecide
      />,
    );
    expect(html).toContain("إثبات الحوالة");
    expect(html).toContain("سُجّل مع الدفعة");
    expect(html).not.toContain("إيصال العميل");
    expect(html).toContain("/api/transfer-proofs/tp-s");
  });

  it("the file's bytes decide its type", () => {
    expect(transferFileType(new Uint8Array([0xff, 0xd8, 0xff, 0]))).toBe("image/jpeg");
    expect(transferFileType(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe("application/pdf");
    expect(transferFileType(new Uint8Array([0x3c, 0x68, 0x74, 0x6d]))).toBeNull();
  });
});
