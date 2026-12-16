import { describe, expect, it, vi } from "vitest";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SAMPLE_SUB_PAGE } from "@/app/dev/preview/sample-subs";
import { hrefs, render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

describe("the subcontractor opens the transfer proof of a payment to him (owner, Dec 2026)", () => {
  const tk = "abcdefghijklmnop";
  it("a payment with a proof links it under his own link; one without shows none", () => {
    const g = SAMPLE_SUB_PAGE.agreements[0];
    const data = { ...SAMPLE_SUB_PAGE, agreements: [{ ...g, payments: [{ ...g.payments[0], proof: true }, { number: "SP-2026-009", paid_on: "2026-11-25", amount: 100, method: "cash", proof: false, vat: 0, taxable: 0, invoice_number: null, invoice_date: null, estimated: false }] }] };
    const links = hrefs(render(<SubPortalView data={data} logoUrl={null} token={tk} />));
    expect(links).toContain(`/s/SC-2026-001/${tk}/proof/${g.payments[0].number}`);
    expect(links.some((h) => h.includes("/proof/SP-2026-009"))).toBe(false);
  });
});
