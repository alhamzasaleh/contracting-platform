import type { AgreementTerms, AgreementVersion } from "@/lib/subcontractors/agreement";
import type { SubPortalAgreementDoc } from "@/lib/sub-portal";

/**
 * Piece 5ب's previews: one story per agreement, the same on the staff card, his page and the print —
 * SA-2026-001 (gypsum per m²) sent, he wrote a remark instead of signing, his ID asked;
 * SA-2026-002 (paint lump sum, no warranty) a draft that can't be sent while its VAT basis is open;
 * SA-2026-003 (cameras by the order's stages) signed 11 Dec, its end date moved after.
 * SA-2026-004 / 005 carry Abdulaziz's figures (his VAT added on an order; per m² before VAT).
 */
const ORG: AgreementTerms["org"] = {
  name: "مؤسسة لاست كوت", legal_name: "مؤسسة لاست كوت", cr_number: "7012345678", vat_number: "311111111111113",
  address: "حي النرجس، طريق الملك فهد", city: "الرياض", signatory_name: "صالح", signatory_title: "المدير",
};

/** a short drawn line, as his signature pad gives (a PNG data URL) */
const SIGNATURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAAA8CAYAAAAjW/WRAAABY0lEQVR42u3cSW7CQBBAUd8CIXH/azYX8MZyDzW8xVsSTFOfxKHt6/f9XMA9iwACAYGAQEAgIBAQCAgEBAICAQQCAgGBgEBAIHuNBwyKQIQhFDoHMiYyOAIpH8fOxyOQkmEIhatLHFl+NgJJHYdIBFImjorP57+EAkk3rN0jGQsIpNiQdotkbCSQIsPZIZKVwxwyFCfjInk7vBWer1wgkU/wqkQSZUiPHoM4RBL20ztCKM43HGv0MI6GIg7HnHVT5pbjNmh9j73KbuWlv/kMWL/zpqrb+JeEIo4ekXS6vmXq9yniqB9J5wu/Xocijvqvz87jYoF0eTN3vU47je/XPWUgnf8EMLzJt7u7AMlrF8iBTzsDYg3KBeImCHluMmHQN38P4jY6sUOxtgG2mrgRW54r9qznwW/SvXFugiCQyW+khbe+7QIBgYBAAIGAQEAgIBAQCAgEBAICAYGAQACBgEBgoj+m1gVVgcR5mgAAAABJRU5ErkJggg==";

export const SAMPLE_AGREEMENT_GYPSUM: AgreementTerms = {
  number: "SA-2026-001", org: ORG,
  sub: { number: "SC-2026-001", name: "مؤسسة الإتقان للجبس", cr_number: null, phone: "0551112222", vat_number: null },
  project: { contract: "C-2026-003", client: "شركة البناء المتقن", title: "برج الأعمال", city: "الرياض", district: "النرجس", service: "gypsum", service_name_ar: "أسقف وقواطع جبس", service_name_en: "Gypsum ceilings and partitions", items: false },
  scope: "تركيب أسقف الدور الأرضي", supplies: "us", basis: "per_m2", rate: 15, quantity_m2: 400, price_includes_vat: false,
  registered: false, vat_rate: 15, value: { net: 6000, vat: 0, total: 6000 }, schedule: "weekly", payday: 4, dues: [],
  starts_on: "2026-11-20", ends_on: "2026-12-20", warranty_months: 6,
};

export const SAMPLE_AGREEMENT_PAINT: AgreementTerms = {
  ...SAMPLE_AGREEMENT_GYPSUM, number: "SA-2026-002",
  sub: { number: "SC-2026-002", name: "ورشة الألوان", cr_number: "1010456789", phone: "0553334444", vat_number: "300456789100003" },
  project: { contract: "C-2026-005", client: null, title: "فيلا الياسمين", city: "الرياض", district: "الياسمين", service: "exterior", service_name_ar: "دهانات خارجية", service_name_en: "Exterior paint", items: false },
  scope: "دهان الواجهات بالرش", supplies: "sub", basis: "lump", rate: 9000, quantity_m2: null, price_includes_vat: true,
  registered: true, value: { net: 7826.09, vat: 1173.91, total: 9000 }, schedule: "progress",
  starts_on: "2026-12-01", ends_on: "2026-12-31", warranty_months: 0,
};

export const SAMPLE_AGREEMENT_CAMERAS: AgreementTerms = {
  ...SAMPLE_AGREEMENT_GYPSUM, number: "SA-2026-003",
  sub: { number: "SC-2026-003", name: "مؤسسة عدسة رؤيا الأمنية", cr_number: "1010987654", phone: "0554445555", vat_number: "310123456700003" },
  project: { contract: "C-2026-012", client: "أبو محمد العتيبي", title: "كاميرات فيلا النرجس", city: "الرياض", district: "النرجس", service: "items", service_name_ar: "كاميرات وأنظمة أمنية", service_name_en: "Cameras and security systems", items: true },
  scope: "كاميرات وأنظمة أمنية", supplies: "sub", basis: "lump", rate: 5550, quantity_m2: null, price_includes_vat: true,
  registered: true, value: { net: 4826.09, vat: 723.91, total: 5550 }, schedule: "stages",
  dues: [
    { seq: 1, percent: 50, amount: 2775, event: "signing", stage: null },
    { seq: 2, percent: 40, amount: 2220, event: "stage", stage: "توريد الأجهزة" },
    { seq: 3, percent: 10, amount: 555, event: "stage", stage: "التسليم" },
  ],
  starts_on: "2026-12-11", ends_on: "2026-12-31", warranty_months: 12,
};

/** SA-2026-003 as he signed it on 11 Dec: ending the 25th (staff moved it to the 31st after) */
export const SAMPLE_AGREEMENT_CAMERAS_SIGNED: AgreementTerms = { ...SAMPLE_AGREEMENT_CAMERAS, ends_on: "2026-12-25" };

/** an items order priced 6,382.50 with his VAT (5,550 + 832.50), paid 50 / 40 / 10 (Abdulaziz's example ب) */
export const SAMPLE_AGREEMENT_ORDER_VAT: AgreementTerms = {
  ...SAMPLE_AGREEMENT_CAMERAS, number: "SA-2026-004",
  sub: { number: "SC-2026-012", name: "مؤسسة الرؤية الذكية للأنظمة الأمنية", cr_number: "7045678901", phone: "0557778888", vat_number: "310987654300003" },
  project: { ...SAMPLE_AGREEMENT_CAMERAS.project, contract: "C-2026-015", client: "أبو فيصل الدوسري", title: "كاميرات فيلا الملقا", district: "الملقا" },
  rate: 6382.5, value: { net: 5550, vat: 832.5, total: 6382.5 },
  dues: [
    { seq: 1, percent: 50, amount: 3191.25, event: "signing", stage: null },
    { seq: 2, percent: 40, amount: 2553, event: "stage", stage: "توريد الأجهزة" },
    { seq: 3, percent: 10, amount: 638.25, event: "stage", stage: "التسليم" },
  ],
  starts_on: "2026-12-16", ends_on: "2026-12-30",
};

/** a registered subcontractor priced per m² before VAT: 135.85 m² × 12.50 = 1,698.13 + 254.72 = 1,952.85; no warranty */
export const SAMPLE_AGREEMENT_PER_M2_VAT: AgreementTerms = {
  ...SAMPLE_AGREEMENT_GYPSUM, number: "SA-2026-005",
  sub: { number: "SC-2026-013", name: "مؤسسة البياض للدهانات", cr_number: "7034567890", phone: "0556667777", vat_number: "302345678900003" },
  project: { contract: "C-2026-016", client: "أبو ناصر الشهري", title: "ملحق فيلا العارض", city: "الرياض", district: "العارض", service: "interior", service_name_ar: "دهانات داخلية", service_name_en: "Interior paint", items: false },
  scope: "دهان جدران الملحق", supplies: "us", basis: "per_m2", rate: 12.5, quantity_m2: 135.85, price_includes_vat: false,
  registered: true, value: { net: 1698.13, vat: 254.72, total: 1952.85 }, schedule: "weekly",
  starts_on: "2026-12-19", ends_on: "2026-12-24", warranty_months: 0,
};

const REMARK = "المساحة أكثر من 400 م²، الصالة ما انحسبت";

/** the versions on the staff cards (newest first) */
export const SAMPLE_AGREEMENT_VERSIONS: Record<string, AgreementVersion[]> = {
  g1: [{ version: 1, status: "sent", sent_at: "2026-12-15T10:00:00Z", signed_at: null, signed_name: null, user_agent: null, remark: REMARK, remark_at: "2026-12-15T18:05:00Z", withdrawn_reason: null }],
  g2: [],
  g3: [{ version: 1, status: "signed", sent_at: "2026-12-11T10:00:00Z", signed_at: "2026-12-11T18:30:00Z", signed_name: "فهد العتيبي", user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", remark: null, remark_at: null, withdrawn_reason: null }],
};

/**
 * his agreement page (/s/<SC>/<token>/agreement/<SA>) as it opens:
 * "sent" = SA-2026-001 as it stands (his remark said, his ID asked); "fresh" = the same before his remark;
 * "signed" = SA-2026-003, his copy with the end date moved after; "nowarranty" = SA-2026-005 waiting for him.
 */
export function sampleAgreementPage(kind: "sent" | "fresh" | "signed" | "nowarranty"): SubPortalAgreementDoc {
  if (kind === "signed") return {
    terms: SAMPLE_AGREEMENT_CAMERAS_SIGNED, version: 1, status: "signed", sent_at: "2026-12-11T10:00:00Z",
    signed_at: "2026-12-11T18:30:00Z", signed_name: "فهد العتيبي", signature: SIGNATURE, remark: null, remark_at: null,
    id_needed: false, id_number: null, changed: [{ field: "ends_on", from: "2026-12-25", to: "2026-12-31" }],
  };
  if (kind === "nowarranty") return {
    terms: SAMPLE_AGREEMENT_PER_M2_VAT, version: 1, status: "sent", sent_at: "2026-12-16T10:00:00Z",
    signed_at: null, signed_name: null, signature: null, remark: null, remark_at: null, id_needed: false, id_number: null, changed: [],
  };
  const remarked = kind === "sent";
  return {
    terms: SAMPLE_AGREEMENT_GYPSUM, version: 1, status: "sent", sent_at: "2026-12-15T10:00:00Z",
    signed_at: null, signed_name: null, signature: null,
    remark: remarked ? REMARK : null, remark_at: remarked ? "2026-12-15T18:05:00Z" : null,
    id_needed: true, id_number: null, changed: [],
  };
}

export const SAMPLE_AGREEMENT_SIGNATURE = SIGNATURE;
