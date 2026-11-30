import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/" }));
import { PortalBank } from "@/components/portal/portal-bank";
import { render } from "./helpers/render";

/**
 * The client page shows where to transfer, next to what is left to pay (owner, Nov 2026). What is left
 * comes from the database (public.portal_bank: each payment / additional work asked for, less what was
 * already received) — never recomputed here (a measurement adjustment is already in the payment's amount).
 */
const bank = { bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519" };

describe("the bank card", () => {
  it("shows the bank, holder, IBAN in groups, what is left to pay and the warning", () => {
    const html = render(<PortalBank org={bank} due={[{ label: "عند التوقيع", amount: 6000 }, { label: "سقف المجلس", amount: 700 }]} />);
    expect(html).toContain("مصرف الراجحي");
    expect(html).toContain("مؤسسة لاست كوت");
    expect(html).toContain("SA03 8000 0000 6080 1016 7519");
    expect(html).toContain("عند التوقيع");
    expect(html).toContain("6,000");
    expect(html).toContain("سقف المجلس");
    expect(html).toContain("لا تحوّل إلا لهذا الحساب");
  });
  it("shows nothing without a saved account or with nothing left to pay", () => {
    expect(render(<PortalBank org={{ bank_name: null, bank_account_name: null, bank_iban: null }} due={[{ label: "x", amount: 1 }]} />)).toBe("");
    expect(render(<PortalBank org={bank} due={[]} />)).toBe("");
  });
});

describe("the settlement payment's name", () => {
  it("is translated by its kind, never the stored Arabic text", () => {
    const html = render(<PortalBank org={bank} due={[{ label: "raw-stored-label", amount: 517.5, kind: "measurement" }]} />);
    expect(html).toContain("تسوية الأمتار");
    expect(html).not.toContain("raw-stored-label");
  });
});
