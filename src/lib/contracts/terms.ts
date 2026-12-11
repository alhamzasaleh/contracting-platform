import { z } from "zod";

/**
 * Editable contract clauses (owner, Nov 2026). The standard clauses stay in
 * their legal order; the owner can hide one, rename it, replace its text, and add
 * his own clauses after any of them. Tables (scope, specifications, payments)
 * always come from the frozen quote. Texts may use placeholders that are filled
 * from the contract: {client} {contract} {quote} {total} {start} {end} {days} {warranty} {city} {period}.
 */
export const CLAUSE_KEYS = [
  "annex", "scope", "specs", "value", "payments", "duration", "first", "second", "handover",
  "additional", "warranty", "termination", "force", "notices", "law", "extra", "signing",
] as const;
export type ClauseKey = (typeof CLAUSE_KEYS)[number];

export const PLACEHOLDERS = ["client", "contract", "quote", "total", "start", "end", "days", "warranty", "city", "period"] as const;

const text = (max: number) => z.string().trim().max(max);
export const clauseOverrideSchema = z.object({ title: text(120).nullable().optional(), body: text(4000).nullable().optional(), hidden: z.boolean().optional() }).strict();
export const customClauseSchema = z.object({ id: z.string().regex(/^[a-z0-9-]{4,40}$/), title: text(120).min(1), body: text(4000).min(1), after: z.enum(CLAUSE_KEYS) }).strict();
export const termsSchema = z
  .object({
    overrides: z.partialRecord(z.enum(CLAUSE_KEYS), clauseOverrideSchema).optional(),
    custom: z.array(customClauseSchema).max(30).optional(),
  })
  .strict();
export type ContractTermsConfig = z.infer<typeof termsSchema>;
export type CustomClause = z.infer<typeof customClauseSchema>;

/** Replace {placeholders} with the contract's values (unknown ones stay as typed). */
/**
 * The clause editor shows each value as an Arabic tag «[أشهر الضمان]», never its code {warranty} (Sara, Dec 2026);
 * what is saved keeps the codes, so contracts, templates and fillPlaceholders are unchanged. A code without a tag
 * stays as it is; a tag edited into something else is plain text.
 */
export function clauseShown(stored: string, tags: Partial<Record<string, string>>): string {
  return stored.replace(/\{([a-z]+)\}/g, (m, k: string) => (tags[k] ? `[${tags[k]}]` : m));
}
export function clauseStored(shown: string, tags: Partial<Record<string, string>>): string {
  const byTag = new Map(Object.entries(tags).filter(([, v]) => v).map(([k, v]) => [v as string, k]));
  return shown.replace(/\[([^\[\]]+)\]/g, (m, label: string) => (byTag.has(label) ? `{${byTag.get(label)}}` : m));
}

export function fillPlaceholders(body: string, values: Partial<Record<(typeof PLACEHOLDERS)[number], string>>): string {
  return body.replace(/\{([a-z]+)\}/g, (m, k: string) => (k in values && values[k as keyof typeof values] != null ? String(values[k as keyof typeof values]) : m));
}

/** An owner's text that uses the warranty period — left out of a contract without a warranty. */
export const usesWarranty = (text: string | null | undefined) => /\{warranty\}/.test(text ?? "");

/** Clauses that keep a table under the (editable) text. */
export const CLAUSES_WITH_TABLE: ClauseKey[] = ["scope", "specs", "payments"];
