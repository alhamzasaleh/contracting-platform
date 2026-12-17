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
      // Monday 23 Nov: the work of 10 Nov missed Thursday 12; the work of 22 Nov is paid Thursday 26 (piece 4d)
      ["SC-2026-002", 4500, "late"],
      ["SC-2026-001", 2400, "due"],
      ["SC-2026-003", 0, null],
    ]);
    expect(rows.find((r) => r.number === "SC-2026-001")!.paid).toBe(1800);
    expect(rows.find((r) => r.number === "SC-2026-002")!.review).toBe("AD-2026-001");
  });

  it("the header sums only what we owe (an advance to one never lowers what another is owed)", () => {
    expect(subListTotals(rows)).toEqual({ owed: 6900, ahead: 0, owesUs: 0, earned: 11475, paid: 4575 });
    const ahead = rows.map((r) => (r.number === "SC-2026-003" ? { ...r, paid: r.paid + 2220, balance: -2220, credit: { ahead: 2220, owesUs: 0 } } : r));
    expect(subListTotals(ahead).owed).toBe(6900);
    // what he holds of ours is said apart, never netted (Sara: the header has to add up)
    expect(subListTotals(ahead).ahead).toBe(2220);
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
    // SC-2026-001's remark on his agreement needs action too (piece 5ب)
    expect(subListFilter(all, "review", "").map((r) => r.number)).toEqual(["SC-2026-002", "SC-2026-001"]);
  });

  it("search by name, number or phone, Arabic letters and digits folded", () => {
    expect(subListFilter(rows, "all", "الاتقان").map((r) => r.number)).toEqual(["SC-2026-001"]);
    expect(subListFilter(rows, "all", "2026-003").map((r) => r.number)).toEqual(["SC-2026-003"]);
    expect(subListFilter(rows, "all", "٠٥٥١١١٢٢٢٢").map((r) => r.number)).toEqual(["SC-2026-001"]);
    expect(subListFilter(rows, "all", "055 111 2222").map((r) => r.number)).toEqual(["SC-2026-001"]);
    // a search looks through every subcontractor whatever the chip: a stopped, settled one too (Abdulaziz)
    const list = rowsOn(SAMPLE_SUB_LIST, SAMPLE_SUB_LIST.today);
    expect(subListFilter(list, "all", "SC-2026-008").map((r) => r.number)).toEqual(["SC-2026-008"]);
    expect(subListFilter(list, "owed", "مقاول الجبس").map((r) => r.number)).toEqual(["SC-2026-008"]);
  });

  it("a stopped subcontractor still owed money stays in «الكل» and «له رصيد», his money shown first (Munira)", () => {
    const data = { ...SAMPLE_SUBS, subs: SAMPLE_SUBS.subs.map((s) => (s.number === "SC-2026-001" ? { ...s, is_active: false } : s)) };
    const all = subListRows(data);
    const r = all.find((x) => x.number === "SC-2026-001")!;
    // paid on Thursday 26 Nov; the list adds «موقوف» beside it
    expect(r).toMatchObject({ flag: "due", active: false });
    expect(subListFilter(all, "all", "").map((x) => x.number)).toContain("SC-2026-001");
    expect(subListFilter(all, "owed", "").map((x) => x.number)).toEqual(["SC-2026-002", "SC-2026-001"]);
    expect(subListFilter(all, "stopped", "").map((x) => x.number)).toEqual(["SC-2026-001"]);
    // what we owe him is still in the header
    expect(subListTotals(all).owed).toBe(6900);
  });

  it("a stage payment that fell due (its work line, recorded that day) is paid on the next Thursday (piece 4d)", () => {
    // Monday 14 Dec: the advance fell due and was recorded that day → Thursday 17 Dec
    const g3 = SAMPLE_SUBS.agreements.find((g) => g.schedule === "stages")!;
    const data = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.map((g) => (g.id === g3.id ? { ...g, work: [{ ...g3.work[0], work_date: "2026-12-14", recorded: "2026-12-14" }], payments: [] } : g)) };
    const r = rowsOn(data, "2026-12-15").find((x) => x.number === "SC-2026-003")!;
    expect(r.flag).toBe("due");
    expect(r.pay.next?.payday).toBe("2026-12-17");
  });

  it("a member limited to some projects reads «no agreements on your projects», never «no agreements» (Munira)", () => {
    const data = { ...SAMPLE_SUBS, allProjects: false, agreements: SAMPLE_SUBS.agreements.filter((g) => g.subcontractor_id !== "s2") };
    expect(subListRows(data).find((r) => r.number === "SC-2026-002")!.flag).toBe("noneHere");
  });

  it("Thursday payday: his unpaid work is due on the Thursday after it, late from the Friday — money before a review (piece 4d)", () => {
    // SC-2026-001: the payment covers the work of Sat 21 Nov; the work of Sun 22 Nov (2,400) is paid Thu 26 Nov
    // SC-2026-002: by progress, work of Tue 10 Nov never paid → Thu 12 Nov
    const on26 = rowsOn(SAMPLE_SUBS, "2026-11-26");
    expect(on26.find((r) => r.number === "SC-2026-001")).toMatchObject({ flag: "due", pay: { next: { payday: "2026-11-26", amount: 2400 }, late: null } });
    const on27 = rowsOn(SAMPLE_SUBS, "2026-11-27");
    expect(on27.find((r) => r.number === "SC-2026-001")).toMatchObject({ flag: "late", pay: { late: { since: "2026-11-26", days: 1, amount: 2400 } } });
    // the one to review is late too: the money comes first, the review still under «يحتاج إجراء»
    expect(on27.find((r) => r.number === "SC-2026-002")).toMatchObject({ flag: "late", pay: { late: { since: "2026-11-12", days: 15 } }, review: "AD-2026-001" });
    expect(subListFilter(on27, "review", "").map((r) => r.number)).toEqual(["SC-2026-002", "SC-2026-001"]);
    // paid ahead / settled is never late
    const paidUp = { ...SAMPLE_SUBS, agreements: SAMPLE_SUBS.agreements.map((g) => (g.id === "g1" ? { ...g, payments: [...g.payments, { id: "p9", number: "SP-2026-009", paid_on: "2026-11-23", amount: 2400, method: "cash", reference: null }] } : g)) };
    expect(rowsOn(paidUp, "2026-12-30").find((r) => r.number === "SC-2026-001")!.flag).toBe(null);
  });

  it("the list's preview (Tue 15 Dec): the late ones first, oldest money first among equal flags by balance; then Thursday's; the settled one last", () => {
    const rows = rowsOn(SAMPLE_SUB_LIST, SAMPLE_SUB_LIST.today);
    expect(rows.map((r) => [r.number, r.flag])).toEqual([
      ["SC-2026-002", "late"],
      ["SC-2026-001", "late"],
      // stopped, and still owed for work of 28 Nov: the money shows, not «موقوف» (Munira)
      ["SC-2026-004", "late"],
      // Abu Fahd's painter: 4,500 − 3,500 paid − 300 repair taken off him (piece 4هـ-2) = 700 owed since September
      ["SC-2026-009", "late"],
      // he says SP-2026-004 never reached him: a money dispute, right after late money (Sara, 5أ)
      ["SC-2026-005", null],
      // the advance of Sunday 13 Dec: paid on Thursday 17
      ["SC-2026-007", "due"],
      // his credit note expected on a closed agreement (piece 5ج-2): after the reviews, before what only awaits his signature
      ["SC-2026-014", null],
      // paid in full, then a repair deduction of 180.00 (Sara, 4هـ-2); he gave back 100.00 (SR-2026-001, 5ج-1):
      // 80.00 of ours with nothing of his running to take it from — to collect, above the settled (Sara, 5ج-1 round 2)
      ["SC-2026-010", null],
      // an agreement waiting for his signature (piece 5ب) comes before one with no agreement at all
      ["SC-2026-006", "none"],
      ["SC-2026-003", null],
      ["SC-2026-008", "stopped"],
    ]);
    expect(rows.find((r) => r.number === "SC-2026-010")).toMatchObject({ balance: -80, owesUs: true, collect: true });
    expect(subListFilter(rows, "review", "").some((r) => r.number === "SC-2026-010")).toBe(true);
    expect(rows.find((r) => r.number === "SC-2026-005")!.balance).toBe(-1000);
    // he gave back the advance (SR-2026-003): settled, and his note for 45.00 is expected — «يحتاج إجراء»
    expect(rows.find((r) => r.number === "SC-2026-014")).toMatchObject({ balance: 0, creditDue: { vat: 45, invoice: "F-1207" } });
    expect(subListFilter(rows, "review", "").some((r) => r.number === "SC-2026-014")).toBe(true);
    // «يحتاج إجراء»: late money; Thursday's payment isn't an action on Tuesday (piece 4d)
    expect(subListFilter(rows, "review", "").map((r) => r.number)).toEqual(["SC-2026-002", "SC-2026-001", "SC-2026-004", "SC-2026-009", "SC-2026-005", "SC-2026-014", "SC-2026-010"]);
    expect(rows.find((r) => r.number === "SC-2026-005")!.reported).toBe("SP-2026-004");
    expect(rows.filter((r) => r.reported).map((r) => r.number)).toEqual(["SC-2026-005"]);
    expect(subListFilter(rowsOn(SAMPLE_SUB_LIST, "2026-12-17"), "review", "").map((r) => r.number)).toContain("SC-2026-007");
    expect(subListTotals(rows).owed).toBe(4500 + 2400 + 1200 + 1200 + 700);
    expect(rows.find((r) => r.number === "SC-2026-009")!.balance).toBe(700);
  });

  describe("«late» counts his oldest work the payments haven't covered, only while he is owed (Munira's scenarios)", () => {
    type Ag = (typeof SAMPLE_SUBS.agreements)[number];
    const sub = (id: string, active = true) => ({ id, number: `SC-2026-0${id}`, name: id, phone: "966500000090", services: [], iban: null, vat_number: null, notes: null, is_active: active });
    const ag = (id: string, schedule: Ag["schedule"], work: [string, number][], pays: [string, number][], extra: Partial<Ag> = {}): Ag => ({
      id, subcontractor_id: "90", contract_id: "k0", scope: "", basis: "lump", rate: 0, quantity_m2: null, schedule, status: "active", auto_progress: false,
      work: work.map(([d, a], i) => ({ id: `${id}w${i}`, work_date: d, quantity_m2: null, percent: null, amount: a, note: null, auto: false })),
      payments: pays.map(([d, a], i) => ({ id: `${id}p${i}`, number: "SP-2026-099", paid_on: d, amount: a, method: "cash", reference: null })),
      ...extra,
    });
    const one = (agreements: Ag[], active = true) => rowsOn({ subs: [sub("90", active)], agreements, allProjects: true }, "2026-12-15")[0];

    it("new work after an old payment in full is due on Thursday, never late", () => {
      expect(one([ag("g", "weekly", [["2026-12-01", 1000], ["2026-12-14", 500]], [["2026-12-03", 1000]])])).toMatchObject({ flag: "due", pay: { late: null, next: { payday: "2026-12-17", amount: 500 } } });
    });
    it("old work with a token payment yesterday is still late: since Thursday 5 Nov (40 days)", () => {
      expect(one([ag("g", "progress", [["2026-11-01", 9000]], [["2026-12-14", 100]])])).toMatchObject({ flag: "late", pay: { late: { since: "2026-11-05", days: 40, amount: 8900 } } });
    });
    it("paid yesterday on one agreement, owed since Wed 25 Nov on another: late since Thu 26 Nov (19 days)", () => {
      expect(one([ag("a", "weekly", [["2026-12-13", 500]], [["2026-12-14", 500]]), ag("b", "weekly", [["2026-11-25", 1000]], [])])).toMatchObject({ flag: "late", pay: { late: { days: 19 } } });
    });
    it("below zero because of a repair cost taken off him: «لنا عنده», not «دفعات مقدمة» (piece 4هـ-2, case 5)", () => {
      const bc = (amount: number) => ({ backcharges: [{ id: "b", amount, status: "approved" as const, maintenance: "MR-2026-014", on: "2026-12-14", cancelled_on: null }] });
      const owes = one([ag("a", "weekly", [["2026-12-01", 300]], [["2026-12-02", 300]], bc(180) as never)]);
      expect(owes).toMatchObject({ balance: -180, owesUs: true });
      expect(one([ag("a", "weekly", [["2026-12-01", 300]], [["2026-12-02", 480]])])).toMatchObject({ balance: -180, owesUs: false });
    });
    it("the header says deductions they owe apart from money paid ahead (Sara, 4هـ-2)", () => {
      const bc = { backcharges: [{ id: "b", amount: 180, status: "approved" as const, maintenance: "MR-2026-014", on: "2026-12-14", cancelled_on: null }] };
      const rows = [one([ag("a", "weekly", [["2026-12-01", 300]], [["2026-12-02", 300]], bc as never)]), one([ag("a", "weekly", [["2026-12-01", 300]], [["2026-12-02", 480]])])];
      expect(subListTotals(rows)).toMatchObject({ ahead: 180, owesUs: 180 });
    });
    it("a balance of −200 made of 100 paid ahead and 100 of deductions is said as both (Munira / Sara, round 3)", () => {
      const bc = { backcharges: [{ id: "b", amount: 100, status: "approved" as const, maintenance: "MR-2026-014", on: "2026-12-14", cancelled_on: null }] };
      const r = one([ag("a", "weekly", [["2026-12-01", 300]], [["2026-12-02", 400]], bc as never)]);
      expect(r).toMatchObject({ balance: -200, credit: { ahead: 100, owesUs: 100 } });
      expect(subListTotals([r])).toMatchObject({ ahead: 100, owesUs: 100 });
    });
    it("paid ahead overall is never late, nor under «يحتاج إجراء»", () => {
      const r = one([ag("a", "weekly", [["2026-11-01", 1000]], [["2026-11-02", 6000]]), ag("b", "weekly", [["2026-11-20", 1000]], [])]);
      expect(r).toMatchObject({ flag: null, balance: -4000 });
      expect(subListFilter([r], "review", "")).toEqual([]);
    });
    it("every schedule alike: the oldest payday that passed counts (Thu 10 Dec: 5 days)", () => {
      expect(one([ag("p", "progress", [["2026-12-05", 1000]], []), ag("w", "weekly", [["2026-12-07", 500]], [])])).toMatchObject({ flag: "late", pay: { late: { since: "2026-12-10", days: 5, amount: 1500 } } });
    });
    it("a closed agreement still owing him counts: since Thu 8 Oct", () => {
      expect(one([ag("g", "weekly", [["2026-10-01", 1000]], [], { status: "closed" })])).toMatchObject({ flag: "late", pay: { late: { since: "2026-10-08", days: 68 } } });
    });
    it("a stopped subcontractor with a stage payment unpaid shows the money and is under «يحتاج إجراء»", () => {
      const r = one([ag("g", "stages", [["2026-12-01", 1000]], [], { dues: [{ seq: 1, percent: 100, amount: 1000, event: "signing", stage: null, due_at: "2026-12-01T10:00:00Z" }] })], false);
      expect(r).toMatchObject({ flag: "late", pay: { late: { since: "2026-12-03" } }, active: false });
      expect(subListFilter([r], "review", "")).toHaveLength(1);
      expect(subListFilter([r], "all", "")).toHaveLength(1);
    });
  });
});

describe("no contact phone (piece 4a)", () => {
  it("a subcontractor working on a project with no phone WhatsApp can reach is marked", () => {
    const base = SAMPLE_SUBS.subs.find((s) => SAMPLE_SUBS.agreements.some((g) => g.subcontractor_id === s.id && g.status === "active"))!;
    const at = (phone: string | null) => {
      const data = { ...SAMPLE_SUBS, subs: SAMPLE_SUBS.subs.map((s) => (s.id === base.id ? { ...s, phone } : s)) };
      return subListRows(data).find((r) => r.id === base.id)!.noPhone;
    };
    expect(at(null)).toBe(true);
    expect(at("0112345678")).toBe(true);
    expect(at("966551234567")).toBe(false);
  });
  it("one with no running agreement isn't marked", () => {
    const data = { ...SAMPLE_SUBS, agreements: [], subs: SAMPLE_SUBS.subs.map((s) => ({ ...s, phone: null })) };
    expect(subListRows(data).every((r) => !r.noPhone)).toBe(true);
  });
});

describe("no contact phone: review fixes (Sara / Munira)", () => {
  const base = SAMPLE_SUBS.subs.find((s) => SAMPLE_SUBS.agreements.some((g) => g.subcontractor_id === s.id && g.status === "active"))!;
  const rowsWith = (over: Partial<(typeof SAMPLE_SUBS.subs)[number]>, agreements = SAMPLE_SUBS.agreements) =>
    subListRows({ ...SAMPLE_SUBS, agreements, subs: SAMPLE_SUBS.subs.map((s) => (s.id === base.id ? { ...s, ...over } : s)) });
  it("a closed agreement still owing him money: «paid» messages reach him too, so he is marked", () => {
    const closed = SAMPLE_SUBS.agreements.map((g) => (g.subcontractor_id === base.id ? { ...g, status: "closed" as const } : g));
    const r = rowsWith({ phone: null }, closed).find((x) => x.id === base.id)!;
    if (r.balance > 0.005) expect(r.noPhone).toBe(true);
    else expect(r.noPhone).toBe(false);
  });
  it("marked ones are under «يحتاج إجراء», after the money", () => {
    const rows = rowsWith({ phone: null });
    expect(subListFilter(rows, "review", "").some((x) => x.id === base.id)).toBe(true);
  });
  it("a stopped subcontractor isn't marked", () => {
    expect(rowsWith({ phone: null, is_active: false }).find((x) => x.id === base.id)!.noPhone).toBe(false);
  });
});
