import { describe, expect, it } from "vitest";
import { subListRows, subListTotals, subListFilter } from "@/lib/subcontractors/list";
import { SAMPLE_SUBS } from "@/app/dev/preview/sample-subs";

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
});

