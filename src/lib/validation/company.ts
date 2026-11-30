import { z } from "zod";
import { ibanValid, normalizeIban } from "@/lib/validation/iban";

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v), schema.nullable());

const toAscii = (v: unknown) =>
  typeof v === "string" ? v.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\s+/g, "") : v;

/** 05xxxxxxxx / 5xxxxxxxx / +966 5… / 00966 5… → 9665xxxxxxxx; other numbers as digits */
export function whatsappDigits(v: unknown): unknown {
  if (typeof v !== "string") return v;
  let d = (toAscii(v) as string).replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (/^9660?5\d{8}$/.test(d)) return `9665${d.slice(-8)}`;
  if (/^0?5\d{8}$/.test(d)) return `9665${d.slice(-8)}`;
  return d;
}

/** Company profile. Error messages are i18n keys under "settings". */
export const companySchema = z
  .object({
    name: z.string().trim().min(2, "required").max(120),
    legal_name: optional(z.string().trim().max(200)),
    /** the legal name in English, as registered (shown on the public site — Meta's business verification) */
    legal_name_en: optional(z.string().trim().min(2).max(200)),
    cr_number: optional(z.preprocess(toAscii, z.string().regex(/^\d{10}$/, "crInvalid"))),
    vat_number: optional(z.preprocess(toAscii, z.string().regex(/^3\d{13}3$/, "vatInvalid"))),
    phone: optional(z.preprocess((v) => (typeof v === "string" ? (toAscii(v) as string).replace(/\D/g, "") : v), z.string().regex(/^\d{8,15}$/, "phoneInvalid"))),
    /** WhatsApp shown on the public site and to clients — a Saudi mobile (05…) or an international number */
    whatsapp: optional(z.preprocess(whatsappDigits, z.string().regex(/^[1-9]\d{7,14}$/, "phoneInvalid"))),
    email: optional(z.string().trim().max(254).pipe(z.email("emailInvalid"))),
    city: optional(z.string().trim().max(80)),
    address: optional(z.string().trim().max(300)),
    signatory_name: optional(z.string().trim().min(2).max(120)),
    signatory_title: optional(z.string().trim().min(2).max(80)),
    /** the company's account for clients' transfers — in the company's own name (contract, client page, invoices) */
    bank_name: optional(z.string().trim().min(2).max(80)),
    bank_account_name: optional(z.string().trim().min(2).max(120)),
    bank_iban: optional(z.preprocess((v) => (typeof v === "string" ? normalizeIban(v) : v), z.string().refine(ibanValid, "ibanInvalid"))),
  })
  .strict()
  .superRefine((v, ctx) => {
    // the three go together: an IBAN without its bank / holder (or the reverse) isn't shown to a client
    const filled = [v.bank_name, v.bank_account_name, v.bank_iban].filter((x) => x != null).length;
    if (filled > 0 && filled < 3) {
      for (const k of ["bank_name", "bank_account_name", "bank_iban"] as const) {
        if (v[k] == null) ctx.addIssue({ code: "custom", path: [k], message: "bankIncomplete" });
      }
    }
  });

export type CompanyInput = z.input<typeof companySchema>;

export const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/).transform((v) => v.toUpperCase());

export const brandSchema = z
  .object({
    primary: hexColor,
    accent: hexColor.nullable(),
    source: z.enum(["logo", "manual", "default"]),
  })
  .strict();

export const LOGO_MAX_BYTES = 5 * 1024 * 1024;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;

/** Verifies the file really is the image type it claims (magic bytes). */
export function sniffImageType(bytes: Uint8Array): (typeof LOGO_TYPES)[number] | null {
  const startsWith = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (startsWith([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  const head = new TextDecoder().decode(bytes.slice(0, 1024)).trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  return null;
}

/** Rejects SVGs with scripts, event handlers, external references or entities. */
export function isSafeSvg(text: string): boolean {
  const t = text.toLowerCase();
  return !(
    t.includes("<script") ||
    /\son[a-z]+\s*=/.test(t) ||
    t.includes("javascript:") ||
    t.includes("<foreignobject") ||
    t.includes("<!entity") ||
    t.includes("<!doctype") ||
    /(?:href|src)\s*=\s*["']\s*(?:https?:|data:text|\/\/)/.test(t)
  );
}
