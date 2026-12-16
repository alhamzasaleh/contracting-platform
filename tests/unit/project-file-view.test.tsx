import { describe, expect, it, vi } from "vitest";
import { ProjectFile } from "@/components/projects/project-file";
import { contractSide, projectSide, sameProject } from "@/app/dev/preview/project-file-props";
import { SAMPLE_CONTRACT, SAMPLE_CONTRACT_ACCEPTED } from "@/app/dev/preview/sample-contracts";
import { SAMPLE_PROJECT } from "@/app/dev/preview/sample-projects";
import { render } from "./helpers/render";
import { MONEY_TEXT } from "./helpers/money-text";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {}, push() {} }), usePathname: () => "/projects/C-2026-004", useSearchParams: () => new URLSearchParams() }));

const tabs = (html: string) => [...html.matchAll(/data-testid="tab-([a-z]+)"/g)].map((m) => m[1]);
const FIELD = projectSide({
  ...SAMPLE_PROJECT, canSeePrices: false, canViewContract: false, canSeeMoney: false, cost: null, payments: [], canOpenCosts: false,
  subcontractors: [{ number: "SC-2026-001", name: "مقاول", scope: "أسقف", agreed: 0, earned: 0, paid: 0, progress: { done: 40, of: 100, unit: "m2" } }],
});

/** «ملف المشروع» (owner, Dec 2026): one page, tabs by state and permission. */
describe("project file", () => {
  it("the owner of a running project gets every tab and one next step", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
    expect(tabs(html)).toEqual(["now", "execution", "payments", "contract", "costs"]);
    // the site comes first: a stage is under way (another waits for the client) and nobody checked in today —
    // the header (tablet+) and the phones' bar carry the same check-in
    expect(html.match(/data-testid="check-in"/g)?.length).toBe(2);
    expect(html).toContain('data-testid="need-checkIn"');
  });
  it("a draft is the contract side only, asking to send it", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide({ ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "draft" } })} />);
    expect(tabs(html)).toEqual(["now", "payments", "contract"]);
    expect(html).toContain('data-testid="need-sendContract"');
  });
  it("the field supervisor sees execution only and no amount anywhere", () => {
    for (const tab of ["now", "execution", "payments", "costs"]) {
      const html = render(<ProjectFile today="2026-11-30" tab={tab} project={FIELD} />);
      expect(tabs(html)).toEqual(["now", "execution"]);
      const at = html.search(MONEY_TEXT);
      expect(at === -1 ? "" : `${tab}: ${html.slice(Math.max(0, at - 300), at + 20)}`).toBe("");
    }
    const exec = render(<ProjectFile today="2026-11-30" tab="execution" project={FIELD} />);
    expect(exec).toContain('data-testid="sub-progress"');
  });
  it("a cancelled contract lists nothing to do", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide({ ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "cancelled" } })} />);
    expect(html).not.toContain('data-testid="need-');
    expect(html).not.toContain('data-testid="next-step"');
  });
});

/** Batch 4 (owner, Dec 2026): money at a glance, context lines, the client at one tap, workflow, warranty requests. */
describe("project file, batch 4", () => {
  const ACC = contractSide(SAMPLE_CONTRACT_ACCEPTED);
  const num = (html: string, id: string) => html.match(new RegExp(`data-testid="${id}"[^>]*>([^<]+)<`))?.[1];
  it("one value, received and left: the same figures in «الآن» and on the payments tab", () => {
    const now = render(<ProjectFile today="2026-11-30" contract={ACC} project={projectSide(SAMPLE_PROJECT)} />);
    const pay = render(<ProjectFile today="2026-11-30" tab="payments" contract={ACC} project={projectSide(SAMPLE_PROJECT)} />);
    for (const id of ["money-value", "money-received", "money-left"]) {
      expect(num(now, id)).toBeTruthy();
      expect(num(pay, id)).toBe(num(now, id));
    }
    // the agreed figure is said once, as what changed
    expect(pay).toContain('data-testid="value-now"');
    // messages and money documents are folded under the payments
    expect(pay).toContain('data-testid="fold-messages"');
    expect(pay).toContain('data-testid="fold-documents"');
  });
  it("the client's call / WhatsApp / map sit in the header, not in «⋯»", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={ACC} project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).toContain('data-testid="file-contact"');
    expect(html).toMatch(/href="tel:\+/);
    // icons, each with its name for screen readers and as a tooltip (owner, Dec 2026)
    for (const k of ["call", "whatsapp", "map"]) expect(html).toMatch(new RegExp(`aria-label="[^"]+"[^>]*data-testid="contact-${k}"`));
  });
  it("each needed action says which stage or how much", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={ACC} project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).toContain('data-testid="need-note-checkIn"');
    expect(html).toContain('data-testid="file-flow"');
  });
  it("the field supervisor's needs carry no amount", () => {
    const html = render(<ProjectFile today="2026-11-30" project={FIELD} />);
    expect(html).not.toContain('data-testid="money-summary"');
    expect(html).not.toMatch(MONEY_TEXT);
  });
  it("the warranty tab lists the project's maintenance requests", () => {
    const stages = SAMPLE_PROJECT.stages.map((s) => ({ ...s, status: "confirmed" as const, progress: 100, confirmed_at: "2026-11-28T10:00:00Z" }));
    const html = render(
      <ProjectFile
        today="2026-12-10"
        tab="warranty"
        project={projectSide({ ...SAMPLE_PROJECT, stages, maintenance: [{ number: "MR-2026-004", status: "open", body: "تشقق في السقف", created_at: "2026-12-06T09:30:00Z" }] })}
      />,
    );
    expect(html).toContain('data-testid="warranty-requests"');
    expect(html).toContain("maintenance?r=MR-2026-004");
  });
  it("before handover the cost card never calls the difference a profit", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="costs" contract={ACC} project={projectSide({ ...SAMPLE_PROJECT, cost: { estimated: 7000, materials: 4000, actual: 6000, revenue: 16000 } })} />);
    expect(html).toContain('data-testid="profit-running"');
    expect(html).toContain("الفرق حتى الآن");
    expect(html).not.toMatch(/الربح الفعلي <span/);
  });
});

describe("project file, batch 4 review", () => {
  const ACC = contractSide(SAMPLE_CONTRACT_ACCEPTED);
  it("under way, a cost above the value keeps its minus and reads in red", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="costs" contract={ACC} project={projectSide({ ...SAMPLE_PROJECT, cost: { estimated: 7000, materials: 9000, actual: 12000, revenue: 10000 } })} />);
    expect(html).toContain("data-loss");
    expect(html.replace(/⁠/g, "")).toMatch(/-2,000|−2,000|2,000\.00-|-‏?2,000/);
  });
  it("«incl. VAT» follows the contract's own version, not the company's number today", () => {
    const noVat = { ...SAMPLE_CONTRACT_ACCEPTED, vatPercent: 15, quote: { ...SAMPLE_CONTRACT_ACCEPTED.quote, view: { ...SAMPLE_CONTRACT_ACCEPTED.quote.view, vatPercent: 0 } } };
    const withVat = { ...SAMPLE_CONTRACT_ACCEPTED, vatPercent: 0, quote: { ...SAMPLE_CONTRACT_ACCEPTED.quote, view: { ...SAMPLE_CONTRACT_ACCEPTED.quote.view, vatPercent: 15 } } };
    expect(render(<ProjectFile today="2026-11-30" contract={contractSide(noVat)} />)).not.toContain("شامل الضريبة");
    expect(render(<ProjectFile today="2026-11-30" contract={contractSide(withVat)} />)).toContain("شامل الضريبة");
  });
});

describe("project file, integration review", () => {
  it("site visits stay open while the project has no site (setting it lives there, a check-in needs it)", () => {
    const noSite = render(<ProjectFile today="2026-11-30" tab="execution" project={projectSide({ ...SAMPLE_PROJECT, site: null })} />);
    expect(noSite).not.toContain('data-testid="fold-visits"');
    const withSite = render(<ProjectFile today="2026-11-30" tab="execution" project={projectSide(SAMPLE_PROJECT)} />);
    expect(SAMPLE_PROJECT.site).toBeTruthy();
    expect(withSite).toContain('data-testid="fold-visits"');
  });
  it("with no client notes the card still says so (never folded away to nothing)", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="execution" project={projectSide({ ...SAMPLE_PROJECT, notes: [] })} />);
    expect(html).toContain('id="client-notes"');
  });
});

/** Batch 5 (Sara, Dec 2026): the payments tab as designed — one line per payment, one button by its state. */
describe("project file, batch 5 payments", () => {
  const pay = () => render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
  const row = (html: string, seq: string) => { const i = html.indexOf(`data-testid="pay-row-${seq}"`); return html.slice(i, html.indexOf("</li>", i)); };
  it("one line per payment; the list's buttons stay outline, the header holds the clay one (batch 6)", () => {
    const html = pay();
    const list = html.slice(html.indexOf('data-testid="payments-compact"'), html.indexOf("</ul>", html.indexOf('data-testid="payments-compact"')));
    expect(list.match(/bg-primary /g)?.length ?? 0).toBe(0);
    expect([...html.matchAll(/data-testid="pay-row-/g)].length).toBeGreaterThanOrEqual(5);
  });
  it("a payment with a receipt waiting says «review the receipt», a payment not asked for can't be recorded from its line", () => {
    const html = pay();
    expect(row(html, "1")).toContain('data-testid="review-proof"');
    expect(row(html, "3")).not.toContain("تسجيل استلام");
    // payments are recorded in order (owner, Dec 2026): the second isn't paid yet, so the third offers nothing
    expect(row(html, "3")).not.toContain('aria-label="خيارات الدفعة"');
  });
  it("an accepted addendum is paid from its payment line only, never twice", () => {
    const html = pay();
    expect(html).not.toContain("تم الدفع");
    expect(row(html, "1000")).toContain("تسجيل استلام");
  });
  it("lines never carry a long dash, the measurement card doesn't repeat the value", () => {
    const html = pay();
    expect(html.slice(html.indexOf('data-testid="payments-compact"'))).not.toMatch(/ — /);
    expect(html).not.toContain("قيمة العقد بعد تسوية الأمتار");
  });
});

/** Batch 5 (Sara, Dec 2026): the execution tab as designed. */
describe("project file, batch 5 execution", () => {
  const exec = (p = SAMPLE_PROJECT) => render(<ProjectFile today="2026-11-30" tab="execution" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(p)} />);
  it("stages done or not started are one line, the one worked on keeps its card", () => {
    const html = exec();
    const lines = (html.match(/data-testid="stage-line"/g) ?? []).length;
    const cards = (html.match(/data-testid="stage-card"/g) ?? []).length;
    expect(lines).toBeGreaterThan(0);
    expect(cards).toBeGreaterThanOrEqual(1);
    expect(lines + cards).toBe(SAMPLE_PROJECT.stages.length);
  });
  it("a client's remark waiting for an answer sits right after the stage worked on, before the sheets", () => {
    const html = exec();
    const notes = html.indexOf('id="client-notes"');
    expect(notes).toBeGreaterThan(html.lastIndexOf('data-testid="stage-card"'));
    expect(notes).toBeLessThan(html.indexOf('id="measurements"') === -1 ? Infinity : html.indexOf('id="measurements"'));
  });
  it("a signed sheet folds its table, a sheet the client objected to stays open", () => {
    const html = exec();
    expect(html).toContain('data-testid="sheet-fold"');
  });
});

describe("project file, batch 5 costs", () => {
  it("the actual cost says what it holds besides materials, and the parts add up", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="costs" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).toContain('data-testid="cost-part-costPartSubs"');
    expect(html).toContain('data-testid="cost-part-costPartLabour"');
    // a warranty repair and what was taken back off the subcontractor who declined it (piece 4هـ-2)
    expect(html).toContain('data-testid="cost-part-costPartMaintenance"');
    expect(html).toContain('data-testid="cost-part-backcharged"');
    const c = SAMPLE_PROJECT.cost!;
    const p = c.parts!;
    expect(c.materials + p.subcontractors + (p.labour ?? 0) + p.maintenance + p.commission - (p.backcharged ?? 0)).toBe(c.actual);
  });
});

describe("project file, batch 5 bug review", () => {
  const withSheet = { ...SAMPLE_CONTRACT_ACCEPTED, payments: SAMPLE_CONTRACT_ACCEPTED.payments.map((p, i) => (i === 1 ? { ...p, adjust: -200 } : p)) };
  it("a payment a signed sheet changed says so on its line", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide(withSheet)} project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).toContain('data-testid="pay-adjusted"');
  });
  it("without money view, the value after the settlement stays on the measurements card", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide({ ...withSheet, canSeeMoney: false })} project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).not.toContain('data-testid="money-summary"');
    expect(html).toContain("قيمة العقد بعد تسوية الأمتار");
  });
});

/** Batch 6 (Sara, Dec 2026): each tab short, one clay button. */
describe("project file, batch 6 execution", () => {
  const exec = (p = SAMPLE_PROJECT) => render(<ProjectFile today="2026-11-30" tab="execution" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(p)} />);
  it("the stage worked on starts folded, with «تحديث المرحلة» to open its form", () => {
    const html = exec();
    expect(html).toContain('data-testid="open-stage-form"');
    expect(html).not.toContain('data-testid="send-report"');
    expect(html).not.toContain("حفظ التحديث");
  });
  it("the field supervisor gets no update button on a stage he can't change", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="execution" project={projectSide({ ...SAMPLE_PROJECT, canManage: false })} />);
    expect(html).not.toContain('data-testid="open-stage-form"');
  });
});

describe("project file, batch 6 payments", () => {
  const pay = () => render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
  it("an accepted addendum is a payment line, its card folds away under «المقبولة والملغاة»", () => {
    const html = pay();
    const card = html.slice(html.indexOf('id="addenda"'));
    expect(card).toContain('data-testid="addenda-done"');
    const before = card.slice(0, card.indexOf('data-testid="addenda-done"'));
    for (const a of SAMPLE_CONTRACT_ACCEPTED.addenda.filter((x) => x.status === "accepted")) expect(before).not.toContain(a.number);
  });
  it("one clay button on each tab: the header's next step (its phone copy in the bottom bar is the same button)", () => {
    for (const tab of ["now", "execution", "payments", "contract", "costs"] as const) {
      const html = render(<ProjectFile today="2026-11-30" tab={tab} contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
      const ids = [...html.matchAll(/<(?:button|a)[^>]*class="[^"]*bg-primary [^"]*"[^>]*>/g)].map((m) => m[0].match(/data-testid="([^"]+)"/)?.[1]);
      expect(new Set(ids).size, `${tab}: ${ids.join(", ")}`).toBeLessThanOrEqual(1);
    }
  });
});

describe("project file, batch 6 contract", () => {
  it("the contract tab doesn't open on the partner's reward, and folds the contract text", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="contract" contract={contractSide({ ...SAMPLE_CONTRACT, reward: SAMPLE_CONTRACT_ACCEPTED.reward })} />);
    expect(html).toContain('data-testid="fold-terms"');
    expect(html.indexOf('data-testid="contract-reward"')).toBeGreaterThan(html.indexOf('data-testid="fold-terms"'));
  });
});

describe("project file, batch 6 payment names", () => {
  it("every schedule payment reads «الدفعة n · when it's due»; «⋯» keeps the row's last column", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide(sameProject(SAMPLE_CONTRACT_ACCEPTED, SAMPLE_PROJECT))} project={projectSide(SAMPLE_PROJECT)} />);
    const rowText = (seq: number) => { const i = html.indexOf(`data-testid="pay-row-${seq}"`); return html.slice(i, html.indexOf("</li>", i)).replace(/<[^>]+>/g, ""); };
    for (const seq of [1, 2, 3, 4]) expect(rowText(seq)).toContain(`الدفعة ${seq} · `);
    expect(rowText(1)).not.toContain("الدفعة الأولى");
    expect(rowText(3)).toContain("عند استلام مرحلة");
    expect(rowText(3)).toContain("تركيب الألواح"); // a stage of the gypsum project the file shows
  });
});

describe("project file, batch 6 costs and sample", () => {
  it("the quote's estimate is said under the materials line, not as an item of the actual cost", () => {
    const html = render(<ProjectFile today="2026-11-30" tab="costs" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).toContain('data-testid="cost-estimate"');
    expect(html.replace(/<[^>]+>/g, "").replace(/[\u200e\u200f\u2066-\u2069]/g, "")).toContain("من 8,100.00");
  });
  it("the preview tells one story: subcontractor cost = his earned, reward = its % of the value", () => {
    const c = SAMPLE_PROJECT.cost!;
    expect(c.parts!.subcontractors).toBe(SAMPLE_PROJECT.subcontractors!.reduce((s, x) => s + x.earned, 0));
    expect(c.reward!.amount).toBe(Math.round(((c.revenue ?? 0) * c.reward!.percent) / 100));
    expect(c.reward!.status).not.toBe("due");
  });
});

describe("project file, batch 6 bug review", () => {
  it("without the costs tab, an accepted contract's reward stays on the contract tab with its partner / voucher links", () => {
    const paid = { ...SAMPLE_PROJECT.cost!.reward!, status: "paid" as const, voucher: "PV-2026-001" };
    const html = render(<ProjectFile today="2026-11-30" tab="contract" contract={contractSide({ ...SAMPLE_CONTRACT_ACCEPTED, reward: paid })} project={projectSide({ ...SAMPLE_PROJECT, cost: null })} />);
    const i = html.indexOf('data-testid="contract-reward"');
    expect(i).toBeGreaterThan(-1);
    expect(html.slice(i, html.indexOf("</section>", i))).toContain("/print/payment-vouchers/PV-2026-001");
  });
});

/** Batch 7 (Sara, Dec 2026): the reward in one place, the same figure. */
describe("project file, batch 7 reward", () => {
  it("an accepted project with the costs tab shows the reward there only, with its links", () => {
    const paid = { ...SAMPLE_PROJECT.cost!.reward!, status: "paid" as const, voucher: "PV-2026-001" };
    const props = { contract: contractSide({ ...SAMPLE_CONTRACT_ACCEPTED, reward: paid }), project: projectSide({ ...SAMPLE_PROJECT, cost: { ...SAMPLE_PROJECT.cost!, reward: paid } }) };
    expect(render(<ProjectFile today="2026-11-30" tab="contract" {...props} />)).not.toContain('data-testid="reward-line"');
    const costs = render(<ProjectFile today="2026-11-30" tab="costs" {...props} />);
    expect(costs.match(/data-testid="reward-line"/g)?.length).toBe(1);
    expect(costs).toContain("/print/payment-vouchers/PV-2026-001");
    expect(costs).toContain("/partners?k=");
  });
  it("the preview's contract and project tell the same reward; a contract not yet accepted has no paid one", () => {
    expect(SAMPLE_CONTRACT_ACCEPTED.reward?.amount).toBe(SAMPLE_PROJECT.cost!.reward!.amount);
    expect(SAMPLE_CONTRACT.reward?.status ?? "expected").toBe("expected");
    expect(SAMPLE_CONTRACT.reward?.voucher ?? null).toBeNull();
  });
});

describe("project file, batch 6 integration review", () => {
  it("with nothing to do, the header's «تحديث المرحلة» is the only clay button: the check-in card is outline", () => {
    const quiet = { ...SAMPLE_PROJECT, notes: [], openMaintenance: 0, measure: SAMPLE_PROJECT.measure && { ...SAMPLE_PROJECT.measure, sheets: [] }, stages: SAMPLE_PROJECT.stages.map((s) => (s.status === "awaiting_client" ? { ...s, status: "in_progress" as const } : s)) };
    const html = render(<ProjectFile today="2026-11-30" onSite={false} tab="execution" project={projectSide(quiet)} />);
    const ids = [...html.matchAll(/<(?:button|a)[^>]*class="[^"]*bg-primary [^"]*"[^>]*>/g)].map((m) => m[0].match(/data-testid="([^"]+)"/)?.[1]);
    expect(new Set(ids).size, ids.join(", ")).toBeLessThanOrEqual(1);
  });
});

/** Batch 7 (Sara, Dec 2026): the next step under the thumb on every tab, one clay action per screen. */
describe("project file, batch 7 next step", () => {
  it("the phones' bar carries the next step on every tab, never only on «الآن»", () => {
    for (const tab of ["now", "execution", "payments", "contract", "costs"]) {
      const html = render(<ProjectFile today="2026-11-30" tab={tab} contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide(SAMPLE_PROJECT)} />);
      expect(html, tab).toContain('data-testid="next-bar"');
      const ids = [...html.matchAll(/<(?:button|a)[^>]*class="[^"]*bg-primary [^"]*"[^>]*>/g)].map((m) => m[0].match(/data-testid="([^"]+)"/)?.[1]);
      expect(new Set(ids).size, `${tab}: ${ids.join(", ")}`).toBeLessThanOrEqual(1);
    }
  });
  it("on site, after the check-in, the bar says «تحديث المرحلة»", () => {
    const visited = { ...SAMPLE_PROJECT, visits: [{ ...SAMPLE_PROJECT.visits[0], checked_in_at: "2026-11-30T06:00:00Z" }] };
    expect(render(<ProjectFile today="2026-11-30" project={projectSide(visited)} />)).toContain('data-testid="need-updateStage"');
    const html = render(<ProjectFile today="2026-11-30" tab="execution" project={projectSide(visited)} />);
    const bar = html.slice(html.indexOf('data-testid="next-bar"'));
    expect(bar).toContain("تحديث المرحلة");
  });
  it("the delivery's extra days sit on their own line under the date", () => {
    const html = render(<ProjectFile today="2026-11-30" project={projectSide({ ...SAMPLE_PROJECT, dates: { ...SAMPLE_PROJECT.dates!, extraDays: 3 } })} />);
    expect(html).toContain('data-testid="file-extra-days"');
    expect(html).toContain("+3 أيام للأعمال الإضافية");
  });
});

/** Batch 7 review (Dec 2026): the small pieces have tests too. */
describe("project file, batch 7 review", () => {
  it("the stage form has quick 25 / 50 / 75 / 100 and folds the earlier updates; a stage nobody can update shows them open", async () => {
    const { ProjectView } = await import("@/components/projects/project-views");
    const open = render(<ProjectView data={SAMPLE_PROJECT} part="execution" openStage />);
    expect(open).toContain('data-testid="progress-quick"');
    expect(open).toContain('data-testid="stage-history"');
    const viewer = render(<ProjectView data={{ ...SAMPLE_PROJECT, canManage: false }} part="execution" />);
    expect(viewer).not.toContain('data-testid="stage-history"');
  });
  it("the acceptance card names the device, and the costs card links the costs page next to the reward", () => {
    const accepted = { ...SAMPLE_CONTRACT_ACCEPTED, contract: { ...SAMPLE_CONTRACT_ACCEPTED.contract, accepted_user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1" } };
    const c = render(<ProjectFile today="2026-11-30" tab="contract" contract={contractSide(accepted)} project={projectSide(SAMPLE_PROJECT)} />);
    expect(c).toContain("الجهاز: iPhone · Safari");
    expect(c).not.toContain(">Mozilla/5.0");
    const costs = render(<ProjectFile today="2026-11-30" tab="costs" contract={contractSide(SAMPLE_CONTRACT_ACCEPTED)} project={projectSide({ ...SAMPLE_PROJECT, canOpenCosts: true })} />);
    expect(costs).toContain('data-testid="cost-open"');
  });
});

describe("merge with supply-and-install and no-warranty contracts", () => {
  it("handed over without a warranty: no warranty tab, no warranty line, no maintenance link", async () => {
    const { default: Handed } = await import("@/app/dev/preview/(shell)/projects/file-handed/page");
    const withW = render(await Handed({ searchParams: Promise.resolve({}) }));
    expect(withW).toContain('data-testid="tab-warranty"');
    const html = render(await Handed({ searchParams: Promise.resolve({ warranty: "0" }) }));
    expect(html).not.toContain('data-testid="tab-warranty"');
    expect(html).not.toContain("بدون ضمان");
    expect(html).not.toContain("/maintenance?contract=");
  });
});

describe("merge: WhatsApp texts name the project", () => {
  it("the header's WhatsApp to the client names the project, not only the contract number", () => {
    const ACC = contractSide(SAMPLE_CONTRACT_ACCEPTED);
    const html = render(<ProjectFile today="2026-11-30" contract={ACC} project={projectSide(SAMPLE_PROJECT)} />);
    const title = SAMPLE_CONTRACT_ACCEPTED.quote.title!;
    expect(html).toContain(encodeURIComponent(title));
  });
});

describe("merge review: a supply-and-install order in the project file", () => {
  it("the payments tab says when each payment falls due as the order does, never «عند توقيع العقد»", async () => {
    const { default: Items } = await import("@/app/dev/preview/(shell)/projects/file-items/page");
    const html = render(await Items({ searchParams: Promise.resolve({ tab: "payments" }) }));
    expect(html).toContain("عند الموافقة على العرض");
    expect(html).not.toContain("عند توقيع العقد");
    expect(html).not.toContain('id="addenda"');
  });
});

describe("batch 9: the header's warranty line follows the contract (owner, Dec 2026)", () => {
  it("without a warranty: the handover day alone, on every screen, and no 100 % bar", async () => {
    const { default: Handed } = await import("@/app/dev/preview/(shell)/projects/file-handed/page");
    const html = render(await Handed({ searchParams: Promise.resolve({ warranty: "0" }) }));
    expect(html).not.toContain('data-testid="file-warranty-date"');
    expect(html).not.toContain("الضمان");
    expect(html).toMatch(/data-testid="file-handed-date"(?![^>]*max-\[399px\]:hidden)/);
    expect(html).not.toContain('role="progressbar"');
  });
  it("with a warranty: its end, the handover day giving way on small phones", async () => {
    const { default: Handed } = await import("@/app/dev/preview/(shell)/projects/file-handed/page");
    const withW = render(await Handed({ searchParams: Promise.resolve({}) }));
    expect(withW).toContain('data-testid="file-warranty-date"');
    expect(withW).toContain("نهاية الضمان");
    expect(withW).toMatch(/class="[^"]*max-\[399px\]:hidden[^"]*" data-testid="file-handed-date"/);
  });
  it("a running project past its delivery day says how late it is", () => {
    const html = render(<ProjectFile today="2026-12-11" project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).toContain('data-testid="file-late"');
    const onTime = render(<ProjectFile today="2026-11-30" project={projectSide(SAMPLE_PROJECT)} />);
    expect(onTime).not.toContain('data-testid="file-late"');
  });
});

const latePay = (c: typeof SAMPLE_CONTRACT) => ({
  ...c,
  payments: c.payments.map((x, i) => (i === 0 ? { ...x, status: "requested" as const, late_days: 9, paid_amount: 0 } : x)),
});
describe("project file, batch 8 (Sara)", () => {
  it("a contract the client hasn't signed has no late payment; its reminder says what it is for", () => {
    const html = render(<ProjectFile today="2026-11-30" contract={contractSide(latePay({ ...SAMPLE_CONTRACT, contract: { ...SAMPLE_CONTRACT.contract, status: "sent" } }))} />);
    expect(html).not.toContain('data-testid="need-late"');
    expect(html).toContain("تذكير بالتوقيع");
    expect(html).not.toContain("تذكير العميل");
  });
  it("an accepted contract's late payment is reminded as a payment", () => {
    const html = render(<ProjectFile today="2026-11-30" onSite={false} contract={contractSide(latePay(SAMPLE_CONTRACT_ACCEPTED))} />);
    expect(html).toContain('data-testid="need-late"');
    expect(html).toContain("تذكير بالدفعة");
  });
});

describe("batch 9 (Sara): one clay button in a draft's contract tab", () => {
  it("«إنشاء رابط للعميل» and the card's other buttons stay outline next to «إرسال العقد»", async () => {
    const { notSigned } = await import("@/app/dev/preview/project-file-props");
    for (const active of [false, true]) {
      const draft = notSigned(SAMPLE_CONTRACT, "draft");
      const html = render(<ProjectFile today="2026-11-30" tab="contract" contract={contractSide({ ...draft, link: { ...draft.link, active } })} />);
      const clay = [...html.matchAll(/<(?:button|a)[^>]*class="[^"]*bg-primary [^"]*"[^>]*>/g)].map((m) => m[0].match(/data-testid="([^"]+)"/)?.[1]);
      expect(new Set(clay).size, `active ${active}: ${clay.join(", ")}`).toBeLessThanOrEqual(1);
      expect(html).not.toContain("border-primary/30");
    }
  });
});

describe("batch 9 review: the link box's WhatsApp is outline inside the file", () => {
  it("once a link is made the card still adds no clay button next to the header's", async () => {
    const src = (await import("node:fs")).readFileSync("src/components/contracts/contract-views.tsx", "utf8");
    const line = src.split("\n").find((l) => l.includes("<WhatsAppButton phone={phone} text={message}"));
    expect(line).toBeDefined();
    expect(line).toMatch(/variant=\{part === "all" \? "primary" : "secondary"\}/);
  });
});

describe("batch 9 review: the side menu's close button keeps the dark menu's ground", () => {
  it("only centred dialogs give the close button a light chip", async () => {
    const src = (await import("node:fs")).readFileSync("src/components/ui/dialog.tsx", "utf8");
    expect(src).toMatch(/!side && "border border-border bg-surface/);
  });
});


describe("batch 10 (Sara): a late additional work is named on «يحتاج إجراء»", () => {
  it("the late item names the payment or the additional work", () => {
    const c = SAMPLE_CONTRACT_ACCEPTED;
    const html = render(<ProjectFile today="2026-11-30" onSite={false} contract={contractSide({ ...c, payments: c.payments.map((x) => ({ ...x, late_days: null })), addenda: c.addenda.map((a) => (a.status === "accepted" ? { ...a, late_days: 8 } : a)) })} />);
    const note = html.match(/data-testid="need-note-late">([^<]*)</)?.[1] ?? "";
    expect(note).toContain("AD-2026-001");
    const pay = render(<ProjectFile today="2026-11-30" onSite={false} contract={contractSide({ ...latePay(c), transferProofs: [], addenda: c.addenda.map((a) => ({ ...a, late_days: null })) })} />);
    expect(pay.match(/data-testid="need-note-late">([^<]*)</)?.[1] ?? "").toContain("الدفعة 1");
  });
  it("a late quantity settlement is named as a settlement, not «الدفعة n»", () => {
    const c = SAMPLE_CONTRACT_ACCEPTED;
    const settle = { seq: 9, id: "pm", label: "تسوية الأمتار", percent: 0, amount: 500, due_event: "handover" as const, status: "requested" as const, paid_amount: 0, kind: "measurement" as const, late_days: 8 };
    const html = render(<ProjectFile today="2026-11-30" onSite={false} contract={contractSide({ ...c, transferProofs: [], payments: [...c.payments.map((x) => ({ ...x, late_days: null })), settle], addenda: c.addenda.map((a) => ({ ...a, late_days: null })) })} />);
    const note = html.match(/data-testid="need-note-late">([^<]*)</)?.[1] ?? "";
    expect(note).toContain("تسوية الأمتار");
    expect(note).not.toContain("الدفعة 9");
  });
});

describe("batch 10 review: a stage payment whose stage left the project", () => {
  it("says so on its line and is asked for by hand", () => {
    const pays = SAMPLE_CONTRACT_ACCEPTED.payments.map((p, i) => (i === 2 ? { ...p, due_event: "stage" as const, label: "مرحلة حُذفت", status: "pending", stage_missing: true, requestable: true } : p));
    const html = render(<ProjectFile today="2026-11-30" tab="payments" contract={contractSide({ ...SAMPLE_CONTRACT_ACCEPTED, payments: pays })} project={projectSide(SAMPLE_PROJECT)} />);
    expect(html).toContain('data-testid="pay-stage-missing"');
    expect(html).toContain("ما عادت في المشروع");
  });
});

