import type { InvoicesPageData } from "@/lib/data/invoices";

const seller = { name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت للمقاولات", cr_number: "1010123456", vat_number: null, address: "حي العليا، طريق الملك فهد", city: "الرياض", phone: "966500000001" };
const buyer = (name: string) => ({ name, id_number: "1012345678", phone: "966551234567", city: "الرياض", district: "النرجس" });

// piece 4هـ-3: ours to «ورشة اللمسة للدهانات» (VAT-registered) for a repair it declined — settled by offset
const taxSeller = { ...seller, vat_number: "310000000000003" };
const subBuyer = { name: "ورشة اللمسة للدهانات", vat_number: "300987654300003", cr_number: "7001234567", address: "طريق الملك عبدالعزيز، حي الربوة", city: "الرياض" };
export const SAMPLE_SUB_INVOICE = {
  id: "i9", party: "subcontractor" as const, number: "INV-2026-031", kind: "tax" as const, issue_date: "2026-11-14", due_date: "2026-11-14",
  description: "تحميل تكلفة إصلاح عيب في أعمالكم خلال فترة الضمان، مشروع «أبو فهد · مجلس الملقا»، بعد اعتذاركم عن الإصلاح",
  payment: null, seller: taxSeller, buyer: subBuyer, subtotal: 300, vat_percent: 15, vat: 45, total: 345, paid: 0, credited: 0, creditNotes: [],
  contract: "C-2026-002", project: "مجلس الملقا", client: "ورشة اللمسة للدهانات", qoyod: "none" as const, qoyodJob: null, created_at: "2026-11-14T08:10:00Z",
};

/** Preview only: illustrative invoices. */
export const SAMPLE_INVOICES: InvoicesPageData = {
  qoyodEnabled: false,
  vatRegistered: false,
  canFinance: true,
  invoices: [
    { id: "i3", number: "INV-2026-003", kind: "simple", issue_date: "2026-11-20", due_date: "2026-11-27", description: "بعد توريد المواد", payment: { seq: 2, count: 4, label: "بعد توريد المواد", due_event: "material_supply", kind: "schedule" }, seller, buyer: buyer("أبو محمد العتيبي"), subtotal: 18400, vat_percent: 0, vat: 0, total: 18400, paid: 0, contract: "C-2026-004", project: "فيلا النرجس", client: "أبو محمد العتيبي", qoyod: "none", qoyodJob: null },
    { id: "i2", number: "INV-2026-002", kind: "simple", issue_date: "2026-11-02", due_date: "2026-11-09", description: "عند التسليم النهائي", payment: { seq: 4, count: 4, label: "النهائية", due_event: "handover", kind: "schedule" }, seller, buyer: buyer("أم خالد"), subtotal: 9200, vat_percent: 0, vat: 0, total: 9200, paid: 4000, contract: "C-2026-001", project: "فيلا النرجس", client: "أم خالد", qoyod: "none", qoyodJob: null },
    { id: "i1", number: "INV-2026-001", kind: "simple", issue_date: "2026-10-15", due_date: "2026-10-15", description: "عند توقيع العقد", payment: { seq: 1, count: 4, label: "الأولى", due_event: "signing", kind: "schedule" }, seller, buyer: buyer("أبو محمد العتيبي"), subtotal: 18400, vat_percent: 0, vat: 0, total: 18400, paid: 18400, contract: "C-2026-004", client: "أبو محمد العتيبي", qoyod: "none", qoyodJob: null },
    SAMPLE_SUB_INVOICE,
  ],
};
