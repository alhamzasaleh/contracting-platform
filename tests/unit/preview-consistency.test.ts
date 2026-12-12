import { describe, expect, it } from "vitest";
import { deliveryDate } from "@/lib/contracts";
import { projectRevenue } from "@/lib/finance";
import { sameMoney, sameProject } from "@/app/dev/preview/project-file-props";
import { SAMPLE_CONTRACT_ACCEPTED } from "@/app/dev/preview/sample-contracts";
import { SAMPLE_PROJECT } from "@/app/dev/preview/sample-projects";
import { SAMPLE_ITEMS_CONTRACT } from "@/app/dev/preview/sample-items-contract";

/** The file previews tell one project (Sara, Dec 2026: typed dates and values that disagreed between tabs). */
describe("preview samples agree with the app's own rules", () => {
  it("the project's delivery is computed from start + duration + additional works", () => {
    const c = SAMPLE_PROJECT.contract;
    expect(SAMPLE_PROJECT.dates!.delivery).toBe(deliveryDate(c.start_date, c.duration_days, SAMPLE_PROJECT.dates!.extraDays));
  });
  it("the costs tab's value is the contract's value before VAT, and the reward is on it", () => {
    const acc = sameProject(SAMPLE_CONTRACT_ACCEPTED, SAMPLE_PROJECT);
    const p = sameMoney(SAMPLE_PROJECT, acc);
    const vat = acc.quote.view.vat ?? 0;
    expect(p.cost!.revenue).toBe(projectRevenue({
      total: acc.contract.total, vat,
      addenda: acc.addenda.filter((a) => a.status === "accepted").reduce((s, a) => s + a.total, 0),
      measured: (acc.measurements?.sheets ?? []).filter((m) => m.status === "approved").reduce((s, m) => s + m.diff_subtotal, 0),
    }));
    expect(p.cost!.reward!.amount).toBe(Math.round((acc.contract.total - vat) * p.cost!.reward!.percent) / 100);
  });
  it("an order starts the day its client accepted it, after he opened its page", () => {
    const c = SAMPLE_ITEMS_CONTRACT;
    const day = new Date(c.contract.accepted_at!).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
    expect(c.contract.start_date).toBe(day);
    expect(c.link.first_seen_at! < c.contract.accepted_at!).toBe(true);
  });
});
