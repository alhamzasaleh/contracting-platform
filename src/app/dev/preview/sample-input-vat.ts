import type { InputVatData } from "@/lib/data/input-vat";

/**
 * «ضريبة المشتريات»: an open quarter running (with a subcontractor's voucher carrying his invoice, one to
 * review), one ended ready to close, one closed (with a late invoice); a voucher without his invoice and one
 * before the company's registration said apart (piece 2c-1).
 */
export const SAMPLE_INPUT_VAT: InputVatData = {
  open: 4185,
  recovered: 2850,
  noNumber: 312,
  noInvoice: { amount: 450, count: 1, subs: [{ number: "SC-2026-002", name: "ورشة الألوان", href: "/projects/subcontractors/SC-2026-002" }] },
  beforeReg: 230,
  today: "2026-12-16",
  canManage: true,
  creditsDue: { vat: 45, subs: ["مؤسسة الجبس الحديث"] },
  periods: [
    { period: "2026-10-01", amount: 1920, subs: 900, review: 1, reviewSubs: [{ number: "SC-2026-003", name: "مؤسسة عدسة رؤيا الأمنية", href: "/projects/subcontractors/SC-2026-003" }], credits: -45, closed: null, late: 0, canClose: false },
    { period: "2026-07-01", amount: 2145, subs: 0, review: 0, reviewSubs: [], credits: 0, closed: null, late: 0, canClose: true },
    { period: "2026-04-01", amount: 3000, subs: 600, review: 0, reviewSubs: [], credits: 0, closed: { id: "q2", period: "2026-04-01", expected: 3000, expected_subs: 600, recovered: 2850, recovered_on: "2026-08-20", closed_at: "2026-08-20T09:00:00Z", note: null }, late: 120, canClose: false },
  ],
  projects: [
    { key: "c3", number: "C-2026-003", client: "شركة البناء المتقن · مجلس السهلي", href: "/projects/C-2026-003", open: 2460, recovered: 1900 },
    { key: "c1", number: "C-2026-001", client: "أم خالد · فيلا النرجس", href: "/projects/C-2026-001", open: 1365, recovered: 950 },
    { key: "", number: null, client: null, href: null, open: 360, recovered: 0 },
  ],
};
