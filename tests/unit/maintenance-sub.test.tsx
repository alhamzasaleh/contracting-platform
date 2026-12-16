import { describe, expect, it, vi } from "vitest";
import { MaintenanceView } from "@/components/projects/maintenance-view";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/* Piece 4c (Abdulaziz's sheet): a repair on C-2026-003 names who did the work, so he is called back. */
const req = (subs?: { number: string; name: string }[]) => ({
  id: "m", number: "MR-2026-001", contract: "C-2026-003", client: "خالد العتيبي", client_phone: null, body: "تشقق في السقف", photos: [], source: "client" as const, status: "open" as const,
  assigned_to: null, covered: true, cost: null, reply: null, internal_note: null, created_at: "2027-03-01T08:00:00Z", resolved_at: null, client_confirmed_at: null, subs,
});
const page = (subs: { number: string; name: string }[] | undefined, subLinks: boolean) =>
  render(<MaintenanceView focus={null} data={{ canManage: true, canSeeCost: false, warranties: [], members: [], subLinks, requests: [req(subs)] }} />);

describe("who did the work on a repair", () => {
  it("names the subcontractor with a link to his page for who may open it", () => {
    const html = page([{ number: "SC-2026-003", name: "أبو فهد" }], true);
    expect(html).toContain("مقاول الباطن في المشروع");
    expect(html).toContain('href="/projects/subcontractors/SC-2026-003"');
  });
  it("what he did, and the link underlined for a phone (Sara)", () => {
    const html = page([{ number: "SC-2026-003", name: "أبو فهد", scope: "أسقف المجلس" } as { number: string; name: string }], true);
    expect(html).toContain("(أسقف المجلس)");
    expect(html).toMatch(/class="[^"]*\bunderline\b[^"]*"[^>]*>أبو فهد/);
  });
  it("his name only for the others", () => {
    const html = page([{ number: "SC-2026-003", name: "أبو فهد" }], false);
    expect(html).toContain("أبو فهد");
    expect(html).not.toContain("/projects/subcontractors/SC-2026-003");
  });
  it("no subcontractor on the project: nothing said", () => {
    expect(page([], true)).not.toContain("مقاول الباطن في المشروع");
  });
});
