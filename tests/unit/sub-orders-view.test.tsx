import { describe, expect, it, vi } from "vitest";
import { SubOrdersSection } from "@/components/subcontractors/sub-orders";
import type { SubOrder } from "@/lib/sub-portal";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const order = (o: Partial<SubOrder>): SubOrder => ({
  id: "o1", scope: "نزلة جبس مع إنارة مخفية فوق المغسلة", status: "offered", total: 1300, vat: 0, net: 1300, sent_on: "2026-12-14", answered_on: null, reason: null,
  client: "خالد العتيبي · فلة حي النرجس", city: "الرياض", district: "النرجس", ...o,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\u2060/g, "");

describe("piece 4ز: extra work on his own page (Abdulaziz's criteria 4, 7, 8, 14)", () => {
  it("his price only, never the client's price or our numbers", () => {
    const html = render(<SubOrdersSection items={[order({})]} number="SC-2026-001" token="abcdefghijklmnop" />);
    const t = text(html);
    expect(t).toContain("خالد العتيبي · فلة حي النرجس");
    expect(t).toMatch(/1,300\.00/);
    expect(t).not.toMatch(/2,000|2,300|AD-|MR-|C-20/);
    expect(html).toContain('data-testid="sub-order-accept"');
    expect(html).toContain('data-testid="sub-order-decline"');
  });

  it("a registered subcontractor sees 1,495.00 with its VAT", () => {
    const t = text(render(<SubOrdersSection items={[order({ total: 1495, vat: 195, net: 1300 })]} number="SC-2026-001" token="abcdefghijklmnop" />));
    expect(t).toMatch(/1,495\.00[\s\S]*1,300\.00[\s\S]*195\.00/);
  });

  it("answered ones say so, with no buttons; nothing to show = no section", () => {
    const html = render(<SubOrdersSection items={[order({ status: "accepted", answered_on: "2026-12-15" }), order({ id: "o2", status: "declined", answered_on: "2026-12-15", reason: "مسافر" })]} number="SC-2026-001" token="abcdefghijklmnop" />);
    expect(html).not.toContain('data-testid="sub-order-accept"');
    expect(text(html)).toContain("مسافر");
    expect(render(<SubOrdersSection items={[]} number="SC-2026-001" token="abcdefghijklmnop" />)).toBe("");
  });
});
