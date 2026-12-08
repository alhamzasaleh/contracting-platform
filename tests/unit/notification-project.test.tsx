import { describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/(app)/notifications/actions", () => ({ markNotificationsRead: vi.fn() }));
vi.mock("@/app/(app)/reports/actions", () => ({ decideFromDashboard: vi.fn() }));

import { useNotificationText } from "@/components/notifications/bell";
import { whatsappText, type NotificationItem } from "@/lib/notifications";
import { projectNumbers, withProjects } from "@/lib/notifications/project";

/** Staff notifications name the project next to its number (owner, Dec 2026: «اصلحها» — one client, two projects). */
const item = (kind: NotificationItem["kind"], params: Record<string, unknown>): NotificationItem => ({ id: kind, kind, params, link: null, read: false, created_at: "2026-12-01T10:00:00Z" });
const titles = new Map([["C-2026-004", "فلة الدكتور خالد"], ["Q-2026-009", "مجلس السهلي"]]);

describe("the project's name on notifications", () => {
  it("is looked up by the contract / quote number (a maintenance request by its contract)", () => {
    const items = [
      item("payment_late", { number: "C-2026-004", days: 7, amount: 100, label: "الأولى" }),
      item("maintenance_request", { number: "MR-2026-001", contract: "C-2026-004", body: "تشقق" }),
      item("quote_accepted", { number: "Q-2026-009", name: "عبدالله" }),
      item("price_stale", { count: 3, days: 90 }),
    ];
    expect([...projectNumbers(items)].sort()).toEqual(["C-2026-004", "MR-2026-001", "Q-2026-009"]);
    const out = withProjects(items, titles);
    expect(out.map((n) => n.params.project ?? null)).toEqual(["فلة الدكتور خالد", "فلة الدكتور خالد", "مجلس السهلي", null]);
  });

  it("the bell and WhatsApp / push say it after the number", () => {
    const [late, mr] = withProjects([
      item("payment_late", { number: "C-2026-004", days: 7, amount: 100, label: "الأولى" }),
      item("maintenance_request", { number: "MR-2026-001", contract: "C-2026-004", body: "تشقق" }),
    ], titles);
    function Bell() {
      const text = useNotificationText();
      return <p>{text(late)}|{text(mr)}</p>;
    }
    const html = render(<Bell />);
    expect(html.match(/فلة الدكتور خالد/g)?.length).toBe(2);
    expect(whatsappText("payment_late", late.params)).toContain("C-2026-004 · فلة الدكتور خالد");
    expect(whatsappText("maintenance_request", mr.params)).toContain("C-2026-004 · فلة الدكتور خالد");
    // without a name: as before
    expect(whatsappText("payment_late", { number: "C-2026-001", days: 7, amount: 1, label: "x" })).not.toContain("·");
  });
});
