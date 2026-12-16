import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";
import { AuditView, auditText } from "@/components/settings/audit-view";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/**
 * Munira, piece 5أ round 2: the subcontractor's own answers (his vouchers, his repairs, his agreement) read
 * in the audit log as his, in words — never «النظام» and never the stored English code.
 */
const ACTIONS = [
  "subcontractor_payment_received",
  "subcontractor_payment_not_received",
  "subcontractor_maintenance_accepted",
  "subcontractor_maintenance_declined",
  "subcontractor_maintenance_done",
  "subcontractor_agreement_signed",
  "subcontractor_agreement_remark",
];

describe("the subcontractor's answers in the audit log", () => {
  it("his row names him, from his page, in words", () => {
    const html = render(
      <AuditView
        items={[{ id: 1, at: "2026-12-20T18:14:00Z", actor: null, action: "subcontractor_payment_received", table: "subcontractor_payment_acks", changes: [] }]}
      />,
    );
    expect(html).toContain("أكّد المقاول استلام السند");
    expect(html).toContain("رد المقاول على سند الصرف");
    expect(html).toContain("المقاول من صفحته");
    expect(html).not.toContain("subcontractor_payment");
    expect(html).not.toContain("النظام");
  });

  for (const [locale, messages] of [["ar", ar], ["en", en]] as const) {
    it(`every action, table, field and value has words (${locale})`, () => {
      const t = createTranslator({ locale, messages });
      const x = auditText(t as unknown as Parameters<typeof auditText>[0]);
      for (const a of ACTIONS) {
        expect(x.actionLabel(a)).not.toBe(a);
        expect(x.actorless(a)).toBe(t("audit.subPage"));
      }
      for (const table of ["subcontractor_payment_acks", "subcontractor_agreement_versions", "maintenance_forwards"]) expect(x.tableLabel(table)).not.toBe(table);
      for (const f of ["voucher", "subcontractor", "amount", "status", "note", "user_agent", "visit_on", "reason", "photos", "agreement", "version", "signed_name", "remark"]) {
        expect(x.fieldLabel(f)).not.toBe(f);
      }
      for (const v of ["received", "reported", "sent", "signed", "withdrawn"]) expect(x.valueText("status", v)).not.toBe(v);
      expect(x.valueText("user_agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1")).toContain("iPhone");
      // the client's answers keep theirs; anything else stays the system's
      expect(x.actorless("client_accept")).toBe(t("audit.clientPage"));
      expect(x.actorless("insert")).toBe(t("settings.system"));
    });
  }
});
