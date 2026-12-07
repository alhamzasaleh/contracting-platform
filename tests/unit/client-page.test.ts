import { describe, expect, it } from "vitest";
import { CLIENT_NUMBER_RE, clientPageHref, projectStep } from "@/lib/client-page-shared";
import { errorHomeHref } from "@/lib/error-page";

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
  it("its address, its number, and no «home» link on its error page", () => {
    expect(clientPageHref("https://lastcoat.sa", "CL-2026-004", "abcdefghijklmnop")).toBe("https://lastcoat.sa/c/CL-2026-004/abcdefghijklmnop");
    expect(CLIENT_NUMBER_RE.test("CL-2026-004")).toBe(true);
    expect(CLIENT_NUMBER_RE.test("C-2026-004")).toBe(false);
    expect(errorHomeHref("/c/CL-2026-004/x")).toBeNull();
    expect(errorHomeHref("/clients/CL-2026-004")).toBe("/");
  });
});
