import { describe, expect, it, vi } from "vitest";
import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide } from "@/app/dev/preview/project-file-props";
import { SAMPLE_CONTRACT, SAMPLE_CONTRACT_ACCEPTED } from "@/app/dev/preview/sample-contracts";
import { SAMPLE_PROJECT } from "@/app/dev/preview/sample-projects";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/projects/C-2026-004", useSearchParams: () => new URLSearchParams() }));

const tabs = (html: string) => [...html.matchAll(/data-testid="tab-([a-z]+)"/g)].map((m) => m[1]);
const FIELD = projectSide({
  ...SAMPLE_PROJECT, canSeePrices: false, canViewContract: false, canSeeMoney: false, cost: null, payments: [], canOpenCosts: false,
  subcontractors: [{ number: "SC-2026-001", name: "مقاول", scope: "أسقف", agreed: 0, earned: 0, paid: 0, progress: { done: 40, of: 100, unit: "m2" } }],
});

/** «ملف المشروع» (owner, Dec 2026): one page, tabs by state and permission. */
describe("project file", () => {
  it("the owner of a running project gets every tab and one next step", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
    expect(tabs(html)).toEqual(["now", "execution", "payments", "contract", "costs"]);
    // the site comes first: a stage is under way (another waits for the client) and nobody checked in today —
    // the header (tablet+) and the phones' bar carry the same check-in
    expect(html.match(/data-testid="check-in"/g)?.length).toBe(2);
    expect(html).toContain('data-testid="need-checkIn"');
  });
  it("a draft is the contract side only, asking to send it", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide({ ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "draft" } })} />);
    expect(tabs(html)).toEqual(["now", "payments", "contract"]);
    expect(html).toContain('data-testid="need-sendContract"');
  });
  it("the field supervisor sees execution only and no amount anywhere", () => {
    for (const tab of ["now", "execution", "payments", "costs"]) {
      const html = render(<ProjectFile today="2026-11-30" tab={tab} project={FIELD} />);
      expect(tabs(html)).toEqual(["now", "execution"]);
      const at = html.search(/ر\.س|SAR/);
      expect(at === -1 ? "" : `${tab}: ${html.slice(Math.max(0, at - 300), at + 20)}`).toBe("");
    }
    const exec = render(<ProjectFile today="2026-11-30" tab="execution" project={FIELD} />);
    expect(exec).toContain('data-testid="sub-progress"');
  });
  it("a cancelled contract lists nothing to do", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide({ ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "cancelled" } })} />);
    expect(html).not.toContain('data-testid="need-');
    expect(html).not.toContain('data-testid="next-step"');
  });
});
