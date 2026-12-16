import { describe, expect, it } from "vitest";
import { clientTemplate, paydayPassed, waPartnerProject, waProject, waDay, waMoney, waMoment, waMonth, waPaymentLine, waVisit } from "@/lib/whatsapp/client-messages";
import { WA_TEMPLATES, renderTemplate } from "@/lib/whatsapp/templates";

/** Every kind the database queues becomes its approved template with the right number of values. */
const KINDS: [string, Record<string, unknown>][] = [
  ["receipt", { number: "RV-2026-001", amount: 400, label: "الأولى", contract: "C-2026-001" }],
  ["receipt", { number: "RV-2026-002", amount: 300, label: "AD-2026-001 — سقف المجلس", contract: "C-2026-001" }],
  ["payment_request", { addendum: "AD-2026-001", title: "سقف المجلس", amount: 300, contract: "C-2026-001" }],
  ["payment_late", { addendum: "AD-2026-001", title: "سقف المجلس", amount: 300, contract: "C-2026-001", days: 9 }],
  ["maintenance_done", { number: "MR-2026-001" }],
  ["maintenance_received", { number: "MR-2026-001" }],
  ["maintenance_closed", { number: "MR-2026-001" }],
  ["maintenance_rejected", { number: "MR-2026-001" }],
  ["payment_request", { label: "الثانية", due_event: "board_closing", amount: 200, contract: "C-2026-001" }],
  ["payment_late", { label: "الثانية", due_event: "board_closing", amount: 200, contract: "C-2026-001", days: 8 }],
  ["transfer_rejected", { amount: 200, contract: "C-2026-001", reason: "ما وصل" }],
  ["stage_done", { stage: "تقفيل الألواح", contract: "C-2026-001", deemed_at: "2026-12-06T12:00:00Z", accepted_at: "2026-12-02T10:00:00Z" }],
  ["stage_update", { stage: "توريد المواد", contract: "C-2026-001" }],
  ["stage_final", { stage: "التسليم", contract: "C-2026-001" }],
  ["measurement", { number: "MS-2026-001", contract: "C-2026-001" }],
  ["addendum", { number: "AD-2026-001", title: "سقف", amount: 4500 }],
  ["survey_booked", { date: "2026-12-06", time: "10:00:00" }],
  ["request_declined", {}],
  ["partner_paid", { amount: 1500, contract: "C-2026-001", voucher: "PV-2026-001" }],
  ["sub_paid", { amount: 8000, project: "C-2026-001", voucher: "SP-2026-001" }],
  ["sub_refund", { amount: 300, project: "C-2026-001" }],
  ["maintenance_update", { number: "MR-2026-001", reply: "الفني بيمرّك الثلاثاء" }],
  ["stage_received", { stage: "تقفيل الألواح", contract: "C-2026-001" }],
  ["handover_done", { contract: "C-2026-001", warranty_end: "2027-06-06" }],
  ["warranty_ending", { contract: "C-2026-001", warranty_end: "2027-06-06" }],
  ["credit_due", { number: "MS-2026-001", contract: "C-2026-001", amount: 350 }],
  ["refund_paid", { contract: "C-2026-001", amount: 350 }],
  ["quote_pending", { number: "Q-2026-001" }],
  ["contract_pending", { contract: "C-2026-001" }],
  ["partner_reward_due", { amount: 1500, contract: "C-2026-001" }],
  ["sub_agreement", { project: "C-2026-001" }],
  ["sub_due", { amount: 2553, event: "stage", stage: "التركيب", payday: "2026-12-24", project: "C-2026-001" }],
  ["sub_warranty", { project: "C-2026-001", body: "تشققات في دهان سقف المجلس" }],
  ["salary_paid", { month: "2026-11-01", amount: 4200 }],
  ["document_expiry", { doc: "id", expires: "2026-12-30" }],
];

describe("clientTemplate", () => {
  for (const [kind, params] of KINDS) {
    it(kind, () => {
      const t = clientTemplate(kind, { name: "محمد", ...params });
      expect(t).not.toBeNull();
      expect(t!.values).toHaveLength(WA_TEMPLATES[t!.name].examples.length);
      expect(t!.values[0]).toBe("محمد");
      expect(t!.values.every((v) => v.trim().length > 0)).toBe(true);
    });
  }
  it("the final handover without a warranty uses the template that names none", () => {
    const t = clientTemplate("handover_done", { name: "محمد", contract: "C-2026-001", warranty_end: null })!;
    expect(t.name).toBe("lcp_handover_final");
    expect(t.values).toEqual(["محمد", "C-2026-001"]);
    expect(WA_TEMPLATES.lcp_handover_final.body).not.toContain("ضمان");
    expect(WA_TEMPLATES.lcp_project_follow.body).not.toContain("ضمان");
    expect(clientTemplate("handover_done", { name: "محمد", contract: "C-2026-001", warranty_end: "2027-06-06" })!.name).toBe("lcp_handover_done");
    expect(clientTemplate("handover_done", { name: "محمد", contract: "C-2026-001", project_title: "كاميرات فيلا الملقا", warranty_end: null })!.values).toEqual(["محمد", "كاميرات فيلا الملقا"]);
  });
  it("an unknown kind sends nothing", () => expect(clientTemplate("nope", {})).toBeNull());
  // owner, Dec 2026: «they don't know our numbering» — the project's name, never C- / Q- / MS- / AD-
  it("names the project, never our project / quote / sheet / addendum numbers", () => {
    const project = { project_title: "مجلس السهلي", project_service: "interior", project_client: "سعد السهلي" };
    for (const [kind, params] of KINDS) {
      const t = clientTemplate(kind, { name: "محمد", ...params, ...project })!;
      const text = t.values.join(" | ");
      expect(text, kind).not.toMatch(/\b(C|Q|MS|AD|MK|SC)-\d{4}-\d+/);
      if (/contract|project|number/.test(Object.keys(params).join()) && !["survey_booked", "salary_paid", "document_expiry"].includes(kind)) expect(text, kind).toContain("مجلس السهلي");
    }
  });
  it("partners and subcontractors see the client with the project", () => {
    expect(clientTemplate("sub_paid", { name: "أبو فهد", amount: 10, project: "C-2026-001", voucher: "SP-2026-001", project_title: "مجلس السهلي", project_client: "سعد السهلي" })!.values[2]).toBe("سعد السهلي · مجلس السهلي");
    expect(waPartnerProject({ project_client: "سعد", project_service: "gypsum" })).toBe("سعد · جبس بورد");
  });
  it("without a name: the work, and the number only when nothing was read", () => {
    expect(waProject({ project_service: "interior", contract: "C-2026-001" })).toBe("دهانات داخلية");
    expect(waProject({ contract: "C-2026-001" })).toBe("C-2026-001");
    expect(waProject({})).toBe("—");
  });
  it("a missing name still greets", () => expect(clientTemplate("request_declined", {})!.values[0]).toBe("عميلنا"));
});

describe("values read well", () => {
  it("money, payment lines, deadlines and visits", () => {
    expect(waMoney(12000)).toBe("12,000.00 ر.س");
    expect(waPaymentLine({ label: "الثانية", due_event: "board_closing" })).toBe("الثانية · عند استلام مرحلة تقفيل ألواح الجبس");
    expect(waPaymentLine({ label: "عند توقيع العقد", due_event: "signing" })).toBe("عند توقيع العقد");
    expect(waPaymentLine({ label: "بعد الأبواب", due_event: "custom" })).toBe("بعد الأبواب");
    expect(waPaymentLine({ addendum: "AD-2026-001", title: "سقف" })).toBe("ملحق الأعمال الإضافية «سقف»");
    expect(waPaymentLine({ pay_kind: "measurement", label: "x" })).toBe("تسوية الأمتار");
    expect(waMoment("2026-12-06T12:00:00Z")).toMatch(/الأحد،? 6 ديسمبر الساعة 3:00/);
    expect(waVisit("2026-12-06", "10:00:00")).toMatch(/^يوم الأحد،? 6 ديسمبر الساعة 10:00/);
    expect(waVisit("2026-12-06", null)).toMatch(/^يوم الأحد،? 6 ديسمبر$/);
    expect(waDay("2027-06-06")).toMatch(/^الأحد،? 6 يونيو 2027$/);
    expect(waMonth("2026-11-01")).toBe("نوفمبر 2026");
    expect(clientTemplate("document_expiry", { doc: "passport", expires: "2026-12-30" })!.values[1]).toBe("جواز السفر");
    // the period follows the contract: 3 days before the change, else two working days
    expect(clientTemplate("stage_done", { accepted_at: "2026-11-01T00:00:00Z", deemed_at: "2026-12-06T12:00:00Z" })!.values[3]).toBe("3 أيام");
    expect(clientTemplate("stage_done", { accepted_at: "2026-12-05T00:00:00Z", deemed_at: "2026-12-06T12:00:00Z" })!.values[3]).toBe("يومي عمل");
  });
});

describe("the owner's ready WhatsApp texts name the project", () => {
  it("no text to a client, partner or subcontractor carries our contract / quote / sheet / addendum number", async () => {
    const { waProjectName } = await import("@/lib/project-label");
    for (const lang of ["ar", "en"] as const) {
      const m = (await import(`../../messages/${lang}.json`)).default as Record<string, Record<string, string>>;
      const texts = { ...m.wa, partner: m.marketers.waPaid, sub: m.subs.waPaid };
      for (const [k, v] of Object.entries(texts)) expect(v, `${lang}.${k}`).not.toMatch(/\{contract\}/);
      for (const k of ["payRequest", "payLate", "receipt", "invoice", "stage", "stageFinal", "stageUpdate", "general", "quoteSameLink", "contractSameLink", "projectSameLink", "measurement", "transferRejected", "addendum"])
        expect(m.wa[k], `${lang}.${k}`).toContain("{project}");
      for (const k of ["measurement", "addendum", "quoteSameLink"]) expect(m.wa[k], `${lang}.${k}`).not.toContain("{number}");
    }
    expect(waProjectName(" مجلس السهلي ", "C-2026-001")).toBe("مجلس السهلي");
    expect(waProjectName(null, "C-2026-001")).toContain("C-2026-001");
  });
});

describe("the contract's link template (no warranty → names none)", async () => {
  const { contractLinkTemplate } = await import("@/lib/portal-flow");
  it("picks by status and warranty", () => {
    expect(contractLinkTemplate("sent", 6)).toBe("lcp_contract_link");
    expect(contractLinkTemplate("accepted", 6)).toBe("lcp_project_page");
    expect(contractLinkTemplate("accepted", 0)).toBe("lcp_project_follow");
    expect(contractLinkTemplate("accepted", null)).toBe("lcp_project_follow");
  });
});

describe("a supply-and-install contract's payment messages use its own wording", () => {
  it("«عند الموافقة على العرض», never «توقيع العقد»", () => {
    const t = clientTemplate("payment_request", { name: "محمد", label: "الأولى", due_event: "signing", project_service: "items", amount: 100 })!;
    expect(t.values[1]).toContain("عند الموافقة على العرض");
    expect(t.values[1]).not.toContain("توقيع العقد");
    expect(clientTemplate("payment_late", { name: "محمد", label: "الثانية", due_event: "material_supply", project_service: "items", amount: 100, days: 7 })!.values[1]).toContain("عند توريد الأجهزة");
    expect(clientTemplate("payment_request", { name: "محمد", label: "الأولى", due_event: "signing", project_service: "interior", amount: 100 })!.values[1]).toContain("توقيع العقد");
  });
});

// piece 4و (Abdulaziz's sheet, criteria 1, 2, 6, 7): «استحقت لك دفعة» to the subcontractor
describe("the subcontractor's «a payment fell due»", () => {
  const project = { project: "C-2026-004", project_title: "فلة حي النرجس", project_client: "خالد العتيبي" };
  it("a stage's payment: amount, client · project, after which stage, its payday", () => {
    const t = clientTemplate("sub_due", { name: "شركة الأمان", amount: 2553, event: "stage", stage: "التركيب", payday: "2026-12-24", ...project })!;
    expect(t.name).toBe("lcp_sub_due");
    expect(t.values).toEqual(["شركة الأمان", "2,553.00 ر.س", "خالد العتيبي · فلة حي النرجس", "بعد استلام العميل مرحلة «التركيب»", "يوم الخميس 24 ديسمبر"]);
  });
  it("the advance", () => {
    const t = clientTemplate("sub_due", { name: "شركة الأمان", amount: 3191.25, event: "signing", stage: null, payday: "2026-12-03", ...project })!;
    expect(t.values.slice(1)).toEqual(["3,191.25 ر.س", "خالد العتيبي · فلة حي النرجس", "عن مقدّم الاتفاقية", "يوم الخميس 3 ديسمبر"]);
  });
  it("never our numbers nor «الدفعة n» in what he reads", () => {
    const t = clientTemplate("sub_due", { name: "شركة الأمان", amount: 2553, event: "stage", stage: "التركيب", payday: "2026-12-24", seq: 2, ...project })!;
    const text = renderTemplate(t.name, t.values);
    expect(text).not.toMatch(/\b(SC|C|Q)-20\d\d/);
    expect(text).not.toContain("الدفعة 2");
    expect(text).toContain("وموعد صرفه يوم الخميس 24 ديسمبر");
    // an amount, never «دفعة»: an advance may already cover part of that payment (Sara)
    expect(text).toContain("استحق لك مبلغ 2,553.00 ر.س");
    expect(text).not.toContain("صفحتك");
  });
  it("its payday passed while it waited for the sending hours: dropped (criterion 7)", () => {
    // Friday 25 Dec 2026, 08:00 Riyadh
    const fri = new Date("2026-12-25T05:00:00Z");
    expect(paydayPassed({ payday: "2026-12-24" }, fri)).toBe(true);
    expect(paydayPassed({ payday: "2026-12-25" }, fri)).toBe(false);
    expect(paydayPassed({ payday: "2026-12-31" }, fri)).toBe(false);
    // Thursday 24 at 07:00 Riyadh: its own day still counts
    expect(paydayPassed({ payday: "2026-12-24" }, new Date("2026-12-24T04:00:00Z"))).toBe(false);
    expect(paydayPassed({}, fri)).toBe(true);
  });
});

// piece 4هـ-1: a warranty request forwarded to the subcontractor who did the works
describe("the subcontractor's «a warranty request reached you»", () => {
  it("names the client · project and what is asked, never our numbers or the client's phone", () => {
    const t = clientTemplate("sub_warranty", { name: "شركة الأمان", body: "تشققات في دهان سقف المجلس", project: "C-2026-004", project_title: "فلة حي النرجس", project_client: "خالد العتيبي" })!;
    expect(t.name).toBe("lcp_sub_warranty_nolink");
    expect(t.values).toEqual(["شركة الأمان", "خالد العتيبي · فلة حي النرجس", "تشققات في دهان سقف المجلس"]);
    const text = renderTemplate(t.name, t.values);
    expect(text).not.toMatch(/\b(SC|C|Q|MR)-20\d\d/);
    expect(text).not.toMatch(/9665\d{8}/);
  });
  it("a long request is cut at a word with «…», its own full stop never doubles the template's (Sara, 4هـ-1)", () => {
    const long = "تشققات في دهان سقف المجلس جهة الشباك الشمالي، وتقشر بسيط في زاوية الممر، وبقعة رطوبة تحت النافذة في غرفة النوم الثانية بعد المطر";
    const v = clientTemplate("sub_warranty", { name: "شركة الأمان", body: long, project: "C-2026-004" })!.values[2];
    expect(v.length).toBeLessThanOrEqual(101);
    expect(v.endsWith("…")).toBe(true);
    expect(long.startsWith(v.slice(0, -1).trimEnd())).toBe(true);
    expect(v.slice(0, -1).trimEnd().split(" ").every((w) => long.split(/\s+/).includes(w))).toBe(true);
    expect(clientTemplate("sub_warranty", { name: "x", body: "تشقق في السقف.", project: "C-2026-004" })!.values[2]).toBe("تشقق في السقف");
    expect(renderTemplate("lcp_sub_warranty_nolink", ["x", "y", "z"])).toContain("خلال يومين");
  });
});

// piece 4ح: his messages say until when his page opens, read when sent; none live → never his page
describe("the subcontractor's messages and his page link", () => {
  const P = { name: "أبو فهد", amount: 8000, project: "C-2026-001", voucher: "SP-2026-009", project_title: "فلة حي النرجس", project_client: "خالد العتيبي", body: "فقاعات في دهان سقف الصالة" };
  it("a payment: «صالح حتى» with a live link, nothing about his page without, never the SP number", () => {
    const live = clientTemplate("sub_paid", { ...P, link_until: "2027-03-20" })!;
    expect(live.name).toBe("lcp_sub_paid_until");
    expect(live.values).toEqual(["أبو فهد", waMoney(8000), "خالد العتيبي · فلة حي النرجس", waDay("2027-03-20")]);
    expect(live.values[3]).toContain("20 مارس 2027");
    const none = clientTemplate("sub_paid", P)!;
    expect(none.name).toBe("lcp_sub_paid_nolink");
    expect(renderTemplate(none.name, none.values)).not.toMatch(/صفحت/);
    for (const t of [live, none]) expect(renderTemplate(t.name, t.values)).not.toMatch(/\b(SP|SC|MR)-20\d\d|C-20\d\d/);
  });
  it("money he gave back (piece 5ج-1): «صالح حتى» with a live link, never the SR number", () => {
    const live = clientTemplate("sub_refund", { ...P, amount: 300, link_until: "2027-03-20" })!;
    expect(live.name).toBe("lcp_sub_refund_until");
    expect(live.values).toEqual(["أبو فهد", waMoney(300), "خالد العتيبي · فلة حي النرجس", waDay("2027-03-20")]);
    const none = clientTemplate("sub_refund", { ...P, amount: 300 })!;
    expect(none.name).toBe("lcp_sub_refund_nolink");
    expect(renderTemplate(none.name, none.values)).not.toMatch(/صفحت/);
    for (const t of [live, none]) expect(renderTemplate(t.name, t.values)).not.toMatch(/\b(SR|SP|SC)-20\d\d|C-20\d\d/);
  });
  it("an agreement and a warranty request the same way", () => {
    expect(clientTemplate("sub_agreement", { ...P, link_until: "2027-03-16" })!.name).toBe("lcp_sub_agreement_until");
    expect(clientTemplate("sub_agreement", P)!.name).toBe("lcp_sub_agreement_nolink");
    const w = clientTemplate("sub_warranty", { ...P, link_until: "2027-03-16" })!;
    expect(w.name).toBe("lcp_sub_warranty_until");
    expect(w.values).toEqual(["أبو فهد", "خالد العتيبي · فلة حي النرجس", "فقاعات في دهان سقف الصالة", waDay("2027-03-16")]);
    expect(renderTemplate(clientTemplate("sub_warranty", P)!.name, ["x", "y", "z"])).not.toMatch(/صفحت/);
  });
});
