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
      "lc_survey_booked", "lc_request_declined", "lc_quote_link", "lc_quote_pending", "lc_contract_link", "lc_contract_reminder", "lc_project_link",
      "lc_payment_due", "lc_payment_overdue", "lc_credit_due", "lc_refund_paid", "lc_stage_received", "lc_handover_done", "lc_warranty_ending", "lc_maintenance_update", "lc_receipt", "lc_transfer_rejected", "lc_stage_done", "lc_stage_update", "lc_stage_final", "lc_measurement",
      "lc_addendum", "lc_maintenance_received", "lc_maintenance_done", "lc_maintenance_closed", "lc_maintenance_declined", "lc_partner_account",
      "lc_partner_paid", "lc_sub_account", "lc_sub_paid", "lc_system_alert", "lc_partner_reward_due", "lc_sub_agreement", "lc_salary_paid", "lc_document_expiry",
    ]) expect(WA_TEMPLATE_NAMES).toContain(n);
  });
});

describe("templateMessage", () => {
  it("fills the body in order and the button with the link", () => {
    const m = templateMessage("+966 55 000 1111", "lc_quote_link", ["محمد", "Q-2026-001"], "Q-2026-001/tok");
    expect(m.to).toBe("966550001111");
    expect(m.template.components).toEqual([
      { type: "body", parameters: [{ type: "text", text: "محمد" }, { type: "text", text: "Q-2026-001" }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "Q-2026-001/tok" }] },
    ]);
  });
  it("refuses a wrong number of values or a missing link; cleans what Meta refuses", () => {
    expect(() => templateMessage("966550001111", "lc_receipt", ["a"])).toThrow();
    expect(() => templateMessage("966550001111", "lc_quote_link", ["a", "b"])).toThrow();
    const m = templateMessage("966550001111", "lc_maintenance_done", ["محمد\nالثاني", " "]);
    expect(m.template.components[0]).toEqual({ type: "body", parameters: [{ type: "text", text: "محمد الثاني" }, { type: "text", text: "—" }] });
  });
});
