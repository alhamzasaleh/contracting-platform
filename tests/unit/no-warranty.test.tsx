import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
import { ContractTerms } from "@/components/contracts/contract-terms";
import { HandoverCertificate } from "@/components/projects/handover-certificate";
import { PortalTimeline } from "@/components/portal/portal-view";
import { hasWarranty, linkExpiry, pageEnd } from "@/lib/contracts";
import { hrefs, render } from "./helpers/render";

/**
 * A contract with no warranty (0 months) never mentions one (owner, Dec 2026): no warranty clause
 * or obligation in the contract, no warranty term in the quote, no line in the handover
 * certificate, no «الضمان» step on the client page; the page stays 90 days after handover.
 */
const base = {
  number: "C-2026-001", date: "2026-11-20", service: "gypsum" as const, project_type: "full" as const, start_date: "2026-12-01",
  duration_days: 10, warranty_months: 6, total: 1000, notes: null, method: "unit" as const, quoteNumber: "Q-2026-001", view: null, payments: [],
};
const org = { name: "ملمس", legal_name: null, cr_number: null, vat_number: null, phone: null, city: "الرياض" };
const client = { name: "عبدالله", phone: null, city: "الرياض" };

describe("hasWarranty / pageEnd", () => {
  it("0 months = no warranty; the page ends 90 days after handover (Riyadh day)", () => {
    expect(hasWarranty(6)).toBe(true);
    expect(hasWarranty(0)).toBe(false);
    expect(pageEnd("2027-06-01", "2026-12-01T10:00:00Z")).toBe("2027-06-01");
    expect(pageEnd(null, "2026-12-01T22:30:00Z")).toBe("2027-03-02"); // 22:30 UTC = 2 Dec in Riyadh, + 90 days
    expect(pageEnd(null, null)).toBeNull();
  });
  it("the planned link lasts 90 days after delivery instead of the warranty", () => {
    const withW = new Date(linkExpiry("2026-12-01", 10, 6)).getTime();
    const without = new Date(linkExpiry("2026-12-01", 10, 0)).getTime();
    expect(withW).toBeGreaterThan(without);
    expect(without).toBeGreaterThan(new Date("2027-03-01").getTime());
  });
});

describe("the contract without a warranty", () => {
  it("has no warranty clause nor obligation, keeps the owner's clause placed after it", () => {
    const terms = { overrides: {}, custom: [{ id: "x", after: "warranty" as const, title: "بند خاص", body: "نص البند الخاص" }] };
    const withW = render(<ContractTerms data={base} org={org} client={client} terms={terms} />);
    expect(withW).toContain("فترة الضمان");
    const html = render(<ContractTerms data={{ ...base, warranty_months: 0 }} org={org} client={client} terms={terms} />);
    expect(html).not.toContain("الضمان");
    expect(html).toContain("نص البند الخاص");
  });

  it("leaves out the owner's own text that names the warranty period", () => {
    const terms = {
      overrides: { termination: { body: "ينتهي العقد بعد {warranty} شهر من التسليم" } },
      custom: [{ id: "yy11", after: "payments" as const, title: "صيانة مجانية", body: "صيانة مجانية طوال {warranty} أشهر" }],
    };
    const withW = render(<ContractTerms data={base} org={org} client={client} terms={terms} />);
    expect(withW).toContain("صيانة مجانية طوال");
    expect(withW).toContain("ينتهي العقد بعد");
    const html = render(<ContractTerms data={{ ...base, warranty_months: 0 }} org={org} client={client} terms={terms} />);
    expect(html).not.toContain("صيانة مجانية");
    expect(html).not.toContain("ينتهي العقد بعد");
    expect(html).not.toMatch(/\b0 (أشهر|شهر)/);
  });
});

describe("the quote without a warranty", () => {
  it("has no warranty term", async () => {
    const { QuoteDocument } = await import("@/components/quotes/quote-document");
    const { SAMPLE_QUOTE } = await import("@/app/dev/preview/sample-quotes");
    const props = { org: { name: "ملمس" } as never, number: "Q-2026-008", version: 2, date: "2026-11-22", validUntil: null, view: SAMPLE_QUOTE.current!.clientView, notes: null, client };
    expect(render(<QuoteDocument {...props} warrantyMonths={6} />)).toContain("ضمان 6 أشهر");
    expect(render(<QuoteDocument {...props} warrantyMonths={0} />)).not.toContain("ضمان");
  });
});

describe("the handover certificate and the client page's steps", () => {
  const cert = (m: number) => render(<HandoverCertificate data={{
    org: { name: "مؤسسة لاست كوت", legal_name: null, cr_number: null, logoUrl: null },
    client: { name: "أبو محمد", id_number: null },
    contract: { number: "C-2026-001", service: "gypsum", warranty_months: m, title: null },
    final: { confirmed_at: "2026-11-20T10:30:00Z", confirmed_name: "أبو محمد", signature: null },
  }} />);
  it("the certificate states no warranty period", () => {
    expect(cert(6)).toContain("فترة الضمان");
    expect(cert(0)).not.toContain("الضمان");
  });
  it("the timeline has no «الضمان» step", () => {
    expect(render(<PortalTimeline current={2} />)).toContain("الضمان");
    expect(render(<PortalTimeline current={2} warranty={false} />)).not.toContain("الضمان");
    expect(render(<PortalTimeline current={2} items warranty={false} />)).not.toContain("الضمان");
  });
});

describe("the project page without a warranty", () => {
  it("offers no maintenance and never mentions the warranty", async () => {
    const { ProjectView } = await import("@/components/projects/project-views");
    const { SAMPLE_PROJECT } = await import("@/app/dev/preview/sample-projects");
    expect(hrefs(render(<ProjectView data={SAMPLE_PROJECT} />)).some((h) => h.includes("/maintenance"))).toBe(true);
    const none = { ...SAMPLE_PROJECT, contract: { ...SAMPLE_PROJECT.contract, warranty_months: 0 }, dates: { ...SAMPLE_PROJECT.dates!, warrantyEnd: null } };
    const html = render(<ProjectView data={none} />);
    expect(hrefs(html).some((h) => h.includes("/maintenance"))).toBe(false);
    expect(html).not.toContain("بدون ضمان");
    expect(html).not.toContain("نهاية الضمان");
  });
});
