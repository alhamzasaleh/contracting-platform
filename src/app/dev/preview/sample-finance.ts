import type { OwnerFinance, PaymentRow } from "@/lib/data/finance";
import { weeklyForecast } from "@/lib/finance";

const today = "2026-11-23";
const payments: PaymentRow[] = [
  { id: "p1", contract_id: "k0", contract: "C-2026-003", client: "شركة البناء المتقن", seq: 1, label: "عند توقيع العقد", amount: 12000, paid: 12000, outstanding: 0, status: "paid", requested_at: "2026-11-19T10:00:00Z", expected: today, paid_at: "2026-11-19", late: false },
  { id: "p2", contract_id: "k0", contract: "C-2026-003", client: "شركة البناء المتقن", seq: 2, label: "بعد تقفيل الألواح", amount: 9000, paid: 0, outstanding: 9000, status: "requested", requested_at: "2026-11-10T10:00:00Z", expected: today, paid_at: null, late: true, client_phone: "966551234567" },
  // received by the client and asked for, but payment 2 is still to pay: recorded after it (batch 10 review)
  { id: "p3", contract_id: "k0", contract: "C-2026-003", client: "شركة البناء المتقن", seq: 3, label: "تركيب الألواح", amount: 9000, paid: 0, outstanding: 9000, status: "requested", requested_at: "2026-11-28T10:00:00Z", expected: "2026-12-05", paid_at: null, late: false, due_event: "stage", waitsFor: 2, client_phone: "966551234567" },
  { id: "p4", contract_id: "k2", contract: "C-2026-005", client: "فيلا الياسمين", seq: 1, label: "عند توقيع العقد", amount: 8000, paid: 5000, outstanding: 3000, status: "requested", requested_at: "2026-11-20T10:00:00Z", expected: today, paid_at: "2026-11-21", late: false, client_phone: "966551234568" },
  { id: "p6", contract_id: "k2", contract: "C-2026-005", client: "فيلا الياسمين", seq: 2, label: "بعد توريد المواد", amount: 4000, paid: 0, outstanding: 4000, status: "pending", requested_at: null, expected: "2026-11-28", paid_at: null, late: false, due_event: "material_supply", requestable: true, waitsFor: 1 },
  { id: "p5", contract_id: "k2", contract: "C-2026-005", client: "فيلا الياسمين", seq: 3, label: "عند التسليم النهائي", amount: 12000, paid: 0, outstanding: 12000, status: "pending", requested_at: null, expected: "2026-12-26", paid_at: null, late: false, waitsFor: 1 },
];
const inflows = payments.filter((p) => p.outstanding > 0).map((p) => ({ date: p.expected, amount: p.outstanding, label: `${p.client} · ${p.label}`, kind: "client" }));
const outflows = [
  { date: "2026-11-27", amount: 28500, label: "salaries", kind: "payroll" },
  { date: "2026-12-27", amount: 28500, label: "salaries", kind: "payroll" },
  { date: "2027-01-27", amount: 28500, label: "salaries", kind: "payroll" },
  // subcontractors on their payday (piece 4d): what is late on today, the rest on Thursday 26 Nov / 3 Dec
  { date: today, amount: 2400, label: "late", kind: "subcontractors" },
  { date: "2026-11-26", amount: 4500, label: "payday", kind: "subcontractors" },
  { date: "2026-12-03", amount: 2553, label: "payday", kind: "subcontractors" },
];

export const SAMPLE_FINANCE: OwnerFinance = {
  today,
  orgName: "مؤسسة لاست كوت",
  cash: {
    payday: 27,
    subPayday: 4,
    // one story with the petty-cash page (cash sheet piece 2): Ahmed was topped up 1,000 from the bank and spent
    // 325 → 675 in hand; Saad got 500 from the box and spent 700 → we owe him 200 (not cash).
    // total = bank 25,500 + box 1,850 + custody 675 = 28,025
    total: 28025,
    bank: {
      opening: 23500, on: "2026-11-15", inflow: 12000, outflow: 10000, now: 25500, more: 0,
      moves: [
        { day: "2026-11-22", account: "bank", amount: -9000, kind: "payroll", number: "2026-11", href: "/print/payroll/2026-11" },
        { day: "2026-11-20", account: "bank", amount: -1000, kind: "petty_topup", number: null, href: "/purchases/petty-cash" },
        { day: "2026-11-20", account: "bank", amount: 12000, kind: "receipt", number: "RV-2026-004", href: "/receipt" },
      ],
    },
    box: {
      opening: 2800, on: "2026-11-15", inflow: 0, outflow: 950, now: 1850, more: 0,
      moves: [
        { day: "2026-11-23", account: "cash", amount: -500, kind: "petty_topup", number: null, href: "/purchases/petty-cash" },
        { day: "2026-11-22", account: "cash", amount: -450, kind: "purchase", number: "PO-2026-005", href: "/purchases/detail" },
      ],
    },
    unboxed: null,
    custody: { holders: [{ id: "a1", name: "أحمد سالم", balance: 675 }, { id: "a2", name: "سعد الحربي", balance: -200 }], held: 675, owed: 200, split: null, href: "/purchases/petty-cash" },
  },
  kpis: { outstanding: 12000, collectedMonth: 17000, dueSoon: 21000, activeProjects: 2, payroll: 28500 },
  // starts at the cash total; Saad is paid back his 200 today
  forecast: weeklyForecast(28025, inflows, [...outflows, { date: today, amount: 200, label: "سعد الحربي", kind: "petty" }], today, 12),
  receivables: [
    { client: "شركة البناء المتقن", outstanding: 9000, paid: 12000, total: 21000 },
    { client: "فيلا الياسمين", outstanding: 3000, paid: 5000, total: 8000 },
  ],
  ageing: { "0_30": 12000, "31_60": 0, "61_90": 0, "90_plus": 0 },
  payments,
  profits: [
    { id: "k0", number: "C-2026-003", client: "شركة البناء المتقن", service: "gypsum", revenue: 30000, estimatedCost: 21000, actualCost: 17050, expected: 9000, actual: 12950, expectedMargin: 30, actualMargin: 43.2, losing: false, progress: 52, month: "2026-11" },
    { id: "k2", number: "C-2026-005", client: "فيلا الياسمين", service: "exterior", revenue: 20000, estimatedCost: 14400, actualCost: 15800, expected: 5600, actual: 4200, expectedMargin: 28, actualMargin: 21, losing: false, progress: 100, month: "2026-11" },
    { id: "k1", number: "C-2026-004", client: "أبو محمد العتيبي", service: "interior", revenue: 16258, estimatedCost: 11700, actualCost: 4100, expected: 4558, actual: 12158, expectedMargin: 28, actualMargin: 74.8, losing: false, progress: 10, month: "2026-11" },
  ],
  delayed: [{ number: "C-2026-005", client: "فيلا الياسمين", due: "2026-11-11", days: 12, progress: 92 }],
  overBudget: [{ number: "C-2026-003", client: "شركة البناء المتقن", ratio: 1.09 }],
  approvals: [
    { id: "ap1", kind: "purchase_limit", entity: "purchase", entity_id: "x", details: { number: "PO-2026-003", total: 7245, pay_now_on: "2026-11-22", pay_now_from: "cash" }, created_at: "2026-11-22T10:00:00Z", link: "/purchases/detail" },
    { id: "ap4", kind: "quote_margin", entity: "quote", entity_id: "w", details: { number: "Q-2026-011", margin: 25.4, minMargin: 20, lines: [{ name: "تركيب وبرمجة وتشغيل", price: 480, computed: 625, margin: 6.25 }] }, created_at: "2026-11-22T12:30:00Z", link: null },
    // a repair cost to take off a subcontractor who declined the warranty request (piece 4هـ-2)
    { id: "ap5", kind: "sub_backcharge", entity: "backcharge", entity_id: "bc2", details: { number: "MR-2026-014", title: "ورشة اللمسة للدهانات", total: 480, contract: "C-2026-002", project: "أبو فهد · مجلس الملقا", reason: "مسافر هالأسبوع", note: "يومين عامل × 180 + مواد 120" }, created_at: "2026-12-15T11:00:00Z", link: "/maintenance?r=MR-2026-014" },
    { id: "ap3", kind: "addendum", entity: "addendum", entity_id: "z", details: { number: "AD-2026-002", title: "دهان سقف الملحق", total: 1400 }, created_at: "2026-11-22T13:00:00Z", link: null },
  ],
  teamCost: { monthly: 28500, allocated: 16200, toDate: 21900, unabsorbed: 5700 },
  rewards: { due: 2300, dueCount: 1, expected: 6000 },
  canManage: true,
  canDecide: true,
  links: { contracts: true, projects: true, costs: true, schedule: true },
};
