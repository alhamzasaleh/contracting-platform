import { z } from "zod";
import { TOKEN_RE } from "@/lib/portal-token";
import { normalizeIban } from "@/lib/validation/iban";
import { num } from "@/lib/validation/numbers";

/**
 * Transfer receipts from the client page (owner, Nov 2026). The client uploads the bank's receipt for a
 * payment asked for; the AI reads it (src/lib/ai/transfer.ts); the app — never the AI — compares it with
 * what he typed and with the company's account. Nothing is recorded until finance confirms
 * (public.confirm_transfer_proof). Pure: shared by the server action, the screens and the tests.
 */

/** the flags finance sees (the database adds duplicate_file / duplicate_reference / over_due itself) */
export const TRANSFER_FLAGS = ["not_receipt", "unreadable", "amount_differs", "date_differs", "reference_differs", "iban_differs", "not_successful", "other_currency", "duplicate_file", "duplicate_reference", "over_due"] as const;
export type TransferFlag = (typeof TRANSFER_FLAGS)[number];

/** what the AI is asked to return (structured output) */
export const transferReadSchema = z.object({
  is_receipt: z.boolean().describe("true only for a bank transfer receipt / confirmation (not an invoice, a chat screenshot or anything else)"),
  status: z.enum(["success", "pending", "failed", "unknown"]).describe("the transfer's state as printed"),
  amount: z.number().nullable().describe("the amount transferred, as printed"),
  currency: z.string().nullable().describe("ISO code, e.g. SAR"),
  date: z.string().nullable().describe("the transfer date, YYYY-MM-DD (Gregorian)"),
  reference: z.string().nullable().describe("the bank's reference / transaction number"),
  beneficiary_iban: z.string().nullable().describe("the receiving IBAN or account exactly as printed, masked characters kept as *"),
  beneficiary_name: z.string().nullable().describe("the receiving account holder as printed"),
});
export type TransferRead = z.infer<typeof transferReadSchema>;

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const realDay = (d: string | null) => (d && DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d ? d : null);
const short = (s: string | null | undefined, max: number) => {
  const v = (s ?? "").trim();
  return v && v.length <= max ? v : null;
};

/** keeps plausible values only (a reading is a hint, never trusted as is) */
export function cleanTransferRead(r: TransferRead): TransferRead {
  return {
    is_receipt: r.is_receipt === true,
    status: (["success", "pending", "failed", "unknown"] as const).includes(r.status) ? r.status : "unknown",
    amount: typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount > 0 && r.amount < 1e9 ? Math.round(r.amount * 100) / 100 : null,
    currency: short(r.currency, 8)?.toUpperCase() ?? null,
    date: realDay(r.date),
    reference: short(r.reference, 80),
    beneficiary_iban: short(r.beneficiary_iban, 60),
    beneficiary_name: short(r.beneficiary_name, 160),
  };
}

/** what the client's form is filled with (he can change it) */
export function prefillFromRead(r: TransferRead | null): { amount: number | null; date: string | null; reference: string | null } {
  if (!r || !r.is_receipt) return { amount: null, date: null, reference: null };
  const sar = !r.currency || r.currency === "SAR";
  return { amount: sar ? r.amount : null, date: r.date, reference: r.reference };
}

/**
 * Is the receipt's beneficiary our account? The full IBAN, or — banks mask the middle — the digits
 * still visible at its end (4 at least). null = nothing readable to compare.
 */
export function ibanMatches(read: string | null, ours: string): boolean | null {
  if (!read) return null;
  const mine = normalizeIban(ours);
  // banks mask the middle with *, X or dots
  const clean = normalizeIban(read.replace(/[•·∙●Xx]/g, "*"));
  if (!clean.includes("*") && /^SA\d{22}$/.test(clean)) return clean === mine;
  const tail = clean.split("*").pop() ?? "";
  if (!/^\d{4,}$/.test(tail)) return null;
  return mine.endsWith(tail);
}

const refKey = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** differences finance is warned about (never a refusal) */
export function transferFlags(read: TransferRead | null, typed: { amount: number; date: string; reference: string | null }, iban: string | null): TransferFlag[] {
  if (!read) return ["unreadable"];
  if (!read.is_receipt) return ["not_receipt"];
  const out: TransferFlag[] = [];
  if (read.status === "pending" || read.status === "failed") out.push("not_successful");
  if (iban && ibanMatches(read.beneficiary_iban, iban) === false) out.push("iban_differs");
  if (read.amount == null && read.date == null) return [...out, "unreadable"];
  if (read.currency && read.currency !== "SAR") out.push("other_currency");
  else if (read.amount != null && Math.abs(read.amount - typed.amount) > 0.5) out.push("amount_differs");
  if (read.date && read.date !== typed.date) out.push("date_differs");
  if (read.reference && typed.reference && refKey(read.reference) !== refKey(typed.reference)) out.push("reference_differs");
  return out;
}

const NUMBER_RE = /^[A-Z]{1,3}-\d{4}-\d{3,6}$/;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** a payment's id, or 'ad:<addendum id>' (the app's key for additional works) */
export const TARGET_RE = new RegExp(`^(ad:)?${UUID}$`);

export const transferSendSchema = z
  .object({
    number: z.string().regex(NUMBER_RE),
    token: z.string().regex(TOKEN_RE),
    target: z.string().regex(TARGET_RE),
    amount: num({ min: 0.01, max: 999_999_999 }),
    date: z.string().regex(DAY),
    reference: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(80).nullable()),
  })
  .strict();

/** a receipt as staff see it */
export type TransferProofItem = {
  id: string;
  target: string;
  amount: number;
  date: string;
  reference: string | null;
  flags: TransferFlag[];
  status: "pending" | "confirmed" | "rejected";
  reason: string | null;
  created_at: string;
  /** when finance confirmed / rejected it */
  decided_at?: string | null;
  /** confirmed: true = the money was recorded from it; false = closed, the money was recorded already */
  recorded?: boolean | null;
  file_type: string;
  /** attached by staff when recording the money (owner, Dec 2026), not sent by the client */
  by_staff?: boolean;
  /** what the AI read (amount / date / reference / beneficiary), for comparing */
  read: Pick<TransferRead, "amount" | "date" | "reference" | "beneficiary_iban" | "beneficiary_name"> | null;
};

/** a receipt as the client sees it on his page (named after its payment, also once paid) */
export type PortalTransferProof = {
  target: string; amount: number; date: string; reference: string | null; status: "pending" | "confirmed" | "rejected"; reason: string | null; created_at: string;
  label?: string | null; kind?: "schedule" | "measurement" | "addendum" | null;
  /** the payment's parts, to name it in the page's language (Dec 2026) */
  seq?: number | null; due_event?: string | null; name?: string | null;
  /** confirmed without recording: the money had been recorded already */
  recorded?: boolean | null;
};

/** an AI reading that failed is kept as {failed: true} (it counts against the day's readings) */
export const asRead = (v: unknown): TransferRead | null => (v && typeof v === "object" && !("failed" in v) ? (v as TransferRead) : null);

/** pages in a PDF, roughly (page objects); a receipt is one or two pages — more is never sent to the AI */
export function pdfPages(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  return (text.match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length;
}

/** the receipts of one payment row (contract payments by id, additional works as 'ad:<id>') */
export const proofsFor = <T extends { target: string }>(proofs: T[], target: string | null | undefined) => (target ? proofs.filter((p) => p.target === target) : []);
