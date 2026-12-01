import type { InputVatData } from "@/lib/data/input-vat";

/** «ضريبة المشتريات»: an open quarter running, one ended ready to close, one closed (with a late invoice) */
export const SAMPLE_INPUT_VAT: InputVatData = {
  open: 4185,
  recovered: 2850,
  noNumber: 312,
  today: "2026-12-01",
  canManage: true,
  periods: [
    { period: "2026-10-01", amount: 1920, closed: null, late: 0, canClose: false },
    { period: "2026-07-01", amount: 2145, closed: null, late: 0, canClose: true },
    { period: "2026-04-01", amount: 3000, closed: { id: "q2", period: "2026-04-01", expected: 3000, recovered: 2850, recovered_on: "2026-08-20", closed_at: "2026-08-20T09:00:00Z", note: null }, late: 120, canClose: false },
  ],
  projects: [
    { key: "c3", number: "C-2026-003", client: "أبو محمد العتيبي", href: "/contracts/C-2026-003", open: 2460, recovered: 1900 },
    { key: "c1", number: "C-2026-001", client: "أم خالد", href: "/contracts/C-2026-001", open: 1365, recovered: 950 },
    { key: "", number: null, client: null, href: null, open: 360, recovered: 0 },
  ],
};
