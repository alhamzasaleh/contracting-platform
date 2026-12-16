import { z } from "zod";

const digits = (v: unknown) => (typeof v === "string" ? v.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\D/g, "") : v);

/**
 * The client's phone — required (owner, Nov 2026: WhatsApp, the client page and the contract use it).
 * Saudi mobile 05xxxxxxxx / 5xxxxxxxx / 9665xxxxxxxx → 9665xxxxxxxx; an international number is kept as typed.
 */
function normalize(raw: string): string {
  let d = raw;
  if (d.startsWith("00")) d = d.slice(2); // 00971… = +971…
  if (d.startsWith("9660")) d = `966${d.slice(4)}`; // +966 05… typed with the local 0
  if (/^05\d{8}$/.test(d)) return `966${d.slice(1)}`;
  if (/^5\d{8}$/.test(d)) return `966${d}`;
  return d;
}

/** A number WhatsApp can reach (the database's `private.message_to` rule): no leading 0, 8–15 digits. */
const WA_PHONE = /^[1-9]\d{7,14}$/;

export const clientPhone = z.preprocess((v) => {
  const raw = digits(v);
  if (typeof raw !== "string" || raw === "") return "";
  return normalize(raw);
  // a number starting with 0 that isn't a Saudi mobile (a landline) can't receive WhatsApp
}, z.string().min(1, "required").regex(WA_PHONE, "phoneInvalid"));

/**
 * A subcontractor's / external team's contact phone (piece 4a, Dec 2026): the client's rule, but empty
 * is null here (an older or automatic subcontractor; the database refuses emptying a saved one).
 */
export const contactPhone = z.preprocess((v) => {
  const raw = digits(v);
  if (typeof raw !== "string") return raw;
  return raw === "" ? null : normalize(raw);
}, z.string().regex(WA_PHONE, "phoneInvalid").nullable());

/** A stored number WhatsApp can reach (an old row may hold a landline or 00…). */
export function waReachable(p: string | null | undefined): boolean {
  return !!p && WA_PHONE.test(p);
}

/** The forms a number may have been saved in before Nov–Dec 2026 (00…, +966 0…, 05…). */
export function phoneForms(p: string): string[] {
  return [p, `00${p}`, ...(p.startsWith("966") ? [`9660${p.slice(3)}`, `0${p.slice(3)}`] : [])];
}

/** A stored number (client, subcontractor, team) as a form shows it: a Saudi one as 05…, any other with its + (kept as is on save). */
export function phoneForInput(p: string | null | undefined): string {
  if (!p) return "";
  return p.startsWith("966") ? `0${p.slice(3)}` : `+${p}`;
}
