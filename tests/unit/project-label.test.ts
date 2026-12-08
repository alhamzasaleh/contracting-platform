import { describe, expect, it } from "vitest";
import { projectLabel } from "@/lib/project-label";
import { projectCostRows, type ProjectCostInput } from "@/lib/purchases";

/** Owner, Dec 2026: one client with four projects — «تُحمّل على» showed his name four times, never the project's. */
describe("a project is named by its client and its own name", () => {
  it("client · project name, the client alone without one", () => {
    expect(projectLabel("عبدالله بدر السهلي", "فلة الدكتور خالد صبر")).toBe("عبدالله بدر السهلي · فلة الدكتور خالد صبر");
    expect(projectLabel("عبدالله بدر السهلي", null)).toBe("عبدالله بدر السهلي");
    expect(projectLabel("عبدالله بدر السهلي", "  ")).toBe("عبدالله بدر السهلي");
  });
  it("project cost rows carry the project's name", () => {
    const input: ProjectCostInput = {
      contracts: [
        { id: "c2", number: "C-2026-002", client_id: "k", status: "accepted", title: "مجلس السهلي" },
        { id: "c1", number: "C-2026-001", client_id: "k", status: "accepted", title: null },
      ],
      clients: [{ id: "k", name: "عبدالله" }],
      moves: [], purchases: [], subWork: [], agreements: [], petty: [], repairs: [], labour: null, expenseLines: [], estimates: new Map(),
    } as ProjectCostInput;
    expect(projectCostRows(input, false).map((r) => r.client)).toEqual(["عبدالله · مجلس السهلي", "عبدالله"]);
  });
});
