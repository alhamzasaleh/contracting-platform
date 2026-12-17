import { describe, expect, it, vi } from "vitest";
import { deemedAt, sendProblem } from "@/lib/execution";
import { fileNeeds, todayProjects, type FileState } from "@/lib/project-file";
import { clientTemplate, waPaymentLine } from "@/lib/whatsapp/client-messages";
import { arabicInvoiceTexts, invoiceLine } from "@/lib/invoices";
import ar from "../../messages/ar.json";
import { ProjectFile } from "@/components/projects/project-file";
import { PortalView } from "@/components/portal/portal-view";
import { HandoverCertificate } from "@/components/projects/handover-certificate";
import { contractSide, projectSide } from "@/app/dev/preview/project-file-props";
import { supplyContract, supplyPortal, supplyProject } from "@/app/dev/preview/sample-supply";
import { SAMPLE_SUPPLY_VIEW } from "@/app/dev/preview/sample-items";
import { render } from "./helpers/render";
import { MONEY_TEXT } from "./helpers/money-text";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/projects/C-2026-013", useSearchParams: () => new URLSearchParams() }));

/**
 * «توريد فقط», piece B (Saleh, 17 Dec 2026: «يتم إثبات التسليم والاستلام والدفع»): the delivery goes
 * to the client with a photo; he signs for the items or they are deemed received after two working days.
 */
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const final = { id: "s1", seq: 1, status: "awaiting_client", is_final: true, sent_at: "2026-12-17T08:00:00Z", deemed_at: "2026-12-20T08:00:00Z" };

describe("the rules", () => {
  it("the one stage of a supply-only order is deemed received; an installation's final handover never", () => {
    expect(deemedAt(final, [], undefined, true)).toBe("2026-12-20T08:00:00Z");
    expect(deemedAt(final)).toBeNull();
    // his remark within the period stops it
    expect(deemedAt(final, [{ stage_id: "s1", created_at: "2026-12-17T12:00:00Z", status: "new" }], undefined, true)).toBeNull();
  });

  it("the delivery is sent with a photo, its note optional; a stage report still needs its text", () => {
    const send = { send: "handover" as const, visible: true, note: null, progress: 100, photos: [] as string[] };
    expect(sendProblem(send, true)).toBe("supplyPhotoRequired");
    expect(sendProblem({ ...send, photos: ["o/c/p.jpg"] }, true)).toBeNull();
    expect(sendProblem({ ...send, send: "update", progress: 50, photos: ["o/c/p.jpg"] }, true)).toBe("invalid");
    expect(sendProblem({ ...send, photos: ["o/c/p.jpg"] }, false)).toBe("reportRequired");
    expect(sendProblem({ ...send, note: "تم", photos: [] }, false)).toBeNull();
  });

  it("the project file asks to record the delivery — never a site visit — and follows its receipt", () => {
    const base: FileState = { status: "accepted", handedOver: false, started: true, onSite: true, checkedInToday: false, stageUnderWay: true, can: { execution: true, manageProject: true, contract: true, manageContract: true, money: true, finance: true, costs: true } };
    const keys = (s: FileState) => fileNeeds(s).map((n) => n.key);
    expect(keys({ ...base, supply: true })).toEqual(["recordDelivery"]);
    expect(keys({ ...base, supply: true, started: false })).toEqual(["recordDelivery"]);
    expect(keys({ ...base, supply: true, stageUnderWay: false, stageWithClient: true })).toEqual(["awaitDelivery"]);
    expect(keys(base)).toEqual(["checkIn"]);
  });

  it("«مشاريعي اليوم» leaves supply-only orders out", () => {
    const p = { id: "a", start_date: "2026-12-01", done: false, lastVisit: null };
    expect(todayProjects([p, { ...p, id: "b", supply: true }], "2026-12-17").map((x) => x.id)).toEqual(["a"]);
  });

  it("WhatsApp says the items reached the site, then received or deemed received", () => {
    const base = { name: "عبدالله", project_title: "شبكة فيلا الملقا" };
    expect(clientTemplate("stage_final", { ...base, stage: "التسليم والاستلام", supply: true, deemed_at: final.deemed_at, accepted_at: "2026-12-14T09:10:00Z" })?.name).toBe("lcp_supply_delivered");
    expect(clientTemplate("handover_done", { ...base, supply: true, deemed: false })?.name).toBe("lcp_supply_received");
    expect(clientTemplate("handover_done", { ...base, supply: true, deemed: true })?.name).toBe("lcp_supply_deemed");
    expect(clientTemplate("stage_final", { ...base, stage: "التسليم" })?.name).toBe("lcp_stage_final");
  });
});

describe("«عند الاستلام» wherever the last payment is named (Munira, round 2)", () => {
  const last = { seq: 2, count: 2, label: "الدفعة الأخيرة", due_event: "handover", kind: "schedule", service: "items" };
  it("the invoice (also the official Qoyod one): supply only → on receipt; supply and install → on handover", () => {
    const tx = arabicInvoiceTexts(ar as never);
    expect(invoiceLine({ ...last, supply: true }, tx).line).toContain("عند الاستلام");
    expect(invoiceLine({ ...last, supply: true }, tx).line).not.toContain("التسليم");
    expect(invoiceLine({ ...last }, tx).line).toContain("عند التسليم");
    // the word is the order's: a gypsum contract's handover never changes
    expect(invoiceLine({ ...last, service: "gypsum", supply: true }, tx).line).not.toContain("عند الاستلام");
  });
  it("WhatsApp's payment line follows the contract read when it is sent", () => {
    const p = { label: "الدفعة الأخيرة", due_event: "handover", seq: 2, project_service: "items" };
    expect(waPaymentLine({ ...p, project_supply: true })).toContain("عند الاستلام");
    expect(waPaymentLine(p)).toContain("عند التسليم");
  });
});

describe("the screens", () => {
  it("project file: no check-in, no visits, no schedule; «تسجيل التوريد» is the next step", () => {
    const html = render(<ProjectFile onSite={false} today="2026-12-17" contract={contractSide(supplyContract("waiting"))} project={projectSide(supplyProject("waiting"))} />);
    expect(html).toContain('data-testid="need-recordDelivery"');
    expect(html).not.toContain('data-testid="check-in"');
    expect(html).not.toContain("/schedule?contract=");
    const exec = render(<ProjectFile onSite={false} tab="execution" today="2026-12-17" contract={contractSide(supplyContract("waiting"))} project={projectSide(supplyProject("waiting"))} />);
    expect(exec).not.toContain('data-testid="checkin-card"');
    expect(exec).not.toContain('data-testid="fold-visits"');
    expect(exec).toContain('data-testid="supply-waiting"');
  });

  it("delivered: the deadline is said, received / deemed name how", () => {
    const d = text(render(<ProjectFile onSite={false} tab="execution" today="2026-12-17" contract={contractSide(supplyContract("delivered"))} project={projectSide(supplyProject("delivered"))} />));
    expect(d).toContain("تُعتبر مستلمة في");
    const r = text(render(<ProjectFile onSite={false} tab="execution" today="2026-12-17" contract={contractSide(supplyContract("received"))} project={projectSide(supplyProject("received"))} />));
    expect(r).toContain("استلمها عبدالله المانع");
    const m = text(render(<ProjectFile onSite={false} tab="execution" today="2026-12-17" contract={contractSide(supplyContract("deemed"))} project={projectSide(supplyProject("deemed"))} />));
    expect(m).toContain("اعتُبرت مستلمة");
  });

  it("the client page: the items delivered, sign for them; no %, no «stage»", () => {
    const html = render(<PortalView data={supplyPortal("delivered")} logoUrl={null} number="C-2026-013" token="t" />);
    const t = text(html);
    expect(t).toContain("توريد البنود");
    expect(t).toContain("أوقّع على استلام البنود");
    expect(t).toContain("وصلت البنود لموقعك");
    expect(t).toContain("تُعتبر البنود مستلمة في");
    expect(t).not.toContain("سير العمل");
    expect(html).not.toContain('role="progressbar"');
  });

  it("Sara, round 2: «توريد فقط» everywhere it is named; deemed is never «أكّدها العميل»; the badges", () => {
    const file = render(<ProjectFile onSite={false} today="2026-12-17" contract={contractSide(supplyContract("waiting"))} project={projectSide(supplyProject("waiting"))} />);
    expect(file).toMatch(/data-testid="file-kind"[^>]*>توريد فقط</);
    expect(text(file)).not.toContain("توريد وتركيب");
    const deemed = text(render(<ProjectFile onSite={false} tab="execution" today="2026-12-17" contract={contractSide(supplyContract("deemed"))} project={projectSide(supplyProject("deemed"))} />));
    expect(deemed).not.toContain("أكّدها العميل");
    expect(deemed).not.toContain("استلمها العميل");
    const contract = text(render(<ProjectFile onSite={false} tab="contract" today="2026-12-17" contract={contractSide(supplyContract("received"))} project={projectSide(supplyProject("received"))} />));
    expect(contract).toContain("وصار عقد توريد");
    expect(contract).not.toContain("عقد توريد وتركيب");
  });

  it("Sara, round 2 (م-ب1): a supply file is no execution file — a status, no %, no flow, no stages count, no visits", () => {
    const html = render(<ProjectFile onSite={false} today="2026-12-17" contract={contractSide(supplyContract("delivered"))} project={projectSide(supplyProject("delivered"))} />);
    const t = text(html);
    expect(html).toContain('data-testid="file-supply-status"');
    expect(t).toContain("بانتظار استلام العميل");
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain('data-testid="file-flow-card"');
    expect(t).not.toContain("المراحل المستلمة");
    expect(t).not.toContain("آخر زيارة");
    expect(t).toContain("التوريد والاستلام");
    expect(t).not.toContain(">التنفيذ<");
  });

  it("Sara, round 3 (م-ج2): his remark holds the deadline — the file never names a deemed day then, and says why", () => {
    const html = render(<ProjectFile onSite={false} today="2026-12-17" contract={contractSide(supplyContract("remarked"))} project={projectSide(supplyProject("remarked"))} />);
    const t = text(html);
    expect(t).toContain("المهلة متوقفة لين تحل ملاحظته");
    expect(t).not.toContain("تُعتبر مستلمة");
    const exec = text(render(<ProjectFile onSite={false} tab="execution" today="2026-12-17" contract={contractSide(supplyContract("remarked"))} project={projectSide(supplyProject("remarked"))} />));
    expect(exec).toContain("عنده ملاحظة");
    expect(exec).not.toContain("بانتظار استلام العميل");
  });

  it("no «ر.س..» on the client page's payment line", () => {
    const t = render(<PortalView data={supplyPortal("deemed")} logoUrl={null} number="C-2026-013" token="t" />);
    expect(t).not.toMatch(/ر⁠?\.⁠?س⁠?\.⁠?\./);
  });

  it("the client page: the items listed above his signature; his remark said at the top and inside the delivery", () => {
    const d = render(<PortalView data={supplyPortal("delivered")} logoUrl={null} number="C-2026-013" token="t" />);
    expect(d).toContain('data-testid="supply-items"');
    expect(text(d)).toContain("تأكد إن الكمية وصلت كاملة قبل التوقيع");
    expect(text(d)).toContain("كيبل شبكة Cat6");
    const r = text(render(<PortalView data={supplyPortal("remarked")} logoUrl={null} number="C-2026-013" token="t" />));
    expect(r).toContain("وصلتنا ملاحظتك على البنود");
    expect(r).not.toContain("وصلت البنود لموقعك، راجعها");
    expect(r).toContain("تنتظر ردنا");
  });

  it("the delivery & receipt record lists the items without prices; deemed says so and names no signer", () => {
    const data = {
      org: { name: "مؤسسة لاست كوت", legal_name: null, cr_number: null },
      client: { name: "عبدالله المانع", id_number: null },
      contract: { number: "C-2026-013", service: "items" as const, warranty_months: 0, title: "شبكة فيلا الملقا", accepted_at: "2026-12-14T09:10:00Z" },
      final: { confirmed_at: "2026-12-16T08:00:00Z", confirmed_name: null },
      supply: { items: SAMPLE_SUPPLY_VIEW.items },
    };
    const t = text(render(<HandoverCertificate data={data} />));
    expect(t).toContain("محضر التسليم والاستلام");
    expect(t).toContain("كيبل شبكة Cat6");
    expect(t).toContain("اعتُبرت البنود مستلمة");
    // the client acknowledged nothing: no «يقر العميل», no «مطابقة» (Sara, round 2)
    expect(t).not.toContain("يقر");
    expect(t).not.toContain("مطابقة");
    expect(t).toContain("أُشعر العميل");
    // no amount at all (Munira: «ر.س» alone finds nothing — the formatter joins its dots), nor the item's price / total
    expect(t).not.toMatch(MONEY_TEXT);
    for (const i of SAMPLE_SUPPLY_VIEW.items) {
      expect(i.price).toBeGreaterThan(0);
      expect(t).not.toMatch(new RegExp(`\\b${i.price}\\b`));
      expect(t).not.toMatch(new RegExp(`\\b${i.total.toLocaleString("en-US")}\\b`));
    }
    expect(t).not.toContain("ضمان");
    expect(t).not.toContain("وقّع إلكترونياً");
  });
});
