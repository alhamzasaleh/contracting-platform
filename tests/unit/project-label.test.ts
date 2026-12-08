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
    } as unknown as ProjectCostInput;
    expect(projectCostRows(input).map((r) => r.client)).toEqual(["عبدالله · مجلس السهلي", "عبدالله"]);
  });
});

import { SAMPLE_FINANCE } from "@/app/dev/preview/sample-finance";
import { buildFacts } from "@/lib/assistant/context";
import { upcomingSurveys } from "@/lib/survey/upcoming";

describe("review: the project's name reaches the assistant and the home cards", () => {
  it("assistant: open payments name the project", () => {
    const f = { ...SAMPLE_FINANCE, payments: SAMPLE_FINANCE.payments.map((p, i) => (i === 0 ? { ...p, project: "مجلس السهلي", outstanding: Math.max(p.outstanding, 100), status: "requested" as const } : p)) };
    const facts = buildFacts(f, { company: "x", vatRegistered: false, collected: {}, purchases: {}, maintenance: {} }) as unknown as Record<string, unknown>;
    expect(JSON.stringify(facts)).toContain(`${SAMPLE_FINANCE.payments[0].client} · مجلس السهلي`);
  });
  it("upcoming surveys carry the survey's project name", () => {
    const [s] = upcomingSurveys([{ number: "SV-1", title: " فلة النرجس ", visit_date: "2026-12-09", visit_time: null, latitude: null, longitude: null, client: { number: "CL-1", name: "عبدالله", latitude: null, longitude: null } }], "2026-12-08");
    expect(s.title).toBe("فلة النرجس");
  });
});
