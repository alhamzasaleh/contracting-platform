/** What the items editor sends (checked on the server; the server prices it again). */
import { z } from "zod";
import { ITEM_UNITS, ORDER_EVENTS, ORDER_MODES } from "@/lib/items";

const text = (max: number) => z.string().trim().max(max);

export const itemLineSchema = z
  .object({
    itemId: z.uuid().nullable(),
    name: text(200).min(2),
    model: text(80).nullable(),
    brand: text(80).nullable(),
    unit: z.enum(ITEM_UNITS),
    qty: z.number().positive().max(100000),
    cost: z.number().min(0).max(10000000),
    subVat: z.boolean().optional(),
    /** the owner's own price per unit for the client (before VAT), null = computed */
    price: z.number().min(0.01).max(10000000).nullable().optional(),
  })
  .strict();

export const orderSchema = z
  .object({
    mode: z.enum(ORDER_MODES).optional(),
    days: z.number().int().min(1).max(365),
    warrantyMonths: z.number().int().min(0).max(120),
    payments: z
      .array(z.object({ label: text(120).min(1), percent: z.number().positive().max(100), event: z.enum(ORDER_EVENTS) }).strict())
      .min(1)
      .max(12),
  })
  .strict();

export const itemsSelectionSchema = z
  .object({
    kind: z.literal("items"),
    serviceId: z.uuid(),
    lines: z.array(itemLineSchema).min(1).max(200),
    marginPercent: z.number().min(0).max(89),
    contingencyPercent: z.number().min(0).max(50),
    roundingStep: z.number().min(0).max(1000),
    showModels: z.boolean(),
    order: orderSchema,
  })
  .strict();

/** one of his payments: at the client's acceptance, or when the client receives a stage of the order */
/** a percentage with two decimals at most */
const pct2 = z.number().positive().max(100).refine((x) => Math.abs(Math.round(x * 100) - x * 100) < 1e-6);
export const subTermSchema = z.union([
  z.object({ percent: pct2, event: z.literal("signing") }).strict(),
  z.object({ percent: pct2, event: z.literal("stage"), stage: text(200).min(2) }).strict(),
]);

export const itemsSaveSchema = z
  .object({
    quote_id: z.uuid().nullable(),
    survey_id: z.uuid(),
    selection: itemsSelectionSchema,
    discount_percent: z.number().min(0).max(100),
    notes: text(4000).nullable(),
    marketer_id: z.uuid().nullable().optional(),
    commission_percent: z.number().min(0).max(50).optional(),
    /** add the lines typed / read for this quote to the service's items (catalogue.manage) */
    remember: z.boolean().optional(),
    /** the quote's subcontractor: one on file, or a new one read from his quote; null = none; absent = unchanged */
    subcontractor: z
      .union([
        z.object({ id: z.uuid() }).strict(),
        z.object({ new: z.object({ name: text(160).min(2), vat: z.string().regex(/^3\d{13}3$/).nullable(), cr: z.string().regex(/^\d{10}$/).nullable() }).strict() }).strict(),
      ])
      .nullable()
      .optional(),
    /** his payment terms on the order's stages; null = the client's percentages */
    sub_terms: z.array(subTermSchema).min(1).max(12).nullable().optional(),
  })
  .strict();
