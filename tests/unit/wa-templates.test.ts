import { describe, expect, it } from "vitest";
import { WA_TEMPLATES, WA_TEMPLATE_NAMES, templateCreateBody, templateMessage, variableCount, type WaTemplate } from "@/lib/whatsapp/templates";

/** Meta refuses templates that break these rules — catch it before sending them for approval. */
describe("WhatsApp templates follow Meta's rules", () => {
  for (const name of WA_TEMPLATE_NAMES) {
    const t: WaTemplate = WA_TEMPLATES[name];
    it(name, () => {
      expect(name).toMatch(/^[a-z0-9_]{1,512}$/);
      expect(t.body.length).toBeLessThanOrEqual(1024);
      const nums = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      // in order 1..n, each once, one example each
      expect(nums).toEqual(nums.map((_, i) => i + 1));
      expect(variableCount(t.body)).toBe(t.examples.length);
      expect(t.examples.every((e) => e.trim().length > 0 && !/[\n\t]/.test(e))).toBe(true);
      // never at the start or the end, never two side by side
      expect(t.body.trim()).not.toMatch(/^\{\{/);
      expect(t.body.trim()).not.toMatch(/\}\}[.،!؟]?$/);
      expect(t.body).not.toMatch(/\}\}\s*\{\{/);
      // enough words around the variables (Meta flags templates that are mostly variables)
      expect(t.body.replace(/\{\{\d+\}\}/g, "").trim().split(/\s+/).length).toBeGreaterThanOrEqual(nums.length * 2 + 3);
      if (t.button) {
        expect(t.button.text.length).toBeLessThanOrEqual(25);
        expect(templateCreateBody(name).components[1]).toMatchObject({ buttons: [{ url: `https://lastcoat.sa/${t.button.path}/{{1}}` }] });
      }
    });
  }

  it("every client-facing need has a template", () => {
    for (const n of [
      "lc_survey_booked", "lc_request_declined", "lcp_quote_link", "lcp_quote_pending", "lcp_contract_link", "lcp_contract_reminder", "lcp_project_page", "lcp_project_follow", "lcp_handover_final",
      "lcp_payment_due", "lcp_payment_overdue", "lcp_measure_settlement", "lcp_refund_paid", "lcp_stage_received", "lcp_handover_done", "lcp_warranty_ending", "lcp_maintenance_update", "lcp_receipt", "lcp_transfer_rejected", "lcp_stage_done", "lcp_stage_update", "lcp_stage_final", "lcp_measurement",
      "lcp_addendum", "lcp_maintenance_received", "lcp_maintenance_done", "lcp_maintenance_closed", "lcp_maintenance_declined", "lcp_partner_account",
      "lcp_partner_paid", "lcp_sub_account", "lcp_sub_paid", "lcp_staff_update", "lcp_partner_reward_due", "lcp_sub_agreement", "lcp_sub_due", "lcp_sub_warranty", "lc_salary_paid", "lc_document_expiry",
      "lcp_sub_link_new", "lcp_sub_link_extended", "lcp_sub_paid_until", "lcp_sub_paid_nolink", "lcp_sub_agreement_until", "lcp_sub_agreement_nolink", "lcp_sub_warranty_until", "lcp_sub_warranty_nolink", "lcp_sub_refund_until", "lcp_sub_refund_nolink",
    ]) expect(WA_TEMPLATE_NAMES).toContain(n);
  });
});

// piece 4ح (sheet, criterion 16): never our numbers; the link-less ones never name his page
describe("the subcontractor's link templates", () => {
  const NEW = ["lcp_sub_link_new", "lcp_sub_link_extended", "lcp_sub_paid_until", "lcp_sub_paid_nolink", "lcp_sub_agreement_until", "lcp_sub_agreement_nolink", "lcp_sub_warranty_until", "lcp_sub_warranty_nolink", "lcp_sub_refund_until", "lcp_sub_refund_nolink"] as const;
  it("no document numbers; the «nolink» ones say nothing of his page; the «until» ones say until when", () => {
    for (const n of NEW) {
      const body = WA_TEMPLATES[n].body;
      expect(body, n).not.toMatch(/SC-|SP-|SR-|C-20|MR-/);
      if (n.endsWith("_nolink")) expect(body, n).not.toMatch(/صفحتك|صفحة حسابك/);
      if (n.endsWith("_until") || n.startsWith("lcp_sub_link")) expect(body, n).toContain("حتى {{");
    }
    expect(WA_TEMPLATES.lcp_sub_link_new.button?.path).toBe("s");
    expect((WA_TEMPLATES.lcp_sub_link_extended as WaTemplate).button).toBeUndefined();
  });
});

describe("templateMessage", () => {
  it("fills the body in order and the button with the link", () => {
    const m = templateMessage("+966 55 000 1111", "lcp_quote_link", ["محمد", "Q-2026-001"], "Q-2026-001/tok");
    expect(m.to).toBe("966550001111");
    expect(m.template.components).toEqual([
      { type: "body", parameters: [{ type: "text", text: "محمد" }, { type: "text", text: "Q-2026-001" }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "Q-2026-001/tok" }] },
    ]);
  });
  it("refuses a wrong number of values or a missing link; cleans what Meta refuses", () => {
    expect(() => templateMessage("966550001111", "lcp_receipt", ["a"])).toThrow();
    expect(() => templateMessage("966550001111", "lcp_quote_link", ["a", "b"])).toThrow();
    const m = templateMessage("966550001111", "lcp_maintenance_done", ["محمد\nالثاني", " ", "فلة"]);
    expect(m.template.components[0]).toEqual({ type: "body", parameters: [{ type: "text", text: "محمد الثاني" }, { type: "text", text: "—" }, { type: "text", text: "فلة" }] });
  });
});
