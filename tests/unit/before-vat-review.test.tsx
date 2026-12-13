import { describe, expect, it, vi } from "vitest";
import ar from "../../messages/ar.json";
import { render } from "./helpers/render";
import { addendumBeforeVat } from "@/lib/quotes/before-vat";
import { portalNow } from "@/lib/portal-now";
import { quotesWaiting } from "@/lib/portal-flow";
import { projectStep } from "@/lib/client-page-shared";
import { ProjectFile } from "@/components/projects/project-file";
import { contractSide } from "@/app/dev/preview/project-file-props";
import { SAMPLE_CONTRACT, SAMPLE_CONTRACT_ACCEPTED } from "@/app/dev/preview/sample-contracts";
import { QuoteView } from "@/components/quotes/quote-views";
import { SAMPLE_ORG, SAMPLE_QUOTE } from "@/app/dev/preview/sample-quotes";
import { previewNoop, previewShare } from "@/app/dev/preview/preview-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/projects/C-2026-004", useSearchParams: () => new URLSearchParams() }));

/** Integration review of «registering for VAT» (Dec 2026): what a 0 % offer / addendum still asked for. */
describe("before VAT — review fixes", () => {
  it("#1 an addendum priced without VAT once registered (the database's addenda_before_vat)", () => {
    expect(addendumBeforeVat(true, { status: "approved", vat_percent: 0, amount: 1400 })).toBe(true);
    expect(addendumBeforeVat(true, { status: "sent", vat_percent: "0.00", amount: "900" })).toBe(true);
    expect(addendumBeforeVat(false, { status: "sent", vat_percent: 0, amount: 900 })).toBe(false);
    expect(addendumBeforeVat(true, { status: "sent", vat_percent: 15, amount: 900 })).toBe(false);
    expect(addendumBeforeVat(true, { status: "accepted", vat_percent: 0, amount: 900 })).toBe(false);
    expect(addendumBeforeVat(true, { status: "cancelled", vat_percent: 0, amount: 900 })).toBe(false);
    // the database's rule is the rate, not the rounded amount: 0.03 at 15 % is with VAT
    expect(addendumBeforeVat(true, { status: "approved", vat_percent: 15, amount: 0.03 })).toBe(false);
  });

  it("#1 the project file asks for nothing on it but offers cancelling", () => {
    const addenda = [
      { ...SAMPLE_CONTRACT_ACCEPTED.addenda[1], id: "a1", status: "pending_approval" as const, approval_id: "ap1", before_vat: true },
      { ...SAMPLE_CONTRACT_ACCEPTED.addenda[1], id: "a2", number: "AD-2026-003", status: "approved" as const, approval_id: null, before_vat: true },
      { ...SAMPLE_CONTRACT_ACCEPTED.addenda[1], id: "a3", number: "AD-2026-004", status: "sent" as const, approval_id: null, before_vat: true },
    ];
    const d = { ...SAMPLE_CONTRACT_ACCEPTED, addenda };
    const now = render(<ProjectFile today="2026-11-30" contract={contractSide(d)} />);
    for (const k of ["addendumDecide", "addendumSend", "awaitAddendum"]) expect(now).not.toContain(`data-testid="need-${k}"`);
    // one item points to them instead (approved from the home card, they'd be stuck otherwise)
    expect(now).toContain('data-testid="need-addendumBeforeVat"');
    const pay = render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide(d)} />);
    expect(pay).toContain('data-testid="addendum-before-vat"');
    expect(pay).not.toContain(`>${ar.addenda.approve}<`);
    expect(pay).not.toContain(ar.addenda.send);
    // the ready WhatsApp «additional works waiting for you» isn't offered for it
    expect(pay).not.toContain("AD-2026-004 · ");
    // a draft is fixed by saving it again
    const draft = render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide({ ...SAMPLE_CONTRACT_ACCEPTED, addenda: [{ ...addenda[0], status: "draft" as const, approval_id: null }] })} />);
    expect(draft).toContain(ar.addenda.beforeVatDraft);
  });

  it("#1 the client page's line doesn't ask him to answer it", () => {
    const base = { status: "accepted", accepted: true, readOnly: false, start_date: "2026-11-01", today: "2026-11-30", stages: [], measurements: [], bankDue: [], maintenance: [] };
    expect(portalNow({ ...base, addenda: [{ status: "sent", vat_percent: 0, amount: 900 }] }).key).toBe("addendum");
    expect(portalNow({ ...base, registered: true, addenda: [{ status: "sent", vat_percent: 0, amount: 900 }] }).key).not.toBe("addendum");
    expect(portalNow({ ...base, registered: true, addenda: [{ status: "sent", vat_percent: 15, amount: 900 }] }).key).toBe("addendum");
  });

  it("#2 #5 the quote page: no «create the contract» step, but the link can still be stopped", () => {
    const detail = {
      ...SAMPLE_QUOTE,
      quote: { ...SAMPLE_QUOTE.quote, status: "issued" as const },
      approvals: [],
      clientDecision: { decision: "accepted" as const, at: "2026-12-12T10:00:00Z", version: SAMPLE_QUOTE.quote.version, name: "أبو فهد", note: null },
      link: { active: true, expires_at: "2027-01-19T21:00:00Z", open_count: 1, last_opened_at: null, first_seen_at: null, onContract: false },
      beforeVat: true,
    } as never;
    const html = render(<QuoteView detail={detail} org={SAMPLE_ORG} warrantyMonths={6} actions={{ send: previewNoop, revokeLink: previewNoop, share: previewShare, revokeShare: previewNoop } as never} />);
    expect(html).not.toContain(ar.quotes.decisionAcceptedNext);
    expect(html).toContain('data-testid="quote-client-page"');
    expect(html).toContain(ar.quotes.revokeLink);
    expect(html).not.toContain(ar.quotes.newLink);
    expect(html).not.toContain(ar.quotes.remindWhatsapp);
  });

  it("#3 the home card names it, not «changes requested»", () => {
    const w = quotesWaiting([{ number: "Q-2026-010", client: "أبو فهد", decision: "accepted", decided_at: "2026-12-12T10:00:00Z", status: "issued", hasContract: false, beforeVat: true }]);
    expect(w[0].kind).toBe("beforeVat");
    expect(ar.dashboard.quoteWaitingBeforeVat).not.toBe(ar.dashboard.quoteWaitingChanges);
  });

  it("#6 his projects list says «being updated»", () => {
    expect(projectStep({ kind: "quote", status: "issued", decision: null, handover_at: null, warranty_end: null, before_vat: true })).toBe("beforeVat");
    expect(projectStep({ kind: "contract", status: "sent", decision: "accepted", handover_at: null, warranty_end: null, before_vat: true })).toBe("beforeVat");
    expect(ar.clientPage.step_beforeVat).toBeTruthy();
  });

  it("#7 the file's notice carries the cancel button", () => {
    const d = { ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "draft" as const }, beforeVat: true };
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide(d)} />);
    expect(html).toContain('data-testid="file-before-vat"');
    expect(html).toContain('data-testid="before-vat-cancel"');
    expect(html).not.toContain('data-testid="need-sendContract"');
  });

  it("#8 the items quote has its own wording", () => {
    expect(ar.quotes.beforeVatBodyItems).not.toBe(ar.quotes.beforeVatBody);
  });
});
