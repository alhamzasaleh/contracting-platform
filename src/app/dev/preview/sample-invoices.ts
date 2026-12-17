import type { InvoicesPageData } from "@/lib/data/invoices";

// one seller across the previews (the subcontractor page and statement name the same company — Sara)
const seller = { name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: null, address: "حي النرجس، طريق الملك فهد", city: "الرياض", phone: "966500000001" };
const buyer = (name: string) => ({ name, id_number: "1012345678", phone: "966551234567", city: "الرياض", district: "النرجس" });

// piece 4هـ-3: ours to «ورشة اللمسة للدهانات» (VAT-registered) for a repair it declined — settled by offset
const taxSeller = { ...seller, vat_number: "311111111111113" };
const subBuyer = { name: "ورشة اللمسة للدهانات", vat_number: "300987654300003", cr_number: "7001234567", address: "طريق الملك عبدالعزيز، حي الربوة", city: "الرياض" };
export const SAMPLE_SUB_INVOICE = {
  id: "i9", party: "subcontractor" as const, number: "INV-2026-008", kind: "tax" as const, issue_date: "2026-12-07", due_date: "2026-12-07",
  description: "تحميل تكلفة إصلاح عيب في أعمالكم خلال فترة الضمان، مشروع «أبو فهد · مجلس الملقا»، بعد اعتذاركم عن الإصلاح",
  payment: null, seller: taxSeller, buyer: subBuyer, subtotal: 300, vat_percent: 15, vat: 45, total: 345, paid: 0, credited: 0, creditNotes: [],
  contract: "C-2026-002", project: "مجلس الملقا", client: "ورشة اللمسة للدهانات", qoyod: "none" as const, qoyodJob: null, created_at: "2026-12-07T08:10:00Z",
};
/** the one cancelled after approval (the crack came from the wall): its whole credit note CN-2026-002 */
export const SAMPLE_SUB_INVOICE_CANCELLED = {
  ...SAMPLE_SUB_INVOICE, id: "i8", number: "INV-2026-007", issue_date: "2026-11-20", due_date: "2026-11-20",
  description: "تحميل تكلفة إصلاح عيب في أعمالكم خلال فترة الضمان، مشروع «أبو فهد · مجلس الملقا»، بعد اعتذاركم عن الإصلاح",
  subtotal: 60, vat: 9, total: 69, credited: 69, creditNotes: [{ number: "CN-2026-002", amount: 69, paid_on: "2026-11-24" }], created_at: "2026-11-20T08:10:00Z",
};
/** its credit note (`/dev/preview/print/credit-notes/CN-2026-002`) — the subcontractor's own reason, never a measurement */
export const SAMPLE_SUB_CREDIT_NOTE = {
  ...SAMPLE_SUB_INVOICE_CANCELLED, id: "cn2", number: "CN-2026-002", issue_date: "2026-11-24", invoice: "INV-2026-007",
  description: "إلغاء تحميل تكلفة الإصلاح: الشق من الجدار نفسه، مو من الدهان", credited: 0, creditNotes: [],
};

/** Preview only: illustrative invoices. */
export const SAMPLE_INVOICES: InvoicesPageData = {
  qoyodEnabled: false,
  vatRegistered: false,
  canFinance: true,
  invoices: [
    { id: "i3", number: "INV-2026-003", kind: "simple", issue_date: "2026-11-16", due_date: "2026-11-23", description: "بعد توريد المواد", payment: { seq: 2, count: 4, label: "بعد توريد المواد", due_event: "material_supply", kind: "schedule" }, seller, buyer: buyer("أبو محمد العتيبي"), subtotal: 18400, vat_percent: 0, vat: 0, total: 18400, paid: 0, contract: "C-2026-004", project: "فيلا النرجس", client: "أبو محمد العتيبي", qoyod: "none", qoyodJob: null },
    { id: "i2", number: "INV-2026-002", kind: "simple", issue_date: "2026-11-02", due_date: "2026-11-09", description: "عند التسليم النهائي", payment: { seq: 4, count: 4, label: "النهائية", due_event: "handover", kind: "schedule" }, seller, buyer: buyer("أم خالد"), subtotal: 9200, vat_percent: 0, vat: 0, total: 9200, paid: 4000, contract: "C-2026-001", project: "فيلا النرجس", client: "أم خالد", qoyod: "none", qoyodJob: null },
    { id: "i1", number: "INV-2026-001", kind: "simple", issue_date: "2026-10-15", due_date: "2026-10-15", description: "عند توقيع العقد", payment: { seq: 1, count: 4, label: "الأولى", due_event: "signing", kind: "schedule" }, seller, buyer: buyer("أبو محمد العتيبي"), subtotal: 18400, vat_percent: 0, vat: 0, total: 18400, paid: 18400, contract: "C-2026-004", client: "أبو محمد العتيبي", qoyod: "none", qoyodJob: null },
    SAMPLE_SUB_INVOICE,
    SAMPLE_SUB_INVOICE_CANCELLED,
  ],
};
