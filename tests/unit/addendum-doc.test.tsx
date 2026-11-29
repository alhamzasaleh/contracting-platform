import { describe, expect, it, vi } from "vitest";
import { hrefs, render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { AddendumDocument, type AddendumDoc } from "@/components/contracts/addendum-document";
import { AddendaSection } from "@/components/contracts/addenda-section";
import { PortalView } from "@/components/portal/portal-view";
import { STAFF_DOCS } from "@/lib/pdf-docs";
import { SAMPLE_CONTRACT } from "@/app/dev/preview/sample-contracts";
import { SAMPLE_PORTAL_WORK } from "@/app/dev/preview/sample-projects";

/** The additional-works document (owner, Nov 2026, §3.8): print / PDF for staff and on the client page. */
const DOC: AddendumDoc = {
  org: { name: "مؤسسة لاست كوت", legal_name: null, cr_number: "1010000000", vat_number: null, logoUrl: null },
  client: { name: "أبو محمد" },
  contract: { number: "C-2026-004" },
  addendum: {
    number: "AD-2026-001", title: "بيت إنارة", description: "بيت إنارة بطول 12 م", amount: 1800, vat_percent: 0, vat: 0, total: 1800, extra_days: 3,
    status: "accepted", created_at: "2026-11-21T10:00:00Z", accepted_at: "2026-11-22T10:00:00Z", accepted_name: "أبو محمد", accepted_signature: "data:image/png;base64,iVBORw0KGgo=",
  },
};

describe("AddendumDocument", () => {
  it("names the contract and client, the works, the value, the extra days and the client's signature", () => {
    const html = render(<AddendumDocument data={DOC} />);
    for (const s of ["AD-2026-001", "C-2026-004", "أبو محمد", "بيت إنارة بطول 12 م", "1,800", "data:image/png;base64,iVBORw0KGgo="]) expect(html).toContain(s);
    expect(html).toContain("ملحق أعمال إضافية");
    // the contract number inside the Arabic sentence is direction-isolated; the company's CR shows
    expect(html).toContain("\u2066C-2026-004\u2069");
    expect(html).toContain("س.ت 1010000000");
    expect(render(<AddendumDocument data={{ ...DOC, org: { ...DOC.org, vat_number: "300000000000003" } }} />)).toContain("300000000000003");
  });
  it("with VAT it shows the split; before the client signs it says so; a draft is marked as not sent", () => {
    const vat = render(<AddendumDocument data={{ ...DOC, addendum: { ...DOC.addendum, amount: 1000, vat_percent: 15, vat: 150, total: 1150 } }} />);
    expect(vat).toContain("1,150");
    expect(vat).toContain("150");
    const sent = render(<AddendumDocument data={{ ...DOC, addendum: { ...DOC.addendum, status: "sent", accepted_at: null, accepted_name: null, accepted_signature: null } }} />);
    expect(sent).toContain("لم يوقّع العميل بعد");
    const draft = render(<AddendumDocument data={{ ...DOC, addendum: { ...DOC.addendum, status: "draft", accepted_at: null, accepted_name: null, accepted_signature: null } }} />);
    expect(draft).toContain("مسودة");
  });
});

describe("links to the document", () => {
  it("the contract page opens each addendum's document", () => {
    const html = render(<AddendaSection detail={{ ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "accepted" } }} />);
    expect(hrefs(html)).toEqual(expect.arrayContaining(["/print/addenda/AD-2026-001", "/print/addenda/AD-2026-002"]));
  });
  it("the client page opens its addenda under the same link", () => {
    const html = render(<PortalView data={SAMPLE_PORTAL_WORK} logoUrl={null} number="C-2026-004" token="tok_abcdefghijklmnop" />);
    expect(hrefs(html)).toContain("/p/C-2026-004/tok_abcdefghijklmnop/addendum/AD-2026-003");
  });
  it("staff may download it as PDF", () => {
    expect(STAFF_DOCS.test("addenda/AD-2026-001")).toBe(true);
  });
});

describe("when the client first opened his page", () => {
  it("the contract page says it once the client opened the link; not before", async () => {
    const { ContractView } = await import("@/components/contracts/contract-views");
    const { SAMPLE_ORG } = await import("@/app/dev/preview/sample-quotes");
    const opened = render(<ContractView org={SAMPLE_ORG} detail={{ ...SAMPLE_CONTRACT, link: { ...SAMPLE_CONTRACT.link, first_seen_at: "2026-11-21T09:15:00Z" } }} />);
    expect(opened).toContain("العميل فتح صفحته أول مرة");
    const never = render(<ContractView org={SAMPLE_ORG} detail={{ ...SAMPLE_CONTRACT, link: { ...SAMPLE_CONTRACT.link, first_seen_at: null } }} />);
    expect(never).not.toContain("العميل فتح صفحته أول مرة");
  });
});

describe("project page → its additional works' documents", () => {
  it("each accepted addendum opens its document (quotes.view = the print page's guard)", async () => {
    const { ProjectView } = await import("@/components/projects/project-views");
    const { SAMPLE_PROJECT } = await import("@/app/dev/preview/sample-projects");
    expect(hrefs(render(<ProjectView data={SAMPLE_PROJECT} />))).toContain("/print/addenda/AD-2026-001");
    expect(hrefs(render(<ProjectView data={{ ...SAMPLE_PROJECT, canViewContract: false }} />)).some((h) => h.startsWith("/print/addenda/"))).toBe(false);
  });
});
