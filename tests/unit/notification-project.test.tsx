import { describe, expect, it, vi } from "vitest";
import { render } from "./helpers/render";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/(app)/notifications/actions", () => ({ markNotificationsRead: vi.fn() }));
vi.mock("@/app/(app)/reports/actions", () => ({ decideFromDashboard: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ can: () => true }));

let FEED: { data: unknown; error: unknown } = { data: [], error: null };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async () => FEED }) }));

import { useNotificationText } from "@/components/notifications/bell";
import { whatsappText, type NotificationItem } from "@/lib/notifications";
import { paramsWithProject } from "@/lib/notifications/project";

/** Staff notifications name the project next to its number (owner, Dec 2026: «اصلحها» — one client, two projects). */
const item = (kind: NotificationItem["kind"], params: Record<string, unknown>): NotificationItem => ({ id: kind, kind, params, link: null, read: false, created_at: "2026-12-01T10:00:00Z" });
const session = { organization: { id: "org" }, userId: "u1" } as never;

describe("the project's name on notifications", () => {
  it("the bell's loader takes it from notification_feed", async () => {
    FEED = { data: [
      { id: "a", kind: "payment_late", params: { number: "C-2026-004" }, link: null, read_at: null, created_at: "x", project: "فلة الدكتور خالد", unread: 2 },
      { id: "b", kind: "price_stale", params: { count: 1 }, link: null, read_at: "y", created_at: "x", project: null, unread: 2 },
    ], error: null };
    const { loadBell } = await import("@/lib/data/notifications");
    const d = await loadBell(session);
    expect(d.unread).toBe(2);
    expect(d.items.map((n) => n.params.project ?? null)).toEqual(["فلة الدكتور خالد", null]);
    expect(d.items[1].read).toBe(true);
  });

  it("push / WhatsApp add it from notification_project_of; a failed read sends the number alone", async () => {
    const ok = { rpc: async () => ({ data: "مجلس السهلي", error: null }) } as never;
    expect(await paramsWithProject(ok, "n", { number: "AD-2026-003" })).toEqual({ number: "AD-2026-003", project: "مجلس السهلي" });
    const bad = { rpc: async () => ({ data: null, error: { message: "x" } }) } as never;
    expect(await paramsWithProject(bad, "n", { number: "C-1" })).toEqual({ number: "C-1" });
    const thrown = { rpc: async () => { throw new Error("net"); } } as never;
    expect(await paramsWithProject(thrown, "n", { number: "C-1" })).toEqual({ number: "C-1" });
  });

  it("the bell and WhatsApp / push say it after the number (a maintenance request: after its contract)", () => {
    const late = item("payment_late", { number: "C-2026-004", days: 7, amount: 100, label: "الأولى", project: "فلة الدكتور خالد" });
    const mr = item("maintenance_request", { number: "MR-2026-001", contract: "C-2026-004", body: "تشقق", project: "فلة الدكتور خالد" });
    const wait = item("measurement_waiting", { number: "C-2026-004", measurement: "MS-2026-001", days: 3, project: "فلة الدكتور خالد" });
    function Bell() {
      const text = useNotificationText();
      return <p>{text(late)}|{text(mr)}|{text(wait)}</p>;
    }
    const html = render(<Bell />);
    expect(html.match(/فلة الدكتور خالد/g)?.length).toBe(3);
    expect(html).toContain("⁨فلة الدكتور خالد⁩"); // isolated: never mixed with an English sentence
    expect(html).toContain("فلة الدكتور خالد⁩، ينتظر"); // never read as the sentence's subject
    expect(whatsappText("payment_late", late.params)).toContain("C-2026-004 · فلة الدكتور خالد");
    expect(whatsappText("maintenance_request", mr.params)).toContain("على C-2026-004 · فلة الدكتور خالد");
    expect(whatsappText("maintenance_request", mr.params)).not.toContain("MR-2026-001 ·");
    // without a name: as before
    expect(whatsappText("payment_late", { number: "C-2026-001", days: 7, amount: 1, label: "x" })).not.toContain("·");
    // a repair deduction and a subcontractor's answer carry the MR- number: the name follows the contract (piece 4هـ-2)
    expect(whatsappText("sub_backcharge", { number: "MR-2026-014", contract: "C-2026-002", name: "مؤسسة الإتقان", amount: 480, project: "مجلس الملقا" })).toContain("على C-2026-002 · مجلس الملقا");
    expect(whatsappText("sub_backcharge", { number: "MR-2026-014", contract: "C-2026-002", name: "x", amount: 480, project: "مجلس الملقا" })).not.toContain("MR-2026-014 ·");
  });
  it("a subcontractor's link about to end names him and the day (piece 4ح)", () => {
    const text = whatsappText("sub_link_expiring", { name: "أبو فهد", number: "SC-2026-009", day: "2026-12-23" });
    expect(text).toContain("أبو فهد");
    expect(text).toContain("الأربعاء");
    expect(text).toContain("23 ديسمبر");
    expect(text).toContain("مدّده");
  });
});
