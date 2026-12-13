import { describe, expect, it, vi } from "vitest";
import { MaintenanceView } from "@/components/projects/maintenance-view";
import type { MaintenancePageData } from "@/lib/data/maintenance";
import { render } from "./helpers/render";
import { MONEY_TEXT } from "./helpers/money-text";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/maintenance", useSearchParams: () => new URLSearchParams() }));

/** Repair cost and «covered by the warranty» are costs.view only (owner, Dec 2026: the field supervisor never sees an amount). */
const request = (cost: number | null): MaintenancePageData["requests"][number] => ({
  id: "r1", number: "MR-2026-001", contract: "C-2026-001", client: "أبو فهد", client_phone: null, body: "تشقق", photos: [], source: "client",
  status: "in_progress", assigned_to: null, covered: false, cost, reply: null, internal_note: null, created_at: `${new Date().getFullYear()}-01-02T09:00:00Z`,
  resolved_at: null, client_confirmed_at: null, closed_at: null, closed_by: null,
});
const data = (canSeeCost: boolean): MaintenancePageData => ({
  requests: [request(canSeeCost ? 450 : null)], warranties: [], members: [], canManage: true, canSeeCost,
});

describe("maintenance: repair cost only with costs.view", () => {
  it("shows the cost, the yearly total and the fields to whoever may see costs", () => {
    const html = render(<MaintenanceView data={data(true)} focus="MR-2026-001" actions={{ update: async () => ({ ok: true }), create: async () => ({ ok: true }) }} />);
    expect(html).toContain("450");
    expect(html).toContain("مشمول بالضمان");
  });
  it("shows no amount and no «covered» switch without it", () => {
    const html = render(<MaintenanceView data={data(false)} focus="MR-2026-001" actions={{ update: async () => ({ ok: true }), create: async () => ({ ok: true }) }} />);
    expect(html).not.toMatch(MONEY_TEXT);
    expect(html).not.toMatch(/450/);
    expect(html).not.toContain("مشمول بالضمان");
  });
});
