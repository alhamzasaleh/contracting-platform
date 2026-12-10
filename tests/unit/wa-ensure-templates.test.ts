import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { missingTemplates } from "@/lib/whatsapp/ensure-templates";
import { WA_TEMPLATES } from "@/lib/whatsapp/templates";

describe("templates created on Meta by themselves", () => {
  it("only the names Meta doesn't have yet", () => {
    const all = Object.keys(WA_TEMPLATES);
    expect(missingTemplates(all)).toEqual([]);
    const without = all.filter((n) => n !== "lc_project_page" && n !== "lc_handover_final");
    expect(missingTemplates(without).sort()).toEqual(["lc_handover_final", "lc_project_page"]);
  });
});
