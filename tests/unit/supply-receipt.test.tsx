import { describe, expect, it, vi } from "vitest";
import { deemedAt, sendProblem } from "@/lib/execution";
import { fileNeeds, todayProjects, type FileState } from "@/lib/project-file";
import { clientTemplate } from "@/lib/whatsapp/client-messages";
import { ProjectFile } from "@/components/projects/project-file";
import { PortalView } from "@/components/portal/portal-view";
import { HandoverCertificate } from "@/components/projects/handover-certificate";
import { contractSide, projectSide } from "@/app/dev/preview/project-file-props";
import { supplyContract, supplyPortal, supplyProject } from "@/app/dev/preview/sample-supply";
import { SAMPLE_SUPPLY_VIEW } from "@/app/dev/preview/sample-items";
import { render } from "./helpers/render";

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
    expect(t).not.toContain("ر.س");
    expect(t).not.toContain("ضمان");
    expect(t).not.toContain("وقّع إلكترونياً");
  });
});
