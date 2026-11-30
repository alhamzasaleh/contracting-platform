import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/" }));
import { PortalBank, bankDue } from "@/components/portal/portal-bank";
import { render } from "./helpers/render";

/** The client page shows where to transfer, next to the payments asked for (owner, Nov 2026). */
const bank = { bank_name: "مصرف الراجحي", bank_account_name: "مؤسسة لاست كوت", bank_iban: "SA0380000000608010167519" };
const pay = (seq: number, status: string, amount: number) => ({ seq, label: `دفعة ${seq}`, percent: 25, amount, due_event: "signing", status });

describe("what is asked for now", () => {
  it("lists only the payments requested (not pending or paid), after any measurement adjustment", () => {
    const due = bankDue([pay(1, "paid", 1000), pay(2, "requested", 2000), pay(3, "pending", 3000), { ...pay(4, "requested", 500), adjust: -100 }]);
    expect(due.map((d) => d.seq)).toEqual([2, 4]);
    expect(due[1].amount).toBe(400);
  });
});

describe("additional works asked for", () => {
  it("are listed too (requested, not yet paid)", () => {
    const html = render(
      <PortalBank org={bank} payments={[]} addenda={[{ number: "AD-2026-001", title: "سقف المجلس", total: 1150, payment_status: "requested" }, { number: "AD-2026-002", title: "ممر", total: 900, payment_status: "paid" }]} />,
    );
    expect(html).toContain("سقف المجلس");
    expect(html).not.toContain("ممر");
  });
});

describe("the bank card", () => {
  it("shows the bank, holder, IBAN in groups, the amounts asked and the warning", () => {
    const html = render(<PortalBank org={bank} payments={[pay(1, "requested", 2000)]} />);
    expect(html).toContain("مصرف الراجحي");
    expect(html).toContain("مؤسسة لاست كوت");
    expect(html).toContain("SA03 8000 0000 6080 1016 7519");
    expect(html).toContain("دفعة 1");
    expect(html).toContain("لا تحوّل إلا لهذا الحساب");
  });
  it("shows nothing without a saved account or without a payment asked for", () => {
    expect(render(<PortalBank org={{ bank_name: null, bank_account_name: null, bank_iban: null }} payments={[pay(1, "requested", 2000)]} />)).toBe("");
    expect(render(<PortalBank org={bank} payments={[pay(1, "pending", 2000), pay(2, "paid", 1)]} />)).toBe("");
  });
});
