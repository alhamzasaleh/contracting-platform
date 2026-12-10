import { describe, expect, it, vi } from "vitest";
import { fileNeeds, type FileState } from "@/lib/project-file";
import { assistantLinks } from "@/lib/assistant/context";
import { isActive } from "@/components/shell/nav";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));

let quantities: Record<string, unknown> = {};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string) =>
      name === "project_contracts"
        ? { data: [{ id: "c1", number: "C-2026-001", status: "accepted", service: "gypsum", client_name: "ع", client_city: null }], error: null }
        : { data: { quote_number: "Q-2026-001", version: 1, created_at: "2026-11-20T00:00:00Z", options: null, ...quantities }, error: null },
  }),
}));

const CAN = { execution: true, manageProject: true, contract: false, manageContract: false, money: false, finance: false, costs: false };
const state = (over: Partial<FileState> = {}): FileState => ({ status: "accepted", handedOver: false, can: CAN, stageUnderWay: true, ...over });

/** Review fixes on the project file (Dec 2026). */
describe("project file — review fixes", () => {
  it("asks for no check-in before the agreed start", () => {
    expect(fileNeeds(state({ started: false })).map((n) => n.key)).not.toContain("checkIn");
    expect(fileNeeds(state({ started: true })).map((n) => n.key)).toContain("checkIn");
  });

  it("the framing plan reads the frozen plan from project_quantities, and tells old versions from totals", async () => {
    const { loadProjectFraming } = await import("@/lib/data/framing");
    const session = { organization: { id: "o" } } as never;
    const plan = { rooms: [{ name: "مجلس" }], listed: null };
    quantities = { framing: plan, has_rooms: true };
    expect((await loadProjectFraming(session, "C-2026-001")).framing?.rooms).toHaveLength(1);
    quantities = { framing: null, has_rooms: true };
    expect((await loadProjectFraming(session, "C-2026-001")).missing).toBe("old");
    quantities = { framing: null, has_rooms: false };
    expect((await loadProjectFraming(session, "C-2026-001")).missing).toBe("total");
  });

  it("the assistant links the project file for quotes.view or projects.view", () => {
    const facts = { n: "C-2026-001" };
    const links = [{ href: "/projects/C-2026-001" }];
    expect(assistantLinks(links, ["quotes.view"], facts)).toHaveLength(1);
    expect(assistantLinks(links, ["projects.view"], facts)).toHaveLength(1);
    expect(assistantLinks(links, ["finance.view"], facts)).toHaveLength(0);
    expect(assistantLinks([{ href: "/maintenance" }], ["quotes.view"], facts)).toHaveLength(0);
  });

  it("the side menu marks «المشاريع» on the maintenance tab", () => {
    expect(isActive("/maintenance", "/projects")).toBe(true);
    expect(isActive("/projects/map", "/projects")).toBe(true);
    expect(isActive("/purchases", "/projects")).toBe(false);
  });
});
