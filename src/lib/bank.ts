/**
 * Each document keeps the bank account it was issued with (owner, Nov 2026): a contract / addendum
 * when sent to the client, an invoice when issued (`bank` column, written only by the database —
 * private.document_bank). A draft follows the company's current account.
 */
export type BankFields = { bank_name: string | null; bank_account_name: string | null; bank_iban: string | null };

const NONE: BankFields = { bank_name: null, bank_account_name: null, bank_iban: null };

/** the kept account ({bank_name, account_name, iban}) as the documents read it; anything incomplete = none */
export function snapshotBank(v: unknown): BankFields {
  if (!v || typeof v !== "object") return NONE;
  const b = v as Record<string, unknown>;
  return typeof b.bank_name === "string" && typeof b.account_name === "string" && typeof b.iban === "string"
    ? { bank_name: b.bank_name, bank_account_name: b.account_name, bank_iban: b.iban }
    : NONE;
}

/** the account a document shows: the one it kept once issued, the company's current one while a draft */
export function documentBank(issued: boolean, snapshot: unknown, current: Partial<BankFields>): BankFields {
  if (issued) return snapshotBank(snapshot);
  return { bank_name: current.bank_name ?? null, bank_account_name: current.bank_account_name ?? null, bank_iban: current.bank_iban ?? null };
}

/** a contract is issued once sent (a cancelled one only if it had been sent — then it kept its account) */
export const contractIssued = (status: string, snapshot: unknown) => status === "sent" || status === "accepted" || (status === "cancelled" && snapshot != null);
