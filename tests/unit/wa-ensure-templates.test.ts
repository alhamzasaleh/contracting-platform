import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { missingTemplates } from "@/lib/whatsapp/ensure-templates";
import { WA_TEMPLATES } from "@/lib/whatsapp/templates";

describe("templates created on Meta by themselves", () => {
  it("only the names Meta doesn't have yet", () => {
    const all = Object.keys(WA_TEMPLATES);
    expect(missingTemplates(all)).toEqual([]);
    const without = all.filter((n) => n !== "lcp_project_follow" && n !== "lcp_handover_final");
    expect(missingTemplates(without).sort()).toEqual(["lcp_handover_final", "lcp_project_follow"]);
  });
});

import { alreadyExists } from "@/lib/whatsapp/ensure-templates";
describe("a template created meanwhile", () => {
  it("counts as in place, any other refusal doesn't", () => {
    expect(alreadyExists({ error_subcode: 2388024 })).toBe(true);
    expect(alreadyExists({ message: "Message template with that name already exists" })).toBe(true);
    expect(alreadyExists({ error_subcode: 2388042, message: "invalid parameter" })).toBe(false);
    expect(alreadyExists(undefined)).toBe(false);
  });
});
