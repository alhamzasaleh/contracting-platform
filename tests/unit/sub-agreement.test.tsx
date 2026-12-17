import { describe, expect, it, vi } from "vitest";
import { SubAgreementDocument } from "@/components/subcontractors/agreement-document";
import { AgreementPortalLine, SubAgreementPortalView } from "@/components/subcontractors/agreement-portal";
import { AgreementSignLine } from "@/components/subcontractors/agreement-sign";
import { SubPortalView } from "@/components/subcontractors/sub-portal";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SAMPLE_AGREEMENT_CAMERAS, SAMPLE_AGREEMENT_GYPSUM, SAMPLE_AGREEMENT_ORDER_VAT, SAMPLE_AGREEMENT_PAINT, SAMPLE_AGREEMENT_PER_M2_VAT, sampleAgreementPage } from "@/app/dev/preview/sample-sub-agreement";
import { SAMPLE_SUBS, SAMPLE_SUB_PAGE, SAMPLE_SUB_PAGE_STAGES } from "@/app/dev/preview/sample-subs";
import { agreementError, endsAfterDelivery, payWarning, signState, SUB_AGREEMENT_CUTOFF, SUB_AGREEMENT_RE, termChanges, type AgreementVersion } from "@/lib/subcontractors/agreement";
import { subListRows } from "@/lib/subcontractors/list";
import { STAFF_DOCS } from "@/lib/pdf-docs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** Piece 5ب (Abdulaziz's sheet, Dec 2026): the subcontractor's agreement as a document he signs on his page. */
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1;
// amounts are glued with joiners and isolated (format.ts): read the text as a person does
const read = (html: string) => html.replace(/[\u2060\u200e\u200f\u2066-\u2069]/g, "").replace(/<[^>]+>/g, "");
const v = (x: Partial<AgreementVersion> & { version: number; status: AgreementVersion["status"] }): AgreementVersion => ({
  sent_at: "2026-12-20T10:00:00Z", signed_at: null, signed_name: null, user_agent: null, remark: null, remark_at: null, withdrawn_reason: null, ...x,
});

describe("the rules", () => {
  it("its state: waiting (or his remark) first, then edited before / after he signed, then signed or changed", () => {
    expect(signState([]).state).toBe("unsigned");
    expect(signState([v({ version: 1, status: "sent" })]).state).toBe("sent");
    expect(signState([v({ version: 1, status: "sent", remark: "المساحة أكثر من 400" })]).state).toBe("remark");
    expect(signState([v({ version: 1, status: "withdrawn", withdrawn_reason: "edited" })]).state).toBe("edited");
    expect(signState([v({ version: 1, status: "signed", signed_at: "2026-12-20T12:00:00Z" })]).state).toBe("signed");
    expect(signState([v({ version: 1, status: "signed" })], [{ field: "rate", from: 12, to: 13 }]).state).toBe("changed");
    // a new version sent after he signed waits for him; the signed one stays his last signature
    const s = signState([v({ version: 1, status: "signed" }), v({ version: 2, status: "sent" })]);
    expect(s.state).toBe("sent");
    expect(s.signed?.version).toBe(1);
    // withdrawn by staff (not an edit) after he signed: his signature stands
    expect(signState([v({ version: 1, status: "signed" }), v({ version: 2, status: "withdrawn", withdrawn_reason: "staff" })]).state).toBe("signed");
  });

  it("what changed after he signed: only the terms staff edited whose value differs (12.00 and 12 are the same price)", () => {
    const signed = { rate: 12, quantity_m2: 400, scope: "أسقف" };
    expect(termChanges({ rate: 13, quantity_m2: 400, scope: "أسقف" }, signed, ["rate", "quantity_m2"])).toEqual([{ field: "rate", from: 12, to: 13 }]);
    expect(termChanges({ rate: "12.00", quantity_m2: 400 }, signed, ["rate"])).toEqual([]);
    // the measurement sheet changed the area by itself: not an edit (ق6), so not said
    expect(termChanges({ rate: 12, quantity_m2: 385 }, signed, [])).toEqual([]);
    expect(termChanges({ rate: 13 }, null, ["rate"])).toEqual([]);
  });

  it("paying before he signed warns (never blocks): sent and unsigned, or made after the piece and never sent; older ones never sent say nothing", () => {
    expect(payWarning({ created_at: "2026-12-01T10:00:00Z" }, [v({ version: 1, status: "sent", sent_at: "2026-12-18T10:00:00Z" })])).toEqual({ kind: "unsigned", sentAt: "2026-12-18T10:00:00Z" });
    expect(payWarning({ created_at: SUB_AGREEMENT_CUTOFF }, [])).toEqual({ kind: "unsent" });
    expect(payWarning({ created_at: "2026-12-01T10:00:00Z" }, [])).toBe(null);
    expect(payWarning({ created_at: "2026-12-20T10:00:00Z" }, [v({ version: 1, status: "signed" })])).toBe(null);
    // an extra-work order he accepted on his page (piece 4ز): his acceptance is his consent, nothing to warn
    expect(payWarning({ created_at: "2026-12-20T10:00:00Z", from_order: "2026-12-20T10:00:00Z" }, [])).toBe(null);
    // edited after he signed: he is paid on what he signed, no warning
    expect(payWarning({ created_at: "2026-12-20T10:00:00Z" }, [v({ version: 1, status: "signed" }), v({ version: 2, status: "withdrawn", withdrawn_reason: "edited" })])).toBe(null);
  });

  it("his end after the project's delivery is warned (the day itself is fine); no delivery known says nothing", () => {
    expect(endsAfterDelivery("2026-12-20", "2026-12-18")).toBe(true);
    expect(endsAfterDelivery("2026-12-18", "2026-12-18")).toBe(false);
    expect(endsAfterDelivery("2026-12-17", "2026-12-18")).toBe(false);
    expect(endsAfterDelivery("2026-12-20", null)).toBe(false);
    expect(endsAfterDelivery("", "2026-12-18")).toBe(false);
  });

  it("the database's refusals have their own words", () => {
    expect(agreementError("agreement changed")).toBe("subAgreementChanged");
    expect(agreementError("id required")).toBe("subAgreementId");
    expect(agreementError("project not signed")).toBe("agreementProjectNotSigned");
    expect(agreementError("vat question open")).toBe("agreementVatOpen");
    expect(agreementError("no link")).toBe("agreementNoLink");
    expect(agreementError("anything else")).toBe("error");
  });

  it("its number and its PDF", () => {
    expect(SUB_AGREEMENT_RE.test("SA-2026-001")).toBe(true);
    expect(SUB_AGREEMENT_RE.test("SP-2026-001")).toBe(false);
    expect(STAFF_DOCS.test("sub-agreements/SA-2026-001")).toBe(true);
  });
});

describe("the document", () => {
  it("(أ) per m², not registered: price, estimated quantity and value, VAT only if he registers later, weekly on Thursday, the warranty", () => {
    const html = read(render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_GYPSUM} version={null} />));
    expect(html).toContain("اتفاقية مقاولة من الباطن");
    expect(html).toContain("مسودة");
    // a draft never says it waits for his signature
    expect(html).not.toContain("بانتظار توقيع الطرف الثاني");
    expect(html).toMatch(/السعر 15\.00[\s\S]*للمتر المربع، والكمية التقديرية 400 م²، والقيمة التقديرية 6,000\.00/);
    expect(html).toContain("الطرف الثاني غير مسجّل في ضريبة القيمة المضافة");
    expect(html).toContain("وتُضاف إلى السعر");
    expect(html).toContain("كل يوم خميس");
    expect(html).toContain("ولا يُحتجز أي جزء من مستحقاته");
    expect(html).toContain("6 أشهر تبدأ من التسليم النهائي");
    expect(html).toContain("المواد على الطرف الأول");
    // numbered as they stand: the warranty is 6
    expect(html).toContain("6. الضمان والإصلاح");
    expect(html).toContain("7. الإنهاء");
  });

  it("(ب) a registered subcontractor's price including VAT, by the order's stages: its split and the payments table", () => {
    const raw = render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_CAMERAS} version={{ version: 1, status: "sent", sent_at: "2026-12-15T10:00:00Z", signed_at: null, signed_name: null, signature: null, id_number: null }} />);
    const html = read(raw);
    expect(html).toMatch(/مبلغ مقطوع 5,550\.00/);
    expect(html).toMatch(/السعر شامل ضريبة القيمة المضافة 15%: 4,826\.09[\s\S]*قبل الضريبة، و723\.91[\s\S]*ضريبة/);
    expect(count(raw, "agreement-dues")).toBe(1);
    expect(html).toContain("عند استلام العميل مرحلة");
    expect(html).toContain("إذا حُذفت مرحلة من مراحل المشروع");
    expect(html).toContain("إذا ألغى العميل الطلب تتوقف الاتفاقية");
    expect(count(raw, "agreement-awaiting")).toBe(1);
    expect(html).toContain("المواد على الطرف الثاني");
  });

  it("a project without a warranty never mentions it (Saleh's rule), and the clauses after it renumber", () => {
    const html = render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_PAINT} version={null} />);
    expect(html).not.toContain("ضمان");
    expect(html).not.toContain("مستحقاته بعد اعتمادها");
    expect(html).toContain("6. الإنهاء");
  });

  it("signed: his name, his signature and the time; his ID only when he had no unified number", () => {
    const signed = { version: 1, status: "signed" as const, sent_at: "2026-12-15T10:00:00Z", signed_at: "2026-12-15T17:40:00Z", signed_name: "خالد سعد القحطاني", signature: "data:image/png;base64,AAAA", id_number: "1023456789" };
    const html = render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_GYPSUM} version={signed} />);
    expect(html).toContain("خالد سعد القحطاني");
    expect(count(html, "agreement-signature")).toBe(1);
    expect(count(html, "agreement-id")).toBe(1);
    expect(count(html, "agreement-awaiting")).toBe(0);
    // a unified number on file: no ID printed
    expect(count(render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_PAINT} version={signed} />), "agreement-id")).toBe(0);
  });

  it("the English copy carries the same clauses", () => {
    const html = render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_GYPSUM} version={null} />, "en");
    expect(html).toContain("Subcontract agreement");
    expect(html).toContain("every Thursday");
    expect(html).toContain("6 months");
  });
});

describe("Abdulaziz's figures", () => {
  it("an items order whose subcontractor adds his VAT: 5,550 + 832.50 = 6,382.50, paid 3,191.25 / 2,553.00 / 638.25", () => {
    const html = read(render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_ORDER_VAT} version={null} />));
    expect(html).toContain("6,382.50");
    expect(html).toContain("5,550.00");
    expect(html).toContain("832.50");
    for (const a of ["3,191.25", "2,553.00", "638.25"]) expect(html).toContain(a);
  });

  it("per m² before VAT: 135.85 m² × 12.50 = 1,698.13, his VAT 254.72, 1,952.85 in all; no warranty, never named", () => {
    const html = read(render(<SubAgreementDocument terms={SAMPLE_AGREEMENT_PER_M2_VAT} version={null} />));
    expect(html).toContain("1,698.13");
    expect(html).toContain("254.72");
    expect(html).toContain("1,952.85");
    expect(html).not.toContain("ضمان");
  });
});

describe("a registered subcontractor per m² with no quantity yet (Abdulaziz's match, ق7)", () => {
  it("the VAT sentence stays, without amounts: added to the price, or included in it", () => {
    const noQty = { ...SAMPLE_AGREEMENT_PER_M2_VAT, quantity_m2: null, value: null };
    const added = read(render(<SubAgreementDocument terms={noQty} version={null} />));
    expect(added).toContain("يُضاف إلى السعر ضريبة القيمة المضافة 15%");
    const included = read(render(<SubAgreementDocument terms={{ ...noQty, price_includes_vat: true }} version={null} />));
    expect(included).toContain("السعر شامل ضريبة القيمة المضافة 15%");
    expect(read(render(<SubAgreementDocument terms={noQty} version={null} />, "en"))).toContain("VAT at 15% is added to the price");
  });
});

describe("his page", () => {
  it("an agreement waiting for him: its number, «راجع الاتفاقية ووقّعها» as the clay button, and no warranty line yet", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE} logoUrl={null} token="previewtoken0001" />);
    expect(count(html, "agreement-portal-sent")).toBe(1);
    expect(html).toContain("SA-2026-001");
    expect(html).toContain("/s/SC-2026-001/previewtoken0001/agreement/SA-2026-001");
    expect(count(html, "sub-warranty")).toBe(0);
  });

  it("signed: «وقّعت الاتفاقية», and his warranty line comes back with the months he signed", () => {
    const html = render(<SubPortalView data={SAMPLE_SUB_PAGE_STAGES} logoUrl={null} token="previewtoken0001" />);
    expect(count(html, "agreement-portal-signed")).toBe(1);
    expect(count(html, "sub-warranty")).toBe(1);
    expect(html).toContain("12");
  });

  it("never sent: nothing (he never sees a draft); his remark: said, the button not clay", () => {
    expect(render(<AgreementPortalLine number="SA-2026-009" sign={null} base="/s/x/y" primary />)).toBe("");
    const html = render(<AgreementPortalLine number="SA-2026-009" sign={{ status: "sent", version: 1, sent_at: "2026-12-15T10:00:00Z", signed_at: null, signed_name: null, remarked: true }} base="/s/x/y" primary />);
    expect(html).toContain("أرسلت ملاحظتك");
  });

  it("the agreement page: the whole text, then the signature form; his ID asked only when needed; signed = his copy with what changed after", () => {
    // SA-2026-001 as it stands: his remark said in its own words, his ID asked (no unified number, never given)
    const sent = render(<SubAgreementPortalView number="SC-2026-001" token="previewtoken0001" agreement="SA-2026-001" doc={sampleAgreementPage("sent")} logoUrl={null} />);
    expect(count(sent, "agreement-sign-form")).toBe(1);
    expect(sent.indexOf('data-testid="sub-agreement"')).toBeLessThan(sent.indexOf('data-testid="agreement-sign-form"'));
    expect(sent).toContain("رقم هويتك أو إقامتك");
    expect(count(sent, "agreement-remark-sent")).toBe(1);
    expect(read(sent)).toContain("«المساحة أكثر من 400 م²، الصالة ما انحسبت»");
    expect(read(sent)).toContain("والاتفاقية تبقى بانتظار توقيعك");
    expect(count(sent, "agreement-remark-open")).toBe(0);
    // a unified number on file: no ID asked
    expect(render(<SubAgreementPortalView number="SC-2026-005" token="t" agreement="SA-2026-005" doc={sampleAgreementPage("nowarranty")} logoUrl={null} />)).not.toContain("رقم هويتك");
    const signed = render(<SubAgreementPortalView number="SC-2026-003" token="t" agreement="SA-2026-003" doc={sampleAgreementPage("signed")} logoUrl={null} />);
    expect(read(signed)).toContain("النهاية");
    expect(count(signed, "agreement-changed-list")).toBe(1);
    expect(count(signed, "agreement-sign-form")).toBe(0);
    expect(count(signed, "agreement-signed-banner")).toBe(1);
    expect(signed).toContain("فهد العتيبي");
  });

  it("a phone reads the text at its own size (no scaled sheet), the sheet from sm and on paper (Sara ح1)", () => {
    const html = render(<SubAgreementPortalView number="SC-2026-001" token="t" agreement="SA-2026-001" doc={sampleAgreementPage("fresh")} logoUrl={null} />);
    expect(count(html, "sub-agreement-text")).toBe(1);
    expect(count(html, "sub-agreement")).toBe(1);
    expect(html).toMatch(/class="sm:hidden print:hidden"><article[^>]*data-testid="sub-agreement-text"/);
    // the drawn signature isn't a signature until the button is pressed (Sara ح2)
    expect(html).not.toContain("تم التوقيع");
  });

  it("his ID given on an earlier signature is written into his copy", () => {
    const doc = { ...sampleAgreementPage("signed"), terms: SAMPLE_AGREEMENT_GYPSUM, id_number: "1023456789" };
    const html = render(<SubAgreementPortalView number="SC-2026-001" token="t" agreement="SA-2026-001" doc={doc} logoUrl={null} />);
    expect(count(html, "agreement-id")).toBe(2);
    expect(read(html)).toContain("1023456789");
  });
});

describe("staff", () => {
  it("the card tells the same story as his page and the print: SA-001 his remark, SA-002 a draft, SA-003 signed then changed", () => {
    const html = render(<SubcontractorsView data={SAMPLE_SUBS} />);
    expect(count(html, "agreement-remark")).toBe(1);
    expect(read(html)).toContain("«المساحة أكثر من 400 م²، الصالة ما انحسبت»");
    expect(count(html, "agreement-waiting")).toBe(1);
    expect(count(html, "agreement-signed")).toBe(1);
    expect(html).toContain("فهد العتيبي");
    expect(count(html, "agreement-changed")).toBe(1);
  });

  it("the draft can't go while its VAT basis is open: said, the button disabled (Sara م10)", () => {
    const acts = { send: async () => ({ ok: true as const, data: { version: 1 } }), withdraw: async () => ({ ok: true as const }) };
    const html = render(<AgreementSignLine g={SAMPLE_SUBS.agreements[1]} canManage hasLink actions={acts} />);
    expect(count(html, "agreement-vat-open")).toBe(1);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="agreement-send"/);
  });

  it("the list: his remark needs action; nothing waits only for a signature in the sample", () => {
    const rows = subListRows(SAMPLE_SUBS, "2026-12-16");
    expect(rows.find((r) => r.number === "SC-2026-001")?.agreementRemark).toBe("SA-2026-001");
    expect(rows.find((r) => r.number === "SC-2026-003")?.unsigned).toBe(null);
    expect(rows.find((r) => r.number === "SC-2026-003")?.agreementRemark).toBe(null);
  });

  it("a signed agreement paid by the order's stages: its dates / materials change from its line (no edit dialog) and go back for signature (Sara م2)", () => {
    const acts = { send: async () => ({ ok: true as const, data: { version: 1 } }), withdraw: async () => ({ ok: true as const }) };
    const g3 = { ...SAMPLE_SUBS.agreements[2], changed: [] };
    const html = render(<AgreementSignLine g={g3} canManage hasLink actions={acts} />);
    expect(html).toContain("تعديل المدة أو المواد");
    // a signed one by the week keeps its edit dialog: no such button
    const g1 = { ...SAMPLE_SUBS.agreements[0], versions: [v({ version: 1, status: "signed", signed_at: "2026-12-15T12:00:00Z" })] };
    expect(render(<AgreementSignLine g={g1} canManage hasLink actions={acts} />)).not.toContain("تعديل المدة أو المواد");
  });

  it("his remark: reply on WhatsApp or call him; waiting: «أرسل من واتسابي»", () => {
    const acts = { send: async () => ({ ok: true as const, data: { version: 1 } }), withdraw: async () => ({ ok: true as const }) };
    const g1 = SAMPLE_SUBS.agreements[0];
    const html = render(<AgreementSignLine g={g1} canManage hasLink actions={acts} sub={{ name: "مؤسسة الإتقان للجبس", phone: "966551112222" }} project="شركة البناء المتقن" />);
    expect(count(html, "agreement-remark-contact")).toBe(1);
    expect(html).toContain("tel:0551112222");
    const waiting = { ...g1, versions: [v({ version: 1, status: "sent" })] };
    expect(render(<AgreementSignLine g={waiting} canManage hasLink actions={acts} sub={{ name: "مؤسسة الإتقان للجبس", phone: "966551112222" }} project="شركة البناء المتقن" />)).toContain("wa.me");
  });

  it("the sign line without a live link: «إرسال للتوقيع» disabled with the reason", () => {
    const g = { ...SAMPLE_SUBS.agreements[2], versions: [] };
    const html = render(<AgreementSignLine g={g} canManage hasLink={false} actions={{ send: async () => ({ ok: true }), withdraw: async () => ({ ok: true }) }} />);
    expect(count(html, "agreement-no-link")).toBe(1);
  });
});
