import { describe, expect, it } from "vitest";
import { subListRows as rowsOn, subListTotals, subListFilter } from "@/lib/subcontractors/list";
import { SAMPLE_SUB_LIST, SAMPLE_SUBS } from "@/app/dev/preview/sample-subs";

// read on 23 Nov (a day after the last payment, 13 days after the by-progress work): nothing is late yet
const subListRows = (d: Parameters<typeof rowsOn>[0]) => rowsOn(d, "2026-11-23");

/* Piece 3 (Abdulaziz's sheet, Dec 2026): one short line per subcontractor, the ones needing action first. */
describe("the subcontractors list", () => {
  const rows = subListRows(SAMPLE_SUBS);

  it("orders by what needs action, then what we owe, then the name; a cancelled voucher counts nowhere", () => {
    expect(rows.map((r) => [r.number, r.balance, r.flag])).toEqual([
      ["SC-2026-002", 4500, "review"],
      ["SC-2026-001", 2400, null],
      ["SC-2026-003", 0, null],
    ]);
    expect(rows.find((r) => r.number === "SC-2026-001")!.paid).toBe(1800);
    expect(rows.find((r) => r.number === "SC-2026-002")!.review).toBe("AD-2026-001");
  });

  it("the header sums only what we owe (an advance to one never lowers what another is owed)", () => {
    expect(subListTotals(rows)).toEqual({ owed: 6900, earned: 11475, paid: 4575 });
    const ahead = rows.map((r) => (r.number === "SC-2026-003" ? { ...r, paid: r.paid + 2220, balance: -2220 } : r));
    expect(subListTotals(ahead).owed).toBe(6900);
  });

  it("a stopped subcontractor goes last and shows only under «موقوفون»; one without agreements says so", () => {
    const data = {
      ...SAMPLE_SUBS,
      subs: [
        ...SAMPLE_SUBS.subs,
        { id: "x", number: "SC-2026-009", name: "أ مقاول موقوف", phone: null, services: [], iban: null, vat_number: null, notes: null, is_active: false },
        { id: "y", number: "SC-2026-010", name: "ب مقاول جديد", phone: "966500000000", services: [], iban: null, vat_number: null, notes: null, is_active: true },
      ],
    };
    const all = subListRows(data);
    expect(all.at(-1)!.number).toBe("SC-2026-009");
    expect(all.find((r) => r.number === "SC-2026-010")!.flag).toBe("none");
    expect(subListFilter(all, "all", "").map((r) => r.number)).not.toContain("SC-2026-009");
    expect(subListFilter(all, "stopped", "").map((r) => r.number)).toEqual(["SC-2026-009"]);
    expect(subListFilter(all, "owed", "").map((r) => r.number)).toEqual(["SC-2026-002", "SC-2026-001"]);
    expect(subListFilter(all, "review", "").map((r) => r.number)).toEqual(["SC-2026-002"]);
  });

  it("search by name, number or phone, Arabic letters and digits folded", () => {
    expect(subListFilter(rows, "all", "الاتقان").map((r) => r.number)).toEqual(["SC-2026-001"]);
    expect(subListFilter(rows, "all", "2026-003").map((r) => r.number)).toEqual(["SC-2026-003"]);
    expect(subListFilter(rows, "all", "٠٥٥١١١٢٢٢٢").map((r) => r.number)).toEqual(["SC-2026-001"]);
  });

  it("a stopped subcontractor still owed money stays in «الكل» and «له رصيد», flagged stopped (Munira)", () => {
    const data = { ...SAMPLE_SUBS, subs: SAMPLE_SUBS.subs.map((s) => (s.number === "SC-2026-001" ? { ...s, is_active: false } : s)) };
    const all = subListRows(data);
    const r = all.find((x) => x.number === "SC-2026-001")!;
    expect(r.flag).toBe("stopped");
    expect(subListFilter(all, "all", "").map((x) => x.number)).toContain("SC-2026-001");
    expect(subListFilter(all, "owed", "").map((x) => x.number)).toEqual(["SC-2026-002", "SC-2026-001"]);
    expect(subListFilter(all, "stopped", "").map((x) => x.number)).toEqual(["SC-2026-001"]);
    // what we owe him is still in the header
    expect(subListTotals(all).owed).toBe(6900);
  });

  it("«دفعة مستحقة من …» is the Riyadh day: due at 01:30 Riyadh on 15 Dec reads 15 Dec (Munira)", () => {
    const g3 = SAMPLE_SUBS.agreements.find((g) => g.schedule === "stages")!;
    const dues = [{ ...g3.dues![0], due_at: "2026-12-14T22:30:00+00:00" }, ...g3.dues!.slice(1)];
    const data = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.map((g) => (g.id === g3.id ? { ...g, dues, payments: [] } : g)) };
    expect(subListRows(data).find((r) => r.number === "SC-2026-003")!.dueSince).toBe("2026-12-15");
  });

  it("a member limited to some projects reads «no agreements on your projects», never «no agreements» (Munira)", () => {
    const data = { ...SAMPLE_SUBS, allProjects: false, agreements: SAMPLE_SUBS.agreements.filter((g) => g.subcontractor_id !== "s2") };
    expect(subListRows(data).find((r) => r.number === "SC-2026-002")!.flag).toBe("noneHere");
  });

  it("weekly (7 days) / by-progress (14 days) owing him with no payment since read «late» — money before a review (Sara)", () => {
    // SC-2026-001: weekly, last paid 22 Nov · SC-2026-002: by progress, work of 10 Nov, never paid
    const on28 = rowsOn(SAMPLE_SUBS, "2026-11-28");
    expect(on28.find((r) => r.number === "SC-2026-001")!.flag).toBe(null);
    const on29 = rowsOn(SAMPLE_SUBS, "2026-11-29");
    expect(on29.find((r) => r.number === "SC-2026-001")).toMatchObject({ flag: "late", lateDays: 7 });
    // the one to review is late too: the money comes first, the review still under «يحتاج إجراء»
    expect(on29.find((r) => r.number === "SC-2026-002")).toMatchObject({ flag: "late", lateDays: 19, review: "AD-2026-001" });
    expect(subListFilter(on29, "review", "").map((r) => r.number)).toEqual(["SC-2026-002", "SC-2026-001"]);
    // paid ahead / settled is never late
    const paidUp = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.map((g) => (g.id === "g1" ? { ...g, payments: [...g.payments, { id: "p9", number: "SP-2026-009", paid_on: "2026-11-23", amount: 2400, method: "cash", reference: null }] } : g)) };
    expect(rowsOn(paidUp, "2026-12-30").find((r) => r.number === "SC-2026-001")!.flag).toBe(null);
  });

  it("the list's preview: a stage payment due first, then the late ones, a stopped one still owed among them, the settled one last", () => {
    const rows = rowsOn(SAMPLE_SUB_LIST, SAMPLE_SUB_LIST.today);
    expect(rows.map((r) => [r.number, r.flag])).toEqual([
      ["SC-2026-007", "due"],
      ["SC-2026-002", "late"],
      ["SC-2026-001", "late"],
      ["SC-2026-004", "stopped"],
      ["SC-2026-006", "none"],
      ["SC-2026-003", null],
      ["SC-2026-005", null],
      ["SC-2026-008", "stopped"],
    ]);
    expect(rows.find((r) => r.number === "SC-2026-005")!.balance).toBe(-1000);
    expect(subListTotals(rows).owed).toBe(4500 + 2400 + 1200 + 1200);
  });
});
