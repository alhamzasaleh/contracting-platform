import { describe, expect, it } from "vitest";
import { opensProjectList, projectOnLink, projectsListHref, projectStep } from "@/lib/client-page-shared";

/** The client's own page (owner, Dec 2026, choice «ب»). */
describe("client page", () => {
  const base = { kind: "contract" as const, status: "accepted", decision: null, handover_at: null, warranty_end: null };
  it("says where each project stands", () => {
    expect(projectStep({ ...base, kind: "quote", status: "issued" })).toBe("quote");
    expect(projectStep({ ...base, kind: "quote", status: "issued", decision: "accepted" })).toBe("quoteAccepted");
    expect(projectStep({ ...base, kind: "quote", status: "rejected" })).toBe("quoteDeclined");
    expect(projectStep({ ...base, kind: "quote", status: "draft" })).toBe("quoteRevising");
    expect(projectStep({ ...base, kind: "quote", status: "issued", decision: "changes_requested" })).toBe("quoteChanges");
    expect(projectStep({ ...base, kind: "quote", status: "issued", valid_until: "2026-12-01" }, new Date("2026-12-07T12:00:00Z"))).toBe("quoteExpired");
    expect(projectStep({ ...base, kind: "quote", status: "issued", valid_until: "2026-12-07" }, new Date("2026-12-07T12:00:00Z"))).toBe("quote");
    expect(projectStep({ ...base, status: "sent" })).toBe("contract");
    expect(projectStep(base)).toBe("work");
    const today = new Date("2026-12-07T12:00:00Z");
    expect(projectStep({ ...base, handover_at: "2026-11-01T10:00:00Z", warranty_end: "2027-05-01" }, today)).toBe("warranty");
    expect(projectStep({ ...base, handover_at: "2026-01-01T10:00:00Z", warranty_end: "2026-07-01" }, today)).toBe("done");
  });
  it("a project on his list opens on the same link, as that project", () => {
    expect(projectOnLink("C-2026-004", "abcdefghijklmnop")).toBe("/p/C-2026-004/abcdefghijklmnop");
    expect(projectsListHref("C-2026-004", "abcdefghijklmnop")).toBe("/p/C-2026-004/abcdefghijklmnop?all=1");
  });
  // owner, Dec 2026 («اي افضل»): a message about a project opens that project, even when he has several;
  // the list is one tap away («كل مشاريعك» → ?all=1)
  it("a link opens its own project; the list only when asked for", () => {
    const two = { shared: false, projects: [{}, {}] };
    expect(opensProjectList(two, undefined)).toBe(false);
    expect(opensProjectList(two, "1")).toBe(true);
    expect(opensProjectList({ shared: false, projects: [{}] }, "1")).toBe(false);
    expect(opensProjectList({ shared: true, projects: [{}, {}] }, "1")).toBe(false);
    expect(opensProjectList(null, "1")).toBe(false);
  });
});
