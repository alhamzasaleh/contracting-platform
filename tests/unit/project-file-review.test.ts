import { describe, expect, it, vi } from "vitest";
import { fileNeeds, type FileState } from "@/lib/project-file";
import { assistantLinks } from "@/lib/assistant/context";
import { isActive } from "@/components/shell/nav";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));

let quantities: Record<string, unknown> = {};
let service = "gypsum";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string) =>
      name === "project_contracts"
        ? { data: [{ id: "c1", number: "C-2026-001", status: "accepted", service, client_name: "ع", client_city: null }], error: null }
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

  it("a supply-and-install order has no bill of quantities nor framing plan, even from a direct link (merge review)", async () => {
    const { loadProjectFraming } = await import("@/lib/data/framing");
    const { loadProjectMaterials } = await import("@/lib/data/materials");
    const session = { organization: { id: "o" }, permissions: ["projects.view", "projects.quantities"], role: "field" } as never;
    quantities = { framing: null, has_rooms: false, items: [], needs: [] };
    service = "items";
    try {
      await expect(loadProjectFraming(session, "C-2026-001")).rejects.toThrow("NEXT_NOT_FOUND");
      await expect(loadProjectMaterials(session, "C-2026-001", false)).rejects.toThrow("NEXT_NOT_FOUND");
    } finally {
      service = "gypsum";
    }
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

describe("the stage worked on now (Sara, Dec 2026)", () => {
  it("skips a stage waiting for the client's confirmation", async () => {
    const { workingStage } = await import("@/lib/execution");
    const st = (seq: number, status: "pending" | "in_progress" | "awaiting_client" | "confirmed") => ({ seq, status, progress: 0, is_final: false });
    expect(workingStage([st(1, "confirmed"), st(2, "awaiting_client"), st(3, "in_progress"), st(4, "pending")])?.seq).toBe(3);
    expect(workingStage([st(1, "awaiting_client"), st(2, "pending")])?.seq).toBe(2);
    // everything left is with the client: that one
    expect(workingStage([st(1, "confirmed"), st(2, "awaiting_client")])?.seq).toBe(2);
    expect(workingStage([st(1, "confirmed")])).toBeNull();
  });
});

describe("short workflow in «الآن» (owner, Dec 2026)", () => {
  const st = (seq: number, status: "pending" | "in_progress" | "awaiting_client" | "confirmed") => ({ seq, status, progress: 0, is_final: false, name: `S${seq}` });
  it("the last stage finished, the one worked on and the one after it", async () => {
    const { stageFlow } = await import("@/lib/execution");
    expect(stageFlow([st(2, "awaiting_client"), st(1, "confirmed"), st(3, "in_progress"), st(4, "pending")])).toEqual({ done: "S1", now: "S3", next: "S4" });
    expect(stageFlow([st(1, "pending"), st(2, "pending")])).toEqual({ done: null, now: "S1", next: "S2" });
    expect(stageFlow([st(1, "confirmed"), st(2, "confirmed")])).toEqual({ done: "S2", now: null, next: null });
  });
});
