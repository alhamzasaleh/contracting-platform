import { describe, expect, it, vi } from "vitest";
import { SubcontractorsView } from "@/components/purchases/sub-petty-views";
import { SAMPLE_SUB_LIST } from "@/app/dev/preview/sample-subs";
import { render } from "./helpers/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** His VAT on the staff screens (piece 2a, Dec 2026). */
const page = (number: string, over: Partial<typeof SAMPLE_SUB_LIST> = {}, answer = false) => {
  const sub = SAMPLE_SUB_LIST.subs.find((s) => s.number === number)!;
  const data = { ...SAMPLE_SUB_LIST, ...over, subs: [sub], agreements: SAMPLE_SUB_LIST.agreements.filter((g) => g.subcontractor_id === sub.id) };
  const noop = async () => ({ ok: true as const });
  return render(<SubcontractorsView single data={data} actions={answer ? ({ answerVat: noop } as never) : undefined} />);
};

describe("his VAT on the agreement card", () => {
  it("an agreement the database marked asks, on its card, with both answers and their figures (Sara)", () => {
    const html = page("SC-2026-002", {}, true).replace(/\u2060/g, "");
    expect(html).toContain('data-testid="agreement-vat-review"');
    const answer = (id: string) => html.match(new RegExp(`data-testid="${id}"[^>]*>([\\s\\S]*?)</button>`))?.[1].replace(/<[^>]+>/g, "") ?? "";
    // the real results: half the job was done before his registration (Sara, round 2)
    expect(answer("vat-answer-in")).toMatch(/شامل ضريبته: يبقى \u200f?9,000\.00/);
    expect(answer("vat-answer-ex")).toMatch(/قبل الضريبة: يصير \u200f?9,675\.00.*ضريبة \u200f?675\.00/);
    // and the value doesn't answer it before him
    expect(html).not.toContain('data-testid="stat-note"');
  });
  it("without the right to manage, the question shows without its answers", () => {
    const html = page("SC-2026-002", { canManage: false }, true);
    expect(html).toContain('data-testid="agreement-vat-review"');
    expect(html).not.toContain('data-testid="vat-answer-in"');
  });
  it("an agreement not marked shows no question", () => {
    expect(page("SC-2026-001")).not.toContain('data-testid="agreement-vat-review"');
  });
  it("until answered, the figures stay as they were: 9,000", () => {
    expect(page("SC-2026-002").replace(/\u2060/g, "")).toContain("9,000.00");
  });
  it("a registered per-m² agreement: its value counts the VAT left (2,000 recorded before his registration + 100 m² × 10 × 1.15 = 3,150), «شامل الضريبة» under it, his registration in the head", () => {
    const html = page("SC-2026-005").replace(/\u2060/g, "");
    expect(html).toContain("3,150.00");
    expect(html).toContain('data-testid="stat-note"');
    expect(html).toMatch(/data-testid="sub-vat-badge"[^>]*>مسجّل ضريبياً من/);
  });
  it("a per-m² price says it is before VAT; a line recorded before his registration says it carries none", () => {
    const html = page("SC-2026-005");
    expect(html).toContain("للمتر قبل الضريبة");
    expect(html).toContain('data-testid="work-no-vat"');
  });
  it("a stages agreement of a registered subcontractor says its value includes VAT", () => {
    expect(page("SC-2026-003")).toContain('data-testid="stat-note"');
  });
  it("a subcontractor without a VAT number: no badge, no note", () => {
    const html = page("SC-2026-001");
    expect(html).not.toContain('data-testid="sub-vat-badge"');
    expect(html).not.toContain('data-testid="stat-note"');
  });
});
