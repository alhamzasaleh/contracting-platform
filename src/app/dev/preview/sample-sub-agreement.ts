import type { AgreementTerms, AgreementVersion } from "@/lib/subcontractors/agreement";
import type { SubPortalAgreementDoc } from "@/lib/sub-portal";

/**
 * Piece 5ب's previews: one story per subcontractor of the sample (SC-2026-001 gypsum per m², signed;
 * SC-2026-002 paint lump sum, his remark; SC-2026-003 cameras by the order's stages, waiting for him).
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
  starts_on: "2026-12-11", ends_on: "2026-12-25", warranty_months: 12,
};

/** the versions on the staff cards (newest first) */
export const SAMPLE_AGREEMENT_VERSIONS: Record<string, AgreementVersion[]> = {
  g1: [{ version: 1, status: "signed", sent_at: "2026-11-19T09:00:00Z", signed_at: "2026-11-19T17:40:00Z", signed_name: "خالد سعد القحطاني", user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", remark: null, remark_at: null, withdrawn_reason: null }],
  g2: [{ version: 1, status: "sent", sent_at: "2026-12-14T09:00:00Z", signed_at: null, signed_name: null, user_agent: null, remark: "المبلغ يشمل السقالات؟ ما ذكرتوها", remark_at: "2026-12-14T19:20:00Z", withdrawn_reason: null }],
  g3: [{ version: 1, status: "sent", sent_at: "2026-12-15T10:00:00Z", signed_at: null, signed_name: null, user_agent: null, remark: null, remark_at: null, withdrawn_reason: null }],
};

/** his agreement page (/s/<SC>/<token>/agreement/<SA>) as it opens */
export function sampleAgreementPage(kind: "sent" | "signed" | "remark" | "id" | "items" | "nowarranty"): SubPortalAgreementDoc {
  const terms = kind === "items" ? SAMPLE_AGREEMENT_CAMERAS : kind === "nowarranty" ? SAMPLE_AGREEMENT_PAINT : SAMPLE_AGREEMENT_GYPSUM;
  const signed = kind === "signed";
  return {
    terms, version: 1, status: signed ? "signed" : "sent", sent_at: "2026-12-15T10:00:00Z",
    signed_at: signed ? "2026-12-15T17:40:00Z" : null, signed_name: signed ? "خالد سعد القحطاني" : null, signature: signed ? SIGNATURE : null,
    remark: kind === "remark" ? "المساحة أكثر من 400 م²، الصالة ما انحسبت" : null, remark_at: kind === "remark" ? "2026-12-15T18:05:00Z" : null,
    id_needed: kind === "id",
    // staff raised the price after he signed: his copy marks it
    changed: signed ? [{ field: "rate", from: 15, to: 16 }] : [],
  };
}

export const SAMPLE_AGREEMENT_SIGNATURE = SIGNATURE;
