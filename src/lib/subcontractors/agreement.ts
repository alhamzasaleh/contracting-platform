/**
 * Piece 5ب (Abdulaziz's sheet, Dec 2026): the subcontractor's agreement as a document he signs on his page.
 * The database freezes what the document prints (`private.sub_agreement_terms`) into a version when sent; these
 * are the pure rules the screens share: its state, what staff changed after he signed, the payment warning.
 */

/** what the document prints, as frozen by the database */
export type AgreementTerms = {
  number: string;
  org: { name: string; legal_name: string | null; cr_number: string | null; vat_number: string | null; address: string | null; city: string | null; signatory_name: string | null; signatory_title: string | null };
  /** id_number: his ID from his last signature, when he has no unified number */
  sub: { number: string; name: string; cr_number: string | null; phone: string | null; vat_number: string | null; id_number?: string | null };
  project: { contract: string; client: string | null; title: string | null; city: string | null; district: string | null; service: string; service_name_ar: string | null; service_name_en: string | null; items: boolean };
  scope: string;
  supplies: "us" | "sub";
  basis: "lump" | "per_m2";
  rate: number;
  quantity_m2: number | null;
  price_includes_vat: boolean;
  /** registered for VAT on the day it was sent */
  registered: boolean;
  vat_rate: number;
  value: { net: number; vat: number; total: number } | null;
  schedule: "weekly" | "progress" | "stages";
  payday: number;
  dues: { seq: number; percent: number; amount: number; event: string; stage: string | null }[];
  starts_on: string;
  ends_on: string;
  /** 0 = the project has no warranty: never mentioned */
  warranty_months: number;
};

export type AgreementVersion = {
  version: number;
  status: "sent" | "signed" | "withdrawn";
  sent_at: string;
  signed_at: string | null;
  signed_name: string | null;
  user_agent: string | null;
  remark: string | null;
  remark_at: string | null;
  withdrawn_reason: "replaced" | "edited" | "staff" | "cancelled" | null;
};

/** an agreement's number (SA-2026-001) */
export const SUB_AGREEMENT_RE = /^SA-\d{4}-\d{3,6}$/;

/** the terms compared after he signed (the same list as the database's trigger) */
export const SIGNED_TERMS = ["scope", "basis", "rate", "quantity_m2", "price_includes_vat", "schedule", "supplies", "starts_on", "ends_on"] as const;
export type SignedTerm = (typeof SIGNED_TERMS)[number];
export type TermChange = { field: SignedTerm; from: unknown; to: unknown };

/**
 * Agreements made from this moment on are pressed for his signature before he is paid (a warning, never a block);
 * older ones only once they were sent (ق8). Riyadh midnight of the day the piece is published.
 */
export const SUB_AGREEMENT_CUTOFF = "2026-12-17T01:45:00+03:00";

export type SignState =
  /** never sent */
  | "unsigned"
  /** a version waiting for his signature (he may have written a remark on it) */
  | "sent"
  | "remark"
  /** staff edited it before he signed: the version was withdrawn, send it again */
  | "edited"
  /** he signed the latest */
  | "signed"
  /** he signed, then staff changed its terms */
  | "changed";

/** where his agreement stands: the version waiting for him first, else the latest he signed, else the last withdrawn */
export function signState(versions: AgreementVersion[], changed: TermChange[] = []): { state: SignState; pending: AgreementVersion | null; signed: AgreementVersion | null } {
  const byNewest = [...versions].sort((a, b) => b.version - a.version);
  const pending = byNewest.find((v) => v.status === "sent") ?? null;
  const signed = byNewest.find((v) => v.status === "signed") ?? null;
  if (pending) return { state: pending.remark ? "remark" : "sent", pending, signed };
  const last = byNewest[0];
  // the newest withdrawn because staff edited it, after his last signature
  if (last && last.status === "withdrawn" && last.withdrawn_reason === "edited" && (!signed || last.version > signed.version)) return { state: "edited", pending: null, signed };
  if (signed) return { state: changed.length ? "changed" : "signed", pending: null, signed };
  return { state: "unsigned", pending: null, signed: null };
}

const same = (a: unknown, b: unknown) =>
  a === b || (a != null && b != null && typeof a !== "object" && typeof b !== "object" && !Number.isNaN(Number(a)) && Number(a) === Number(b) && String(a).trim() !== "" && String(b).trim() !== "") || (a == null && b == null);

/** what staff changed after he signed: the terms they edited (`terms_edited`) whose value differs from the signed one */
export function termChanges(live: Partial<Record<SignedTerm, unknown>>, signed: Partial<Record<SignedTerm, unknown>> | null, edited: readonly string[] | null | undefined): TermChange[] {
  if (!signed || !edited?.length) return [];
  return SIGNED_TERMS.filter((f) => edited.includes(f) && !same(live[f], signed[f])).map((field) => ({ field, from: signed[field] ?? null, to: live[field] ?? null }));
}

/** the payment dialog's warning (ق8): null = say nothing */
export function payWarning(g: { created_at?: string | null; from_order?: string | null }, versions: AgreementVersion[]): { kind: "unsigned"; sentAt: string } | { kind: "unsent" } | null {
  const { state, pending, signed } = signState(versions);
  if (signed || state === "signed" || state === "changed") return null;
  if (pending) return { kind: "unsigned", sentAt: pending.sent_at };
  // an extra-work order he accepted on his page (piece 4ز): his acceptance is his consent to it
  if (g.from_order) return null;
  // never sent: pressed only for agreements made after the piece was published
  if (g.created_at && new Date(g.created_at).getTime() >= new Date(SUB_AGREEMENT_CUTOFF).getTime()) return { kind: "unsent" };
  if (versions.length) return { kind: "unsent" };
  return null;
}

/** the sign refusals the screens name (`subcontractor_portal_sign_agreement`, `send_sub_agreement`) */
export function agreementError(msg: string | undefined): string {
  const m = msg ?? "";
  if (m.includes("agreement changed")) return "subAgreementChanged";
  if (m.includes("already signed")) return "subAgreementSigned";
  if (m.includes("already remarked")) return "subAgreementRemarked";
  if (m.includes("invalid remark")) return "subAgreementRemark";
  if (m.includes("invalid name")) return "subAgreementName";
  if (m.includes("invalid signature")) return "subAgreementSignature";
  if (m.includes("id required") || m.includes("invalid id")) return "subAgreementId";
  if (m.includes("agreement not found")) return "subAgreementNotFound";
  if (m.includes("agreement sent for signature")) return "agreementKeepParties";
  if (m.includes("project not signed")) return "agreementProjectNotSigned";
  if (m.includes("vat question open")) return "agreementVatOpen";
  if (m.includes("no link")) return "agreementNoLink";
  if (m.includes("subcontractor inactive")) return "subInactive";
  if (m.includes("invalid dates") || m.includes("subcontractor_agreements_dates")) return "agreementDates";
  return "error";
}

/** his end after the project's delivery day (start + duration + accepted additional works): warned when sent, never blocked */
export function endsAfterDelivery(ends: string | null | undefined, delivery: string | null | undefined): boolean {
  return !!ends && !!delivery && ends > delivery;
}
