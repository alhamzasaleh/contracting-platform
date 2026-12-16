import { describe, expect, it, vi } from "vitest";
import { MaintenanceForwards } from "@/components/projects/maintenance-forward";
import { SubMaintenanceSection } from "@/components/subcontractors/sub-maintenance";
import { SAMPLE_SUB_PAGE_MAINTENANCE } from "@/app/dev/preview/sample-subs";
import type { MaintenanceItem } from "@/lib/data/maintenance";
import { answerError, canForward, forwardError } from "@/lib/maintenance-forward";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[⁠‏‎⁦-⁩]/g, "").replace(/ /g, " ").replace(/\s+/g, " ");

/* Piece 4هـ-1 (Abdulaziz's sheet): a client's warranty request sent to the subcontractor who did the works. */
const base: MaintenanceItem = {
  id: "m1", number: "MR-2026-003", contract: "C-2026-002", client: "أبو فهد", client_phone: "966551112233", body: "شق في سقف المجلس.", photos: [], source: "client",
  status: "open", assigned_to: null, covered: true, cost: 0, reply: null, internal_note: null, created_at: "2026-12-15T09:00:00Z", resolved_at: null, client_confirmed_at: null,
  warrantyActive: true, forwardTo: [{ id: "s8", name: "مقاول الجبس", reachable: true, link_live: true }], forwards: [],
};
const fwd = (status: "sent" | "accepted" | "declined" | "done" | "withdrawn", extra = {}) => ({
  id: `f-${status}`, sub_name: "مقاول الجبس", sub_number: "SC-2026-008", body: "شق في سقف المجلس.", status, visit_on: null, decline_reason: null, answered_at: null,
  done_at: null, done_photos: [], withdraw_reason: null, withdrawn_at: null, created_at: "2026-12-15T09:00:00Z", ...extra,
});

describe("when «تحويل للمقاول» is offered", () => {
  it("an open, covered request with the warranty running and a subcontractor on the project", () => {
    expect(canForward(base)).toBe(true);
    expect(canForward({ ...base, status: "in_progress" })).toBe(true);
  });
  it("never once it is resolved / closed / rejected, charged to the client, out of warranty or with nobody to send to", () => {
    for (const status of ["resolved", "closed", "rejected"]) expect(canForward({ ...base, status })).toBe(false);
    expect(canForward({ ...base, covered: false })).toBe(false);
    expect(canForward({ ...base, warrantyActive: false })).toBe(false);
    expect(canForward({ ...base, forwardTo: [] })).toBe(false);
  });
  it("never while it is with a subcontractor (sent, accepted or done), again once he declined or it was taken back", () => {
    for (const s of ["sent", "accepted", "done"] as const) expect(canForward({ ...base, forwards: [fwd(s)] })).toBe(false);
    expect(canForward({ ...base, forwards: [fwd("declined")] })).toBe(true);
    expect(canForward({ ...base, forwards: [fwd("withdrawn")] })).toBe(true);
  });
});

describe("the database's refusals as the screens name them", () => {
  it("staff", () => {
    expect(forwardError("already forwarded")).toBe("forwardAlready");
    expect(forwardError("subcontractor not on this project")).toBe("forwardNotOnProject");
    expect(forwardError("warranty ended")).toBe("forwardWarrantyEnded");
    expect(forwardError("request not covered")).toBe("forwardNotCovered");
    expect(forwardError("request not open")).toBe("forwardNotOpen");
    expect(forwardError("something else")).toBe("error");
  });
  it("the subcontractor", () => {
    expect(answerError("already answered")).toBe("subAnswered");
    expect(answerError("forward not accepted")).toBe("subNotAccepted");
    expect(answerError("visit day before today")).toBe("subVisitPast");
    expect(answerError("forward not found")).toBe("subForwardGone");
  });
});

describe("the request card's history", () => {
  it("each answer in words, his reason and the day he comes", () => {
    const html = render(<MaintenanceForwards r={{ ...base, forwards: [
      fwd("declined", { decline_reason: "مسافر" }),
      fwd("accepted", { visit_on: "2026-12-19" }),
    ] }} canManage />);
    const t = text(html);
    expect(t).toContain("اعتذر مقاول الجبس: مسافر");
    expect(t).toContain("قبله مقاول الجبس، وزيارته يوم");
    expect(t).toContain("سحب التحويل");
    expect(t).not.toContain("تحويل للمقاول");
  });
  it("a viewer who can't manage sees the history only", () => {
    const t = text(render(<MaintenanceForwards r={{ ...base, forwards: [fwd("sent")] }} canManage={false} />));
    expect(t).toContain("حُوّل إلى مقاول الجبس");
    expect(t).not.toContain("سحب التحويل");
  });
  it("nothing at all when nothing was sent and it can't be", () => {
    expect(text(render(<MaintenanceForwards r={{ ...base, covered: false }} canManage />)).trim()).toBe("");
  });
});

describe("his page", () => {
  const html = render(<SubMaintenanceSection items={SAMPLE_SUB_PAGE_MAINTENANCE.maintenance!} number="SC-2026-001" token="previewtoken0001" today="2026-12-16" />);
  const t = text(html);
  it("one waiting for his answer, one accepted with its day, one done", () => {
    expect(t).toContain("طلبات صيانة الضمان");
    expect(t).toContain("أقبل الطلب");
    expect(t).toContain("قبلت الطلب، وزيارتك يوم");
    expect(t).toContain("انتهيت من الإصلاح");
    expect(t).toContain("أنهيته يوم");
  });
  it("never the client's phone, our request number or a price", () => {
    expect(t).not.toMatch(/9665\d{8}/);
    expect(t).not.toMatch(/MR-20\d\d/);
    expect(t).not.toContain("ر.س");
  });
  it("in English too", () => {
    const en = text(render(<SubMaintenanceSection items={SAMPLE_SUB_PAGE_MAINTENANCE.maintenance!} number="SC-2026-001" token="previewtoken0001" today="2026-12-16" />, "en"));
    expect(en).toContain("Warranty maintenance requests");
    expect(en).toContain("Accept the request");
  });
});

// Munira's review: the client's phone never reaches the subcontractor
describe("a phone number in the text", () => {
  it("is found in any form, as the database finds it", async () => {
    const { textHasPhone } = await import("@/lib/maintenance-forward");
    for (const t of ["جوالي 0511118888", "جواله ٠٥١١١١٨٨٨٨", "05 1111 8888", "+966 51 111 8888", "00966511118888", "966-511-118-888"]) expect(textHasPhone(t)).toBe(true);
    for (const t of ["تشققات 2 متر في الغرفة 3 جهة الباب 120 سم", "شق بطول 150 سم"]) expect(textHasPhone(t)).toBe(false);
  });
  it("the dialog starts from the client's words without it", async () => {
    const { textHasPhone, withoutPhones } = await import("@/lib/maintenance-forward");
    const out = withoutPhones("تشققات في دهان سقف المجلس، جوالي 0511118888، الجهة الشمالية");
    expect(textHasPhone(out)).toBe(false);
    expect(out).toContain("تشققات في دهان سقف المجلس");
    expect(out).toContain("الجهة الشمالية");
    expect(withoutPhones("تشققات 2 متر")).toBe("تشققات 2 متر");
  });
  it("a forward taken back by itself says why, in words", () => {
    const t = text(render(<MaintenanceForwards r={{ ...base, forwards: [fwd("withdrawn", { withdraw_reason: "auto:closed" })] }} canManage />));
    expect(t).toContain("سُحب من مقاول الجبس: أُغلق الطلب");
    expect(t).not.toContain("auto:");
  });
  it("«سحب التحويل» after he said it's done (staff found it incomplete)", () => {
    expect(text(render(<MaintenanceForwards r={{ ...base, forwards: [fwd("done")] }} canManage />))).toContain("سحب التحويل");
  });
});
