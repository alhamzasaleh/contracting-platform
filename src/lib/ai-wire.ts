/**
 * What the AI is asked to fill vs. what the app keeps (owner, Dec 2026: «يتعذر القراءة»).
 *
 * The API compiles a structured-output schema into a grammar and refuses it (400, every time)
 * above 16 parameters that may be null (anyOf / ["x","null"]) or 24 optional ones — the
 * supplier-quote schema had reached 27. So the schema SENT ("wire") says "none" without null
 * where a plain value can: "" for text, "none" for a choice, -1 for a catalogue index, 0 for
 * a size, "unknown" for yes / no; only amounts that may really be 0 stay nullable. These
 * helpers turn a wire value back into the draft's null. Guard: tests/unit/ai-schema-limits.test.ts.
 */
import { z } from "zod";

/** text, "" when the document doesn't have it */
export const wireText = (describe: string) => z.string().describe(`${describe}. Empty string "" when not printed / none.`);
/** a choice, "none" when it doesn't apply */
export const wireChoice = <T extends readonly [string, ...string[]]>(values: T, describe: string) =>
  z.enum([...values, "none"] as unknown as [T[number] | "none", ...(T[number] | "none")[]]).describe(`${describe}. "none" when it doesn't apply.`);
/** an index into the list given in the prompt, -1 when none */
export const wireRef = (describe: string) => z.number().int().describe(`${describe}. -1 when none.`);
/** a size (always > 0 when real), 0 when none */
export const wireSize = (describe: string) => z.number().describe(`${describe}. 0 when none is named.`);
/** yes / no / unknown */
export const wireYesNo = (describe: string) => z.enum(["yes", "no", "unknown"]).describe(describe);

export const textOrNull = (v: string): string | null => (v.trim() === "" ? null : v);
export const choiceOrNull = <T extends string>(v: T | "none"): T | null => (v === "none" ? null : (v as T));
export const refOrNull = (v: number): number | null => (Number.isInteger(v) && v >= 0 ? v : null);
export const sizeOrNull = (v: number): number | null => (Number.isFinite(v) && v > 0 ? v : null);
export const yesNoOrNull = (v: "yes" | "no" | "unknown"): boolean | null => (v === "yes" ? true : v === "no" ? false : null);
