"use server";
import { custodyVoucherError } from "@/lib/finance/custody-voucher";
import { fillSupplierDetails } from "@/lib/data/supplier-details";
import { subPayError } from "@/lib/subcontractors/pay-errors";
import { receiptError } from "@/lib/subcontractors/receipts";
import { creditNoteError } from "@/lib/subcontractors/credit-notes";
import { agreementError } from "@/lib/subcontractors/agreement";
import { autoWhatsApp } from "@/lib/whatsapp/send";
import { waDay } from "@/lib/whatsapp/client-messages";
import { lastValidDay } from "@/lib/contracts";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { publicEnv } from "@/env";
import { hashPortalToken, newPortalToken } from "@/lib/portal-token";
import { after } from "next/server";
import { z } from "zod";
import { runBackground } from "@/lib/background";
import { fieldErrors, type ActionResult } from "@/lib/actions";
import { readInvoice, type InvoiceMedia } from "@/lib/ai/invoice";
import { can, getSession } from "@/lib/auth/session";
import { invoicePriceDate, packsForUnit } from "@/lib/catalogue/price-analysis";
import { loadInvoiceRefs } from "@/lib/data/purchases";
import { checkInvoiceSuggestions, invoiceCatalogueForAi, type InvoiceSuggestion } from "@/lib/purchases/invoice-match";
import { invoiceFlags, itemsToLink, normalizeInvoice, lineAmount, purchaseTotals, type InvoiceDraft, type InvoiceFlag } from "@/lib/purchases";
import { rateLimit } from "@/lib/rate-limit";
import { subWorkError } from "@/lib/subcontractors";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { transferFile, transferFileExt } from "@/lib/transfer-file";
import { riyadhToday } from "@/lib/site";
import { contactPhone, phoneForms, phoneToSave } from "@/lib/validation/client-phone";

const id = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MAX_BYTES = 4 * 1024 * 1024; // Vercel request bodies are capped near 4.5 MB; photos are shrunk in the browser first

async function authorize(permission: "purchases.manage" | "approvals.decide" = "purchases.manage") {
  const session = await getSession();
  if (!can(session, permission)) return { ok: false, error: "noAccess" } as const;
  return { supabase: await createClient(), orgId: session.organization.id, userId: session.userId, session };
}
type Ctx = Exclude<Awaited<ReturnType<typeof authorize>>, { ok: false }>;
const isCtx = (c: Awaited<ReturnType<typeof authorize>>): c is Ctx => !("ok" in c);

function fail(error: { code?: string; message?: string } | null, what: string): ActionResult<never> {
  console.error(`[purchases] ${what} failed`, { code: error?.code });
  const m = error?.message ?? "";
  if (error?.code === "42501") return { ok: false, error: "noAccess" };
  if (m.includes("not enough quantity")) return { ok: false, error: "notEnoughStock" };
  if (m.includes("stays on its project")) return { ok: false, error: "projectSpecific" };
  if (m.includes("add up")) return { ok: false, error: "totalsMismatch" };
  if (m.includes("agreement has records")) return { ok: false, error: "agreementHasRecords" };
  if (m.includes("agreement sent for signature")) return { ok: false, error: "agreementKeepParties" };
  // his VAT (piece 2a): the basis is fixed once paid; a registration day that would change a voucher
  if (m.includes("vat basis locked")) return { ok: false, error: "subVatLocked" };
  if (m.includes("vat date has vouchers")) return { ok: false, error: "subVatSinceVouchers" };
  // his live credit note would be left without VAT behind it (Munira, 5ج-2 round 3)
  if (m.includes("credit note on it")) return { ok: false, error: "subVatCreditNote" };
  if (m.includes("vat date has backcharges")) return { ok: false, error: "subVatSinceBackcharge" };
  if (m.includes("vat change in qoyod")) return { ok: false, error: "subVatInQoyod" };
  // a voucher a closed VAT quarter covers (piece 2c-1): reopen the quarter first
  if (m.includes("voucher in a closed quarter")) return { ok: false, error: "subPayClosedQuarter" };
  if (m === "future date") return { ok: false, error: "futureDate" };
  // reopening a closed agreement whose advance his credit note took the VAT off (piece 5ج-2)
  if (m.includes("refund the advance first")) return { ok: false, error: "creditReopen" };
  const subPay = subPayError(m);
  if (subPay) return { ok: false, error: subPay };
  if (m.includes("paid by its schedule") || m.includes("set by its schedule")) return { ok: false, error: "agreementScheduled" };
  if (error?.code === "23505") return { ok: false, error: "itemExists" };
  return { ok: false, error: "error" };
}
const done = <T,>(data?: T): ActionResult<T> => {
  revalidatePath("/purchases", "layout");
  // subcontractors live under «المشاريع» (piece 3, Dec 2026); the project file lists its subcontractors too
  revalidatePath("/projects", "layout");
  return { ok: true, data };
};

/** What the file really is (magic bytes), not what the browser claims. */
function sniff(bytes: Uint8Array): InvoiceMedia | null {
  const at = (sig: number[], o = 0) => sig.every((b, i) => bytes[o + i] === b);
  if (at([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (at([0x25, 0x50, 0x44, 0x46])) return "application/pdf";
  return null;
}
const EXT: Record<InvoiceMedia, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

/**
 * Upload the invoice photo/PDF (private bucket) and, when AI is set up, read
 * it into a draft. Nothing is saved as a purchase here — the user reviews first.
 */
export async function uploadInvoice(fd: FormData): Promise<ActionResult<{ path: string; draft: InvoiceDraft | null; flags: InvoiceFlag[]; aiError?: string; suggestions?: InvoiceSuggestion[] }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const file = fd.get("file");
  const wantAi = fd.get("ai") === "1";
  // the purchase form asks for its lines to be matched to our items; a petty-cash receipt doesn't
  const wantMatch = fd.get("match") === "1";
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "fileMissing" };
  if (file.size > MAX_BYTES) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniff(bytes);
  if (!type) return { ok: false, error: "fileType" };

  const path = `${ctx.orgId}/${randomUUID()}.${EXT[type]}`;
  const { error: upErr } = await ctx.supabase.storage.from("purchase-docs").upload(path, bytes, { contentType: type, upsert: false });
  if (upErr) {
    console.error("[purchases] upload failed");
    return { ok: false, error: "error" };
  }
  if (!wantAi) return { ok: true, data: { path, draft: null, flags: [] } };

  const limit = await rateLimit(`ai:invoice:${ctx.userId}`, 30, 3600);
  if (limit !== "ok") return { ok: true, data: { path, draft: null, flags: [], aiError: limit === "limited" ? "rateLimited" : "aiFailed" } };
  // our stock items and (catalogue.view) products — names, units, specs, never prices — so the AI can say which each line is
  const refs = wantMatch ? await loadInvoiceRefs(ctx.supabase, ctx.orgId, can(ctx.session, "catalogue.view")) : { items: [], products: [] };
  const r = await readInvoice(bytes, type, invoiceCatalogueForAi(refs.items, refs.products));
  if (!r.ok) return { ok: true, data: { path, draft: null, flags: [], aiError: r.error } };
  // every suggestion checked in code (index, unit, brand, gauge / width / thickness); the indices never reach the browser
  const suggestions = wantMatch ? checkInvoiceSuggestions(r.draft.lines, refs, { documentBrand: r.draft.document_brand, supplierName: r.draft.supplier_name }) : undefined;
  // line prices that include VAT (or an invoice discount) are brought to before VAT — never VAT twice
  const { draft, note } = normalizeInvoice({ ...r.draft, lines: r.draft.lines.map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unit_price: l.unit_price, amount: l.amount, discount: l.discount ?? null })) });
  return { ok: true, data: { path, draft, flags: [...(note ? [note] : []), ...invoiceFlags(draft)], suggestions } };
}

const optText = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullable());

const lineSchema = z
  .object({
    kind: z.enum(["material", "expense"]),
    item_id: id.nullable(),
    new_item: z.object({ name: z.string().trim().min(2).max(160), unit: z.string().trim().min(1).max(20), is_general: z.boolean(), product_id: id.nullable().optional() }).strict().nullable(),
    description: z.string().trim().min(1, "required").max(200),
    colour: optText(60),
    quantity: z.number().positive().max(1_000_000),
    unit: z.string().trim().min(1).max(20),
    unit_price: z.number().min(0).max(10_000_000),
    /** the catalogue product of a suggested line (quote purchase list) — links an unlinked stock item */
    product_id: id.nullable().optional(),
    /** the bill-of-quantities line's product this line stands for (another brand / pack bought instead) */
    plan_product_id: id.nullable().optional(),
    plan_size: z.number().positive().max(100_000).nullable().optional(),
  })
  .strict()
  .refine((l) => l.kind === "expense" || l.item_id || l.new_item, { message: "itemRequired", path: ["item_id"] })
  .refine((l) => l.kind === "material" || !l.plan_product_id, { path: ["plan_product_id"] })
  .refine((l) => l.plan_size == null || !!l.plan_product_id, { path: ["plan_size"] });

const purchaseSchema = z
  .object({
    id: id.optional(),
    supplier_id: id.nullable(),
    supplier_name: optText(160),
    supplier_vat: z.preprocess((v) => (typeof v === "string" ? v.replace(/\D/g, "") || null : v), z.string().regex(/^3\d{13}3$/, "vatInvalid").nullable()),
    invoice_number: optText(60),
    invoice_date: day.nullable(),
    contract_id: id.nullable(),
    vat: z.number().min(0).max(10_000_000),
    notes: optText(2000),
    attachment_path: z.string().max(300).nullable(),
    /** his unified number / address read from the invoice: fill only what the chosen supplier's record lacks */
    supplier_details: z
      .object({
        cr_number: z.string().regex(/^\d{10}$/).nullable(),
        address: z.string().trim().min(4).max(300).nullable(),
        city: z.string().trim().min(2).max(80).nullable(),
        doc_name: z.string().max(300).nullable(),
        doc_vat: z.string().max(30).nullable(),
      })
      .strict()
      .nullable()
      .optional(),
    ai_extracted: z.boolean(),
    ai_flags: z.array(z.string().max(60)).max(40),
    lines: z.array(lineSchema).min(1).max(200),
    submit: z.boolean(),
    /** «مدفوعة الآن»: the supplier was paid on the spot — recorded with the purchase (finance.manage, never a draft) */
    paid_now: z.object({ date: day, from: z.enum(["bank", "cash"]) }).strict().nullable().optional(),
  })
  .strict()
  .refine((p) => !p.paid_now || p.submit, { message: "payNeedsRecord", path: ["paid_now"] });

export async function savePurchase(input: unknown): Promise<ActionResult<{ number: string; status: string }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = purchaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const d = parsed.data;
  // paying the supplier is finance's (the same rule as record_purchase_payment): refused before anything is saved
  if (d.paid_now && !can(ctx.session, "finance.manage")) return { ok: false, error: "noAccess" };
  // the day is checked before anything is written (a refusal after saving would leave a draft the form doesn't know)
  if (d.paid_now) {
    if (!d.invoice_date) return { ok: false, error: "payNeedsInvoiceDate" };
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
    if (d.paid_now.date > today || d.paid_now.date < d.invoice_date) return { ok: false, error: "payDateInvalid" };
  }
  // the attachment must be one of this organization's files
  if (d.attachment_path && !new RegExp(`^${ctx.orgId}/[0-9a-f-]{36}\\.(jpg|png|webp|pdf)$`).test(d.attachment_path)) return { ok: false, error: "invalid" };

  // new inventory items first (or reuse an existing one with the same name + unit)
  const lines = [];
  for (const l of d.lines) {
    let itemId = l.kind === "material" ? l.item_id : null;
    if (l.kind === "material" && !itemId && l.new_item) {
      const { data: existing } = await ctx.supabase.from("inventory_items").select("id, product_id").eq("organization_id", ctx.orgId).eq("name", l.new_item.name).eq("unit", l.new_item.unit).maybeSingle();
      if (existing) {
        itemId = existing.id;
        // link an existing unlinked item to the chosen catalogue product (calibration)
        if (l.new_item.product_id && !existing.product_id) {
          const { error } = await ctx.supabase.from("inventory_items").update({ product_id: l.new_item.product_id }).eq("id", existing.id).is("product_id", null);
          if (error) return fail(error, "link item");
        }
      }
      else {
        const { data: created, error } = await ctx.supabase.from("inventory_items").insert({ organization_id: ctx.orgId, ...l.new_item }).select("id").single();
        if (error || !created) return fail(error, "create item");
        itemId = created.id;
      }
    }
    lines.push({ kind: l.kind, item_id: itemId, description: l.description, colour: l.colour, quantity: l.quantity, unit: l.unit, unit_price: l.unit_price, amount: lineAmount(l.quantity, l.unit_price), plan_product_id: l.kind === "material" ? (l.plan_product_id ?? null) : null, plan_size: l.kind === "material" && l.plan_product_id ? (l.plan_size ?? null) : null });
  }
  // suggested lines that matched an existing, unlinked stock item carry its catalogue product: link it
  const picked = [...new Set(d.lines.filter((l) => l.kind === "material" && l.item_id && l.product_id).map((l) => l.item_id as string))];
  if (picked.length) {
    const { data: current } = await ctx.supabase.from("inventory_items").select("id, product_id").eq("organization_id", ctx.orgId).in("id", picked);
    for (const link of itemsToLink(d.lines, current ?? [])) {
      const { error } = await ctx.supabase.from("inventory_items").update({ product_id: link.product_id }).eq("id", link.id).eq("organization_id", ctx.orgId).is("product_id", null);
      if (error) return fail(error, "link item");
    }
  }
  const totals = purchaseTotals(lines, d.vat);
  const row = {
    supplier_id: d.supplier_id, supplier_name: d.supplier_name, supplier_vat: d.supplier_vat, invoice_number: d.invoice_number, invoice_date: d.invoice_date,
    contract_id: d.contract_id, notes: d.notes, attachment_path: d.attachment_path, ai_extracted: d.ai_extracted, ai_flags: { flags: d.ai_flags },
    ...totals,
  };
  const { data: saved, error } = d.id
    ? await ctx.supabase.from("purchases").update({ ...row, status: "draft" }).eq("id", d.id).eq("organization_id", ctx.orgId).select("id, number").single()
    : await ctx.supabase.from("purchases").insert({ ...row, organization_id: ctx.orgId }).select("id, number").single();
  if (error || !saved) return fail(error, "save purchase");
  if (d.supplier_id && d.supplier_details) {
    // only from his own invoice, never our company's details, each column only while empty; never fails the purchase
    const r = await fillSupplierDetails(ctx.supabase, ctx.orgId, d.supplier_id, d.supplier_details);
    if (r.error) console.error("[purchases] supplier details not filled", r.error);
  }

  const { error: delErr } = await ctx.supabase.from("purchase_lines").delete().eq("purchase_id", saved.id);
  if (delErr) return fail(delErr, "replace lines");
  const { error: lineErr } = await ctx.supabase.from("purchase_lines").insert(lines.map((l, i) => ({ ...l, organization_id: ctx.orgId, purchase_id: saved.id, seq: i + 1 })));
  if (lineErr) return fail(lineErr, "save lines");

  if (!d.submit) return done({ number: saved.number, status: "draft" });
  // «مدفوعة الآن»: recorded and paid in one step; above the approval limit the database keeps the
  // choice and records the payment when the purchase is approved
  const { data: status, error: subErr } = d.paid_now
    ? await ctx.supabase.rpc("submit_purchase_paid", { p_id: saved.id, p_date: d.paid_now.date, p_from: d.paid_now.from })
    : await ctx.supabase.rpc("submit_purchase", { p_id: saved.id });
  if (subErr) {
    // the draft stays saved; the day is the only thing the user can get wrong here
    return fail(subErr, "submit");
  }
  after(runBackground);
  return done({ number: saved.number, status: String(status) });
}

export async function cancelPurchase(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.from("purchases").update({ status: "cancelled" }).eq("id", parsed.data.id).eq("organization_id", ctx.orgId);
  if (error) return fail(error, "cancel");
  return done();
}

/** Owner approves or rejects a purchase above the limit; the database records it. */
export async function decidePurchase(input: unknown): Promise<ActionResult> {
  const ctx = await authorize("approvals.decide");
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ approval_id: id, decision: z.enum(["approved", "rejected"]), note: optText(1000).optional() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase
    .from("approvals")
    .update({ status: parsed.data.decision, decision_note: parsed.data.note ?? null })
    .eq("id", parsed.data.approval_id)
    .eq("organization_id", ctx.orgId)
    .eq("entity", "purchase")
    .eq("status", "pending");
  if (error) return fail(error, "decide");
  return done();
}

export async function moveStock(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({ item_id: id, quantity: z.number().positive().max(1_000_000), from: id.nullable(), to: id.nullable(), note: optText(300) })
    .strict()
    .refine((m) => m.from !== m.to, { message: "sameLocation", path: ["to"] })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const m = parsed.data;
  const { error } = await ctx.supabase.rpc("move_stock", { p_item: m.item_id, p_quantity: m.quantity, p_from: m.from, p_to: m.to, p_note: m.note });
  if (error) return fail(error, "move stock");
  return done();
}

export async function saveItem(input: unknown): Promise<ActionResult<{ id: string }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({ id: id.optional(), name: z.string().trim().min(2, "required").max(160), unit: z.string().trim().min(1).max(20), is_general: z.boolean(), product_id: id.nullable().optional() })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { id: itemId, ...row } = parsed.data;
  const { data, error } = itemId
    ? await ctx.supabase.from("inventory_items").update(row).eq("id", itemId).eq("organization_id", ctx.orgId).select("id").single()
    : await ctx.supabase.from("inventory_items").insert({ ...row, organization_id: ctx.orgId }).select("id").single();
  if (error || !data) return fail(error, "save item");
  return done({ id: data.id });
}

// --- Subcontractors (§3.11) -------------------------------------------------------

export async function saveSubcontractor(input: unknown): Promise<ActionResult<{ id: string }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({
      id: id.optional(),
      name: z.string().trim().min(2, "required").max(160),
      // his contact for WhatsApp (piece 4a): checked below (an old number sent back unchanged is kept)
      phone: z.string().max(40).nullable(),
      services: z.array(z.enum(["gypsum", "interior", "exterior"])).max(3),
      vat_number: z.preprocess((v) => (typeof v === "string" ? v.replace(/\D/g, "") || null : v), z.string().regex(/^3\d{13}3$/, "vatInvalid").nullable()),
      // the day his VAT registration took effect (from his certificate); not sent = kept (or today for a new number)
      vat_since: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(realDay, "invalid").nullable()).optional(),
      iban: z.preprocess((v) => (typeof v === "string" ? v.replace(/\s/g, "").toUpperCase() || null : v), z.string().regex(/^SA\d{22}$/, "ibanInvalid").nullable()),
      // his address and city: the buyer on our tax invoice for a repair deduction (piece 4هـ-3); not sent = kept
      address: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v), z.string().min(4, "addressShort").max(300).nullable()).optional(),
      city: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v), z.string().max(80).nullable()).optional(),
      // his unified number (10 digits, 7…) — printed on our invoice to him (Sara); not sent = kept
      cr_number: z.preprocess((v) => (typeof v === "string" ? v.replace(/\D/g, "") || null : v), z.string().regex(/^\d{10}$/, "crInvalid").nullable()).optional(),
      notes: optText(1000),
      is_active: z.boolean(),
    })
    .strict()
    // his number comes with his registration's day (the database keeps a registered one's own when none is sent)
    .refine((v) => !v.vat_number || v.vat_since !== null, { path: ["vat_since"], message: "required" })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { id: subId, phone: typed, ...rest } = parsed.data;
  // the client's rule; required for a new one; his stored number sent back unchanged is kept (Sara)
  let stored: string | null = null;
  if (subId && !contactPhone.safeParse(typed).success) {
    const { data: cur } = await ctx.supabase.from("subcontractors").select("phone").eq("id", subId).eq("organization_id", ctx.orgId).maybeSingle();
    stored = cur?.phone ?? null;
  }
  const ph = phoneToSave(typed, stored, !subId);
  if (!ph.ok) return { ok: false, error: "invalid", fieldErrors: { phone: ph.error } };
  const row = ph.phone === undefined ? rest : { ...rest, phone: ph.phone };
  const { data, error } = subId
    ? await ctx.supabase.from("subcontractors").update(row).eq("id", subId).eq("organization_id", ctx.orgId).select("id").single()
    : await ctx.supabase.from("subcontractors").insert({ ...row, organization_id: ctx.orgId }).select("id").single();
  // the database's own rule (a saved phone can't be emptied): shown on the phone field
  if (error?.message.includes("subcontractor phone required")) return { ok: false, error: "invalid", fieldErrors: { phone: "required" } };
  if (error?.message.includes("subcontractor phone invalid")) return { ok: false, error: "invalid", fieldErrors: { phone: "phoneInvalid" } };
  if (error || !data) return fail(error, "save subcontractor");
  return done({ id: data.id });
}


/** «الرقم مسجّل للمقاول …»: another subcontractor of this organization holding the number (warn, don't block). */
export async function findSubByPhone(input: unknown): Promise<ActionResult<{ number: string; name: string } | null>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ phone: contactPhone, except: id.optional() }).strict().safeParse(input);
  if (!parsed.success || !parsed.data.phone) return { ok: true, data: null };
  let q = ctx.supabase.from("subcontractors").select("number, name").eq("organization_id", ctx.orgId).in("phone", phoneForms(parsed.data.phone));
  if (parsed.data.except) q = q.neq("id", parsed.data.except);
  const { data, error } = await q.order("created_at").limit(1).maybeSingle();
  if (error) return { ok: false, error: "error" };
  return { ok: true, data: data ?? null };
}

export async function saveAgreement(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({
      id: id.optional(),
      subcontractor_id: id,
      contract_id: id,
      scope: z.string().trim().min(2, "required").max(1000),
      basis: z.enum(["lump", "per_m2"]),
      rate: z.number().min(0).max(100_000_000),
      quantity_m2: z.number().min(0).max(1_000_000).nullable(),
      schedule: z.enum(["weekly", "progress"]),
      status: z.enum(["active", "closed"]),
      auto_progress: z.boolean().optional(),
      /** the agreed price includes his VAT (only meaningful when he is registered) */
      price_includes_vat: z.boolean().optional(),
      /** the owner answered the database's question on this agreement's price (only ever cleared) */
      vat_review: z.literal(false).optional(),
      /** piece 5ب: who supplies the materials and his dates — part of what he signs */
      supplies: z.enum(["us", "sub"]).optional(),
      starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
    .strict()
    .refine((g) => g.basis === "lump" || g.quantity_m2 != null, { message: "required", path: ["quantity_m2"] })
    .refine((g) => !g.starts_on || !g.ends_on || g.ends_on >= g.starts_on, { message: "agreementDates", path: ["ends_on"] })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { id: agreementId, ...row } = parsed.data;
  // a new lump sum for a registered subcontractor says whether its price includes his VAT (his quote decides — Saleh)
  if (!agreementId && row.basis === "lump" && row.price_includes_vat === undefined) {
    const { data: sub } = await ctx.supabase.from("subcontractors").select("vat_number").eq("id", row.subcontractor_id).eq("organization_id", ctx.orgId).maybeSingle();
    if (sub?.vat_number) return { ok: false, error: "vatChoiceNeeded" };
  }
  const clean = { ...row, quantity_m2: row.basis === "lump" ? null : row.quantity_m2 };
  if (clean.auto_progress === undefined) delete clean.auto_progress;
  if (clean.price_includes_vat === undefined) delete clean.price_includes_vat;
  if (clean.vat_review === undefined) delete clean.vat_review;
  const { error } = agreementId
    ? await ctx.supabase.from("subcontractor_agreements").update(clean).eq("id", agreementId).eq("organization_id", ctx.orgId)
    : await ctx.supabase.from("subcontractor_agreements").insert({ ...clean, organization_id: ctx.orgId });
  if (error) return fail(error, "save agreement");
  return done();
}

/**
 * Piece 5ب: send the agreement for his signature. The dialog shows its materials side and dates first (they are
 * part of what he signs); a change is saved as a staff edit, then the database freezes the version, opens his link
 * 90 more days and queues «بانتظار توقيعك». Needs purchases.manage + costs.view (checked again by the database).
 */
export async function sendSubAgreement(input: unknown): Promise<ActionResult<{ version: number }>> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  if (!can(ctx.session, "costs.view")) return { ok: false, error: "noAccess" };
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const parsed = z.object({ id, supplies: z.enum(["us", "sub"]), starts_on: day, ends_on: day }).strict()
    .refine((g) => g.ends_on >= g.starts_on, { message: "agreementDates", path: ["ends_on"] })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { id: agreementId, ...terms } = parsed.data;
  // the dialog's choices and the send in one transaction: a refused send changes nothing (Munira)
  const { data, error } = await ctx.supabase.rpc("send_sub_agreement", { p_agreement: agreementId, p_supplies: terms.supplies, p_starts: terms.starts_on, p_ends: terms.ends_on });
  if (error) {
    const key = agreementError(error.message);
    if (key === "error") return fail(error, "send agreement");
    return { ok: false, error: key };
  }
  after(runBackground);
  return done({ version: Number((data as { version?: number } | null)?.version ?? 1) });
}

/** Piece 5ب: take back the version waiting for his signature (no message to him). */
export async function withdrawSubAgreement(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  if (!can(ctx.session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.rpc("withdraw_sub_agreement", { p_agreement: parsed.data.id });
  if (error) return fail(error, "withdraw agreement");
  return done();
}

/** Close (or reopen) an agreement paid by its schedule: its payments not yet due stop falling due. */
export async function setAgreementStatus(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id, status: z.enum(["active", "closed"]) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.from("subcontractor_agreements").update({ status: parsed.data.status }).eq("id", parsed.data.id).eq("organization_id", ctx.orgId);
  if (error) return fail(error, "agreement status");
  return done();
}

/** A real calendar day (2026-02-30 isn't one). */
const realDay = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

/** The owner answers whether an agreement's price includes his VAT (the card's question): once, even after a voucher. */
export async function answerAgreementVat(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id, price_includes_vat: z.boolean() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data, error } = await ctx.supabase
    .from("subcontractor_agreements")
    .update({ price_includes_vat: parsed.data.price_includes_vat, vat_review: false })
    .eq("id", parsed.data.id)
    .eq("organization_id", ctx.orgId)
    .eq("status", "active")
    .eq("vat_review", true)
    .select("id");
  if (error) return fail(error, "agreement vat");
  if (!data?.length) {
    // pressed twice / answered from another tab: said as such, never «no access» (Munira, round 3)
    const { data: g } = await ctx.supabase.from("subcontractor_agreements").select("vat_review").eq("id", parsed.data.id).eq("organization_id", ctx.orgId).maybeSingle();
    return { ok: false, error: g && !g.vat_review ? "vatAnswered" : "noAccess" };
  }
  return done();
}

/** Work done by a subcontractor; the database prices it from the agreement. */
export async function addSubWork(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z
    .object({ agreement_id: id, work_date: day, quantity_m2: z.number().positive().max(1_000_000).nullable(), percent: z.number().positive().max(100).nullable(), note: optText(500) })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.work_date > riyadhToday()) return { ok: false, error: "futureDate", fieldErrors: { work_date: "futureDate" } };
  const { error } = await ctx.supabase.from("subcontractor_work").insert({ ...parsed.data, organization_id: ctx.orgId, amount: 0 });
  if (error) {
    const why = error.code === "22023" ? subWorkError(error.message) : null;
    if (why) return { ok: false, error: why };
    return fail(error, "sub work");
  }
  return done();
}

export async function deleteSubWork(input: unknown): Promise<ActionResult> {
  const ctx = await authorize();
  if (!isCtx(ctx)) return ctx;
  const parsed = z.object({ id }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await ctx.supabase.from("subcontractor_work").delete().eq("id", parsed.data.id).eq("organization_id", ctx.orgId);
  if (error) return fail(error, "delete sub work");
  return done();
}

/**
 * Cancelling a subcontractor's voucher (owner only, with a reason — Abdulaziz's sheet, Dec 2026):
 * the database keeps it with its number as «ملغى» and it leaves every total; refused when it may
 * already be in Qoyod (its reversal there isn't built).
 */
export async function cancelSubPayment(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (session.role !== "owner") return { ok: false, error: "noAccess" };
  const parsed = z.object({ id, reason: z.string().trim().min(3).max(300) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_sub_payment", { p_payment: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    if ((error.message ?? "").includes("sent to qoyod")) return { ok: false, error: "subPaySentQoyod" };
    if ((error.message ?? "").includes("reason required")) return { ok: false, error: "invalid", fieldErrors: { reason: "reasonShort" } };
    if ((error.message ?? "").includes("already cancelled")) return { ok: false, error: "subPayAlreadyCancelled" };
    // money he gave back on this agreement leans on it: the receipt is cancelled first (piece 5ج-1)
    if ((error.message ?? "").includes("cancel the receipt first")) return { ok: false, error: "subReceiptFirst" };
    if ((error.message ?? "").includes("credit note on it")) return { ok: false, error: "subPayCreditNote" };
    return fail(error, "cancel sub payment");
  }
  return done();
}

/** His tax invoice number after the voucher (Sara / Munira): once, while empty — finance.manage, in the database too. */
export async function setSubInvoice(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  // null = remove it (written on the wrong voucher — Sara, round 3)
  // vat = the VAT printed on his invoice (Saleh, option «أ»); null keeps what the voucher carries
  const parsed = z.object({ id, number: z.string().trim().min(1).max(40).nullable(), vat: z.number().min(0).max(100_000_000).nullable().optional(), /** his invoice's own date (null keeps the one kept / the payment day) */ date: day.nullable().optional() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.date && parsed.data.date > riyadhToday()) return { ok: false, error: "subInvoiceDate", fieldErrors: { date: "subInvoiceDate" } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_sub_invoice_number", { p_payment: parsed.data.id, p_number: parsed.data.number ?? "", p_vat: parsed.data.vat ?? null, p_date: parsed.data.date ?? null });
  if (error) {
    if ((error.message ?? "").includes("invoice already set")) return { ok: false, error: "subInvoiceSet" };
    // his live credit note names this invoice (Munira, 5ج-2 round 2)
    if ((error.message ?? "").includes("credit note on it")) return { ok: false, error: "subInvoiceCreditNote" };
    if ((error.message ?? "").includes("invalid invoice vat")) return { ok: false, error: "subInvoiceVat", fieldErrors: { vat: "subInvoiceVat" } };
    if ((error.message ?? "").includes("invalid invoice date")) return { ok: false, error: "subInvoiceDate", fieldErrors: { date: "subInvoiceDate" } };
    if ((error.message ?? "").includes("vat change in qoyod")) return { ok: false, error: "subVatInQoyod" };
    if ((error.message ?? "").includes("invalid invoice number")) return { ok: false, error: "invalid", fieldErrors: { number: "required" } };
    return fail(error, "set sub invoice");
  }
  return done();
}

/**
 * After a refused insert: was this dialog's payment already made (a second «حفظ» after a lost
 * answer)? Found by its key whatever the error — the same payment → done; the key used for a
 * different payment (amount, day, method or agreement changed) → said, never a second voucher.
 */
async function samePayment(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  key: string,
  p: { agreement_id: string; paid_on: string; amount: number; method: string },
): Promise<"same" | "changed" | null> {
  const { data } = await supabase
    .from("subcontractor_payments")
    .select("agreement_id, paid_on, amount, method")
    .neq("method", "offset")
    .eq("organization_id", orgId)
    .eq("client_key", key)
    .maybeSingle();
  if (!data) return null;
  return samePaymentRow(data, p) ? "same" : "changed";
}

function samePaymentRow(row: { agreement_id: string; paid_on: string; amount: number | string; method: string }, p: { agreement_id: string; paid_on: string; amount: number; method: string }) {
  return row.agreement_id === p.agreement_id && row.paid_on === p.paid_on && Math.abs(Number(row.amount) - p.amount) < 0.005 && row.method === p.method;
}

/** Paying a subcontractor is a finance action. */
export async function addSubPayment(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({ key: id, agreement_id: id, paid_on: day, amount: z.number().positive().max(100_000_000), method: z.enum(["transfer", "cash", "cheque"]), reference: optText(80), note: optText(500), /** his tax invoice's number (optional — Saleh) */ invoice_number: optText(40).optional(), /** the VAT printed on it (option «أ») */ invoice_vat: z.number().min(0).max(100_000_000).nullable().optional(), /** its own date (Saleh, Dec 2026) */ invoice_date: day.nullable().optional() })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.paid_on > riyadhToday()) return { ok: false, error: "futureDate", fieldErrors: { paid_on: "futureDate" } };
  const orgId = session.organization.id;
  // the dialog's own key goes with the payment (unique per organization): «حفظ» again after a lost
  // answer finds the payment already made — one voucher, one Qoyod job, one WhatsApp (Dec 2026)
  const { key, invoice_vat, invoice_date, ...payment } = parsed.data;
  if (payment.invoice_number && invoice_date && invoice_date > riyadhToday()) return { ok: false, error: "subInvoiceDate", fieldErrors: { invoice_date: "subInvoiceDate" } };
  const supabase = await createClient();
  const { error } = await supabase.from("subcontractor_payments").insert({ ...payment, invoice_vat: payment.invoice_number ? (invoice_vat ?? null) : null, invoice_date: payment.invoice_number ? (invoice_date ?? null) : null, client_key: key, organization_id: orgId });
  if (error) {
    // its voucher was cancelled meanwhile: nothing recorded again
    if ((error.message ?? "").includes("payment cancelled")) return { ok: false, error: "subPayAlreadyCancelled" };
    if ((error.message ?? "").includes("invalid invoice vat")) return { ok: false, error: "subInvoiceVat", fieldErrors: { invoice_vat: "subInvoiceVat" } };
    if ((error.message ?? "").includes("invalid invoice date")) return { ok: false, error: "subInvoiceDate", fieldErrors: { invoice_date: "subInvoiceDate" } };
    const again = await samePayment(supabase, orgId, key, payment);
    if (again === "same") return done();
    if (again === "changed") return { ok: false, error: "payKeyChanged" };
    return fail(error, "sub payment");
  }
  after(runBackground);
  return done();
}

/**
 * Paying a subcontractor by transfer with the bank's proof attached (owner, Dec 2026). The server
 * uploads the file under the agreement's project (<org>/<contract>/sub-<uuid>.<ext> in the private
 * transfer-proofs bucket), then records the payment as the user — RLS, the project scope and the
 * database's proof check (`private.check_sub_payment_proof`) apply. The file is removed again only
 * when the database refused.
 */
export async function addSubPaymentProof(fd: FormData): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({ key: id, agreement_id: id, paid_on: day, amount: z.number().positive().max(100_000_000), reference: optText(80), invoice_number: optText(40), invoice_vat: z.number().min(0).max(100_000_000).nullable(), invoice_date: day.nullable() })
    .strict()
    .safeParse({
      key: fd.get("key"),
      agreement_id: fd.get("agreement_id"),
      paid_on: fd.get("paid_on"),
      amount: Number(fd.get("amount")),
      reference: (fd.get("reference") as string | null) || null,
      invoice_number: (fd.get("invoice_number") as string | null) || null,
      invoice_vat: fd.get("invoice_vat") ? Number(fd.get("invoice_vat")) : null,
      invoice_date: (fd.get("invoice_date") as string | null) || null,
    });
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.paid_on > riyadhToday()) return { ok: false, error: "futureDate", fieldErrors: { paid_on: "futureDate" } };
  if (parsed.data.invoice_number && parsed.data.invoice_date && parsed.data.invoice_date > riyadhToday()) return { ok: false, error: "subInvoiceDate", fieldErrors: { invoice_date: "subInvoiceDate" } };
  const file = await transferFile(fd.get("file"));
  if (!file.ok) return file;
  const orgId = session.organization.id;
  // the agreement's project names the folder; finance may pay without purchases.view, so it is read by
  // the server (this org only) — the insert below runs as the user and the database checks access
  const admin = createAdminClient();
  const { data: g } = await admin.from("subcontractor_agreements").select("contract_id").eq("id", parsed.data.agreement_id).eq("organization_id", orgId).maybeSingle();
  if (!g?.contract_id) return { ok: false, error: "noAccess" };
  // the dialog's own key names the file, so sending again after a lost answer finds the payment it
  // already made (one file = one payment, unique in the database) instead of paying twice
  const { key, ...payment } = parsed.data;
  const path = `${orgId}/${g.contract_id}/sub-${key}.${transferFileExt(file.type)}`;
  const supabase = await createClient();
  // made already: by its file, else by the dialog's key (the same payment, or that key used for another)
  // "fileUsed": the file is a recorded payment's proof, of another amount — said, and the file kept
  const recorded = async (): Promise<"same" | "changed" | "fileUsed" | null> => {
    const mine = { ...payment, method: "transfer" };
    const { data: byFile } = await supabase.from("subcontractor_payments").select("agreement_id, paid_on, amount, method").neq("method", "offset").eq("organization_id", orgId).eq("proof_path", path).maybeSingle();
    // the file went with a payment: done only when it is this very payment (an amount changed meanwhile is said)
    if (byFile) return samePaymentRow(byFile, mine) ? "same" : "fileUsed";
    return samePayment(supabase, orgId, key, mine);
  };
  const up = await admin.storage.from("transfer-proofs").upload(path, file.bytes, { contentType: file.type, upsert: false });
  if (up.error) {
    if (!/exist|duplicate/i.test(up.error.message)) {
      console.error("[subs] transfer proof upload failed");
      return { ok: false, error: "error" };
    }
    // the file is there from an earlier try: paid already → done; else that try stopped before paying
    const again = await recorded();
    if (again === "same") return done();
    if (again === "changed" || again === "fileUsed") return { ok: false, error: "payKeyChanged" };
  }
  const { error } = await supabase
    .from("subcontractor_payments")
    .insert({ ...payment, method: "transfer", note: null, proof_path: path, proof_type: file.type, client_key: key, organization_id: orgId });
  if (error) {
    // a second try of a payment already made (the database refuses a file used twice): never remove its file
    const again = await recorded();
    // its voucher was cancelled meanwhile: the file under this key is that voucher's proof — kept
    if ((error.message ?? "").includes("payment cancelled")) return { ok: false, error: "subPayAlreadyCancelled" };
    if (again === "same") return done();
    if (again === "fileUsed") return { ok: false, error: "payKeyChanged" };
    // not this file's payment (the key went with another one, or the database refused): the file is unused
    if (again === "changed" || error.code) {
      const { error: rm } = await admin.storage.from("transfer-proofs").remove([path]);
      if (rm) console.error("[subs] proof file not removed", rm.message);
    }
    if (again === "changed") return { ok: false, error: "payKeyChanged" };
    if ((error.message ?? "").includes("invalid invoice vat")) return { ok: false, error: "subInvoiceVat", fieldErrors: { invoice_vat: "subInvoiceVat" } };
    if ((error.message ?? "").includes("invalid invoice date")) return { ok: false, error: "subInvoiceDate", fieldErrors: { invoice_date: "subInvoiceDate" } };
    return fail(error, "sub payment proof");
  }
  after(runBackground);
  return done();
}

/**
 * His tax invoice's file on a voucher (Saleh, 17 Dec 2026): a photo or PDF attached beside its invoice
 * number — when paying (found by the dialog's key, right after the voucher is saved) or later (by the
 * voucher's id). No file = remove it. The server uploads under the agreement's project
 * (transfer-proofs/<org>/<contract>/subinv-<uuid>.<ext>); `set_sub_invoice_file` (finance.manage + the
 * project) names it and returns the file it replaced, removed here. A refused attach removes the new file.
 */
export async function setSubInvoiceFile(fd: FormData): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z
    .object({ id: id.nullable(), key: id.nullable() })
    .strict()
    .refine((v) => !!v.id !== !!v.key)
    .safeParse({ id: (fd.get("id") as string | null) || null, key: (fd.get("key") as string | null) || null });
  if (!parsed.success) return { ok: false, error: "invalid" };
  const orgId = session.organization.id;
  const admin = createAdminClient();
  // the voucher and its project's folder (this organization only; the function checks the user's access)
  const base = admin.from("subcontractor_payments").select("id, agreement_id").neq("method", "offset").eq("organization_id", orgId);
  const { data: pay } = await (parsed.data.id ? base.eq("id", parsed.data.id) : base.eq("client_key", parsed.data.key!)).maybeSingle();
  if (!pay) return { ok: false, error: parsed.data.id ? "subPayAlreadyCancelled" : "error" };
  const supabase = await createClient();
  const refused = (message: string | undefined) => {
    if ((message ?? "").includes("payment cancelled")) return { ok: false as const, error: "subPayAlreadyCancelled" };
    if ((message ?? "").includes("not allowed")) return { ok: false as const, error: "noAccess" };
    return null;
  };
  const removeFile = async (path: string | null | undefined) => {
    if (!path) return;
    const { error: rm } = await admin.storage.from("transfer-proofs").remove([path]);
    if (rm) console.error("[subs] invoice file not removed", rm.message);
  };
  const raw = fd.get("file");
  if (raw == null || raw === "") {
    const { data: old, error } = await supabase.rpc("set_sub_invoice_file", { p_payment: pay.id, p_path: null, p_type: null });
    if (error) return refused(error.message) ?? fail(error, "sub invoice file remove");
    await removeFile(old as string | null);
    return done();
  }
  const file = await transferFile(raw);
  if (!file.ok) return file;
  const { data: g } = await admin.from("subcontractor_agreements").select("contract_id").eq("id", pay.agreement_id).eq("organization_id", orgId).maybeSingle();
  if (!g?.contract_id) return { ok: false, error: "noAccess" };
  const path = `${orgId}/${g.contract_id}/subinv-${randomUUID()}.${transferFileExt(file.type)}`;
  const up = await admin.storage.from("transfer-proofs").upload(path, file.bytes, { contentType: file.type, upsert: false });
  if (up.error) {
    console.error("[subs] invoice file upload failed");
    return { ok: false, error: "error" };
  }
  const { data: old, error } = await supabase.rpc("set_sub_invoice_file", { p_payment: pay.id, p_path: path, p_type: file.type });
  if (error) {
    // removed only when the database surely didn't keep it (no row names it): a lost answer after the
    // function saved it must never leave the voucher pointing at a deleted file; a failed check keeps it
    const { data: kept, error: readError } = await admin.from("subcontractor_invoice_files").select("path").eq("payment_id", pay.id).eq("path", path).maybeSingle();
    if (kept) return done();
    if (!readError) await removeFile(path);
    return refused(error.message) ?? fail(error, "sub invoice file");
  }
  await removeFile(old as string | null);
  return done();
}

// --- Money a subcontractor gives back (piece 5ج-1) ---------------------------------

const receiptInput = z.object({ key: id, agreement_id: id, received_on: day, amount: z.number().positive().max(100_000_000), method: z.enum(["transfer", "cash"]), reference: optText(80) }).strict();

/** A receipt voucher SR- (finance.manage): recorded only by the database's record_sub_receipt, as the user. */
export async function addSubReceipt(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = receiptInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.received_on > riyadhToday()) return { ok: false, error: "futureDate", fieldErrors: { received_on: "futureDate" } };
  const supabase = await createClient();
  const d = parsed.data;
  const { error } = await supabase.rpc("record_sub_receipt", { p_agreement: d.agreement_id, p_day: d.received_on, p_amount: d.amount, p_method: d.method, p_reference: d.method === "transfer" ? d.reference : null, p_key: d.key });
  if (error) {
    // two sends of one dialog at once: the second waits for the first and may fail on what it already did (Munira)
    if (await sameReceipt(supabase, session.organization.id, d)) {
      after(runBackground);
      return done();
    }
    const key = receiptError(error.message ?? "");
    if (key) return { ok: false, error: key, fieldErrors: key === "receiptOverAll" || key === "receiptOverHere" || key === "receiptOverDay" ? { amount: key } : undefined };
    return fail(error, "sub receipt");
  }
  after(runBackground);
  return done();
}

/** The same with the bank's proof of his transfer (transfer-proofs/<org>/<contract>/subr-<key>.<ext>). */
export async function addSubReceiptProof(fd: FormData): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = receiptInput.safeParse({
    key: fd.get("key"), agreement_id: fd.get("agreement_id"), received_on: fd.get("received_on"), amount: Number(fd.get("amount")),
    method: "transfer", reference: (fd.get("reference") as string | null) || null,
  });
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.received_on > riyadhToday()) return { ok: false, error: "futureDate", fieldErrors: { received_on: "futureDate" } };
  const file = await transferFile(fd.get("file"));
  if (!file.ok) return file;
  const orgId = session.organization.id;
  const admin = createAdminClient();
  const { data: g } = await admin.from("subcontractor_agreements").select("contract_id").eq("id", parsed.data.agreement_id).eq("organization_id", orgId).maybeSingle();
  if (!g?.contract_id) return { ok: false, error: "noAccess" };
  const d = parsed.data;
  const path = `${orgId}/${g.contract_id}/subr-${d.key}.${transferFileExt(file.type)}`;
  const supabase = await createClient();
  const up = await admin.storage.from("transfer-proofs").upload(path, file.bytes, { contentType: file.type, upsert: false });
  if (up.error && !/exist|duplicate/i.test(up.error.message)) {
    console.error("[subs] receipt proof upload failed");
    return { ok: false, error: "error" };
  }
  const { error } = await supabase.rpc("record_sub_receipt", { p_agreement: d.agreement_id, p_day: d.received_on, p_amount: d.amount, p_method: "transfer", p_reference: d.reference, p_key: d.key, p_proof_path: path, p_proof_type: file.type });
  if (error) {
    // the same dialog sent again finds its receipt by the key: the file stays with it
    const { data: mine } = await supabase.from("subcontractor_receipts").select("proof_path").eq("organization_id", orgId).eq("client_key", d.key).maybeSingle();
    if (mine?.proof_path === path && (await sameReceipt(supabase, orgId, d))) {
      after(runBackground);
      return done();
    }
    if (mine?.proof_path !== path) {
      const { error: rm } = await admin.storage.from("transfer-proofs").remove([path]);
      if (rm) console.error("[subs] receipt proof not removed", rm.message);
    }
    const key = receiptError(error.message ?? "");
    if (key) return { ok: false, error: key, fieldErrors: key === "receiptOverAll" || key === "receiptOverHere" || key === "receiptOverDay" ? { amount: key } : undefined };
    return fail(error, "sub receipt proof");
  }
  after(runBackground);
  return done();
}

/** the receipt this dialog's key made, if it is the one asked for */
async function sameReceipt(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, d: { key: string; agreement_id: string; received_on: string; amount: number }) {
  const { data } = await supabase.from("subcontractor_receipts").select("agreement_id, received_on, amount").eq("organization_id", orgId).eq("client_key", d.key).maybeSingle();
  return !!data && data.agreement_id === d.agreement_id && data.received_on === d.received_on && Math.abs(Number(data.amount) - d.amount) < 0.005;
}

/** The owner cancels a receipt with a reason (its line stays «ملغى»). */
export async function cancelSubReceipt(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (session.role !== "owner") return { ok: false, error: "noAccess" };
  const parsed = z.object({ id, reason: z.string().trim().min(3).max(300) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_sub_receipt", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    if ((error.message ?? "").includes("reason required")) return { ok: false, error: "invalid", fieldErrors: { reason: "reasonShort" } };
    if ((error.message ?? "").includes("already cancelled")) return { ok: false, error: "subReceiptAlreadyCancelled" };
    if ((error.message ?? "").includes("a payment relies on it")) return { ok: false, error: "receiptRelied" };
    // his credit note took off the VAT of the money this receipt gave back (Munira, 5ج-2 round 1)
    if ((error.message ?? "").includes("credit note relies on it")) return { ok: false, error: "receiptCreditNote" };
    return fail(error, "cancel sub receipt");
  }
  return done();
}

// --- His credit note (piece 5ج-2) ---------------------------------------------------

const creditInput = z.object({
  key: id, agreement_id: id, payment_id: id, number: z.string().trim().min(1).max(40), note_date: day,
  net: z.number().positive().max(100_000_000), vat: z.number().positive().max(100_000_000),
}).strict();
const CREDIT_FIELD: Record<string, string> = {
  creditOverExpected: "vat", creditOverInvoice: "vat", creditVatRate: "vat", creditDate: "note_date", creditNumberTaken: "number", creditInvoice: "payment_id",
};

/** the note this dialog's key made, if it is the one asked for */
async function sameCredit(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, d: z.infer<typeof creditInput>) {
  const { data } = await supabase.from("subcontractor_credit_notes").select("agreement_id, payment_id, note_number, note_date, net, vat").eq("organization_id", orgId).eq("client_key", d.key).maybeSingle();
  return !!data && data.agreement_id === d.agreement_id && data.payment_id === d.payment_id && data.note_number === d.number && data.note_date === d.note_date
    && Math.abs(Number(data.net) - d.net) < 0.005 && Math.abs(Number(data.vat) - d.vat) < 0.005;
}

function creditFailure(error: { message?: string; code?: string }, what: string): ActionResult {
  // two notes of the same number for him at once: the unique index answers (Munira)
  if (error.code === "23505" && /subcontractor_credit_notes_number/.test(error.message ?? "")) return { ok: false, error: "creditNumberTaken", fieldErrors: { number: "creditNumberTaken" } };
  const e = creditNoteError(error.message ?? "");
  if (e) return { ok: false, error: e.key, fieldErrors: CREDIT_FIELD[e.key] ? { [CREDIT_FIELD[e.key]]: e.key } : undefined };
  return fail(error as Parameters<typeof fail>[0], what);
}

/** His credit note recorded on one of his invoices (finance.manage): only through record_sub_credit_note, as the user. */
export async function recordSubCreditNote(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = creditInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.note_date > riyadhToday()) return { ok: false, error: "futureDate", fieldErrors: { note_date: "futureDate" } };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_sub_credit_note", { p_agreement: d.agreement_id, p_payment: d.payment_id, p_number: d.number, p_date: d.note_date, p_net: d.net, p_vat: d.vat, p_key: d.key });
  if (error) {
    if (await sameCredit(supabase, session.organization.id, d)) return done();
    return creditFailure(error, "sub credit note");
  }
  return done();
}

/** The same with his note's file (transfer-proofs/<org>/<contract>/scn-<key>.<ext>, private). */
export async function recordSubCreditNoteFile(fd: FormData): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = creditInput.safeParse({
    key: fd.get("key"), agreement_id: fd.get("agreement_id"), payment_id: fd.get("payment_id"), number: fd.get("number"), note_date: fd.get("note_date"),
    net: Number(fd.get("net")), vat: Number(fd.get("vat")),
  });
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  if (parsed.data.note_date > riyadhToday()) return { ok: false, error: "futureDate", fieldErrors: { note_date: "futureDate" } };
  const file = await transferFile(fd.get("file"));
  if (!file.ok) return file;
  const orgId = session.organization.id;
  const d = parsed.data;
  const supabase = await createClient();
  // the agreement read as the user (RLS + his projects): its contract names the folder
  const { data: g } = await supabase.from("subcontractor_agreements").select("contract_id").eq("id", d.agreement_id).eq("organization_id", orgId).maybeSingle();
  if (!g?.contract_id) return { ok: false, error: "noAccess" };
  const path = `${orgId}/${g.contract_id}/scn-${d.key}.${transferFileExt(file.type)}`;
  const admin = createAdminClient();
  const up = await admin.storage.from("transfer-proofs").upload(path, file.bytes, { contentType: file.type, upsert: false });
  if (up.error && !/exist|duplicate/i.test(up.error.message)) {
    console.error("[subs] credit note file upload failed");
    return { ok: false, error: "error" };
  }
  const { error } = await supabase.rpc("record_sub_credit_note", { p_agreement: d.agreement_id, p_payment: d.payment_id, p_number: d.number, p_date: d.note_date, p_net: d.net, p_vat: d.vat, p_key: d.key, p_file_path: path, p_file_type: file.type });
  if (error) {
    // the same dialog sent again finds its note by the key: the file stays with it
    const { data: mine } = await supabase.from("subcontractor_credit_notes").select("file_path").eq("organization_id", orgId).eq("client_key", d.key).maybeSingle();
    if (mine?.file_path === path && (await sameCredit(supabase, orgId, d))) return done();
    if (mine?.file_path !== path) {
      const { error: rm } = await admin.storage.from("transfer-proofs").remove([path]);
      if (rm) console.error("[subs] credit note file not removed", rm.message);
    }
    return creditFailure(error, "sub credit note file");
  }
  // sent again after a lost answer with another file: the note keeps its first file, this one goes (Munira)
  const { data: kept } = await supabase.from("subcontractor_credit_notes").select("file_path").eq("organization_id", orgId).eq("client_key", d.key).maybeSingle();
  if (kept && kept.file_path !== path) {
    const { error: rm } = await admin.storage.from("transfer-proofs").remove([path]);
    if (rm) console.error("[subs] credit note file not removed", rm.message);
  }
  return done();
}

/** A note entered by mistake taken off (finance.manage, with a reason): its line stays «محذوف». */
export async function removeSubCreditNote(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id, reason: z.string().trim().min(3).max(300) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_sub_credit_note", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    const e = creditNoteError(error.message ?? "");
    if (e?.key === "reasonShort") return { ok: false, error: "invalid", fieldErrors: { reason: "reasonShort" } };
    if (e) return { ok: false, error: e.key };
    return fail(error, "remove sub credit note");
  }
  return done();
}

// --- Petty cash (§3.11) -----------------------------------------------------------

export async function createPettyAccount(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ holder_id: id, name: z.string().trim().min(2, "required").max(120) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("petty_cash_accounts").insert({ ...parsed.data, organization_id: session.organization.id });
  if (error) return fail(error, "petty account");
  return done();
}

/** Top-up / return (finance) or an expense (the holder), optionally with the receipt photo. */
export async function addPettyEntry(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  const parsed = z
    .object({
      account_id: id,
      kind: z.enum(["topup", "expense", "return"]),
      entry_date: day,
      amount: z.number().positive().max(10_000_000),
      contract_id: id.nullable(),
      description: z.string().trim().min(1, "required").max(300),
      supplier_name: optText(160),
      attachment_path: z.string().max(300).nullable(),
      ai_extracted: z.boolean(),
      // where a top-up's cash came from / a return's went (cash sheet piece 2); none for an expense
      cash_side: z.enum(["bank", "cash"]).nullable().optional(),
      // the dialog's key (a custody voucher, cash sheet piece 3): sending it again finds the voucher made
      key: z.uuid().optional(),
    })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: fieldErrors(parsed.error) };
  const { key, ...rest } = parsed.data;
  const v = { ...rest, cash_side: rest.kind === "expense" ? null : (rest.cash_side ?? "bank") };
  if (v.kind !== "expense" && !can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const orgId = session.organization.id;
  if (v.attachment_path && !new RegExp(`^${orgId}/[0-9a-f-]{36}\\.(jpg|png|webp|pdf)$`).test(v.attachment_path)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const clientKey = v.kind === "expense" ? null : (key ?? null);
  const { error } = await supabase.from("petty_cash_entries").insert({ ...v, contract_id: v.kind === "expense" ? v.contract_id : null, organization_id: orgId, client_key: clientKey });
  if (error) {
    // the same dialog sent again after a lost answer: the voucher it made (the key is unique per organization)
    if (error.code === "23505" && clientKey) {
      const { data: made } = await supabase.from("petty_cash_entries").select("account_id, kind, amount, entry_date").eq("organization_id", orgId).eq("client_key", clientKey).maybeSingle();
      if (made && made.account_id === v.account_id && made.kind === v.kind && Number(made.amount) === v.amount && made.entry_date === v.entry_date) return done();
      return { ok: false, error: "ownerKeyChanged" };
    }
    const known = custodyVoucherError(error.message ?? "");
    return known ? { ok: false, error: known } : fail(error, "petty entry");
  }
  return done();
}

/** Cancelling a custody voucher (the owner, with a reason — cash sheet piece 3). */
export async function cancelCustodyVoucher(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (session.role !== "owner") return { ok: false, error: "noAccess" };
  const parsed = z.object({ id, reason: z.string().trim().min(3).max(300) }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid", fieldErrors: { reason: "reasonShort" } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_custody_voucher", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) {
    const known = custodyVoucherError(error.message ?? "");
    return known ? { ok: false, error: known } : fail(error, "cancel custody voucher");
  }
  return done();
}

const paySchema = z
  .object({ id: z.uuid(), date: day, from: z.enum(["bank", "cash"]), reference: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(80).nullable()) })
  .strict();

/** The supplier was paid for this recorded purchase (finance only); Qoyod receives the bill payment. */
export async function recordPurchasePayment(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "finance.manage")) return { ok: false, error: "noAccess" };
  const parsed = paySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_purchase_payment", { p_purchase: parsed.data.id, p_date: parsed.data.date, p_from: parsed.data.from, p_reference: parsed.data.reference });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "noAccess" };
    if (error.code === "22023") return { ok: false, error: /already/.test(error.message) ? "alreadyPaid" : "invalid" };
    console.error("[purchases] payment failed", { code: error.code });
    return { ok: false, error: "error" };
  }
  after(runBackground);
  revalidatePath("/purchases", "layout");
  return { ok: true };
}

/** A subcontractor's own page (purchases.manage): a new link (the token is shown once), the older one revoked. */
export async function issueSubLink(input: unknown): Promise<ActionResult<{ url: string; until: string | null; autoSent?: boolean }>> {
  const session = await getSession();
  if (!can(session, "purchases.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id: z.uuid() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data: s } = await supabase.from("subcontractors").select("id, number, name, phone").eq("id", parsed.data.id).eq("organization_id", session.organization.id).maybeSingle();
  if (!s) return { ok: false, error: "invalid" };
  const token = newPortalToken();
  const { data: linkId, error } = await supabase.rpc("issue_subcontractor_link", { p_sub: s.id, p_token_hash: hashPortalToken(token) });
  if (error) {
    console.error("[purchases] sub link failed", { code: error.code });
    return { ok: false, error: error.code === "42501" ? "noAccess" : "error" };
  }
  const h = await headers();
  const base = publicEnv().NEXT_PUBLIC_SITE_URL ?? `https://${h.get("host")}`;
  revalidatePath("/purchases", "layout");
  revalidatePath("/projects/subcontractors", "layout");
  // piece 4ح: the message says until when it opens (the end of the 90th day from today, the database's rule)
  const { data: link } = await supabase.from("subcontractor_portal_links").select("expires_at").eq("id", linkId).maybeSingle();
  const until = link ? lastValidDay(link.expires_at) : null;
  const autoSent = until ? await autoWhatsApp(session, s.phone, "lcp_sub_link_new", [s.name, waDay(until)], { suffix: `${s.number}/${token}` }) : false;
  return { ok: true, data: { url: `${base}/s/${s.number}/${token}`, until, autoSent } };
}

/**
 * Piece 4ح: «مدّد الرابط 90 يوم» — the same link (live or expired, never a revoked one) to the end of the
 * 90th day from today. Nothing changes when already there; a change tells him on WhatsApp.
 */
export async function extendSubLink(input: unknown): Promise<ActionResult<{ until: string; changed: boolean; autoSent?: boolean }>> {
  const session = await getSession();
  if (!can(session, "purchases.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  // quiet: extended from the forward dialog — the request's own message carries the date, one message per event (Sara, 4ح)
  const parsed = z.object({ id: z.uuid(), quiet: z.boolean().optional() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data: s } = await supabase.from("subcontractors").select("id, name, phone").eq("id", parsed.data.id).eq("organization_id", session.organization.id).maybeSingle();
  if (!s) return { ok: false, error: "invalid" };
  const { data, error } = await supabase.rpc("extend_subcontractor_link", { p_sub: s.id });
  if (error || !data) {
    const m = error?.message ?? "";
    if (error?.code === "42501") return { ok: false, error: "noAccess" };
    if (m.includes("no link to extend")) return { ok: false, error: "subLinkNone" };
    if (m.includes("subcontractor inactive")) return { ok: false, error: "subInactive" };
    console.error("[purchases] sub link extend failed", { code: error?.code });
    return { ok: false, error: "error" };
  }
  const until = lastValidDay(data.expires_at);
  revalidatePath("/projects/subcontractors", "layout");
  revalidatePath("/maintenance");
  const autoSent = data.changed && !parsed.data.quiet ? await autoWhatsApp(session, s.phone, "lcp_sub_link_extended", [s.name, waDay(until)]) : undefined;
  return { ok: true, data: { until, changed: data.changed, autoSent } };
}

export async function revokeSubLinks(input: unknown): Promise<ActionResult> {
  const session = await getSession();
  if (!can(session, "purchases.manage")) return { ok: false, error: "noAccess" };
  const parsed = z.object({ id: z.uuid() }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_subcontractor_links", { p_sub: parsed.data.id });
  if (error) {
    console.error("[purchases] sub revoke failed", { code: error.code });
    return { ok: false, error: error.code === "42501" ? "noAccess" : "error" };
  }
  revalidatePath("/purchases", "layout");
  revalidatePath("/projects/subcontractors", "layout");
  return { ok: true };
}

// --- An invoice updates the supplier's prices (owner, Nov 2026) --------------------------

const invoicePricesSchema = z
  .object({ purchase_id: id, lines: z.array(z.object({ line_id: id, pack_id: id }).strict()).min(1).max(200) })
  .strict();

/**
 * Takes the chosen lines' prices into the supplier's price history (catalogue.manage + costs.view).
 * The price is the line's own price, read again here (never the browser's): before VAT when the
 * invoice carries VAT, else as paid. Dated the invoice date. Each pack once per invoice.
 */
export async function applyInvoicePrices(input: unknown): Promise<ActionResult<{ count: number; skipped: number }>> {
  const session = await getSession();
  if (!can(session, "catalogue.manage") || !can(session, "costs.view")) return { ok: false, error: "noAccess" };
  const parsed = invoicePricesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const orgId = session.organization.id;
  const { data: p } = await supabase
    .from("purchases")
    .select("id, number, status, supplier_id, vat, invoice_date, recorded_at")
    .eq("organization_id", orgId)
    .eq("id", parsed.data.purchase_id)
    .maybeSingle();
  if (!p || p.status !== "recorded" || !p.supplier_id) return { ok: false, error: "invalid" };
  const lineIds = [...new Set(parsed.data.lines.map((l) => l.line_id))];
  const packIds = [...new Set(parsed.data.lines.map((l) => l.pack_id))];
  const [{ data: lines }, { data: packs }, { data: taken }] = await Promise.all([
    supabase.from("purchase_lines").select("id, kind, item_id, unit, unit_price").eq("purchase_id", p.id).in("id", lineIds),
    supabase.from("product_packs").select("id, product_id, size").eq("organization_id", orgId).in("id", packIds),
    supabase.from("product_prices").select("pack_id, purchase_line_id").eq("purchase_id", p.id).eq("source_kind", "invoice"),
  ]);
  const itemIds = [...new Set((lines ?? []).map((l) => l.item_id).filter((x): x is string => !!x))];
  const { data: items } = itemIds.length ? await supabase.from("inventory_items").select("id, product_id").in("id", itemIds) : { data: [] as { id: string; product_id: string | null }[] };
  const lineOf = new Map((lines ?? []).map((l) => [l.id, l]));
  const productOfItem = new Map((items ?? []).map((i) => [i.id, i.product_id]));
  // the product line's unit: a piece price («حبة») is the price of one bar / one sheet
  const productIds = [...new Set((packs ?? []).map((k) => k.product_id))];
  const { data: prods, error: prodErr } = productIds.length ? await supabase.from("products").select("id, equivalence_group_id, purchase_unit").in("id", productIds) : { data: [] as { id: string; equivalence_group_id: string | null; purchase_unit: string | null }[] };
  const gIds = [...new Set((prods ?? []).map((x) => x.equivalence_group_id).filter((x): x is string => !!x))];
  if (prodErr) return { ok: false, error: "error" };
  const { data: gs, error: gErr } = gIds.length ? await supabase.from("equivalence_groups").select("id, purchase_unit").in("id", gIds) : { data: [] as { id: string; purchase_unit: string | null }[] };
  if (gErr) return { ok: false, error: "error" };
  const gUnit = new Map((gs ?? []).map((g) => [g.id, g.purchase_unit]));
  const unitOfProduct = new Map((prods ?? []).map((x) => [x.id, (x.equivalence_group_id ? gUnit.get(x.equivalence_group_id) : null) ?? x.purchase_unit ?? null]));
  const packOf = new Map((packs ?? []).map((k) => [k.id, { product: k.product_id, size: Number(k.size), unit: unitOfProduct.get(k.product_id) ?? null }]));
  const date = invoicePriceDate(p.invoice_date, p.recorded_at);
  // a pack (or a line) already taken from this invoice is skipped, never failing the rest
  const seenPacks = new Set((taken ?? []).map((t) => t.pack_id));
  const seenLines = new Set((taken ?? []).map((t) => t.purchase_line_id).filter(Boolean));
  let skipped = 0;
  const rows = [];
  for (const c of parsed.data.lines) {
    const l = lineOf.get(c.line_id);
    const product = l?.item_id ? productOfItem.get(l.item_id) : null;
    const k = packOf.get(c.pack_id);
    if (!l || l.kind !== "material" || !product || !k || k.product !== product || !packsForUnit(l.unit, [k]).length || !(Number(l.unit_price) > 0)) {
      return { ok: false, error: "invalid" };
    }
    if (seenPacks.has(c.pack_id) || seenLines.has(c.line_id)) {
      skipped++;
      continue;
    }
    seenPacks.add(c.pack_id);
    seenLines.add(c.line_id);
    rows.push({
      organization_id: orgId,
      product_id: product,
      pack_id: c.pack_id,
      supplier_id: p.supplier_id,
      unit_price: Number(l.unit_price),
      vat_included: !(Number(p.vat) > 0),
      effective_from: date,
      source_kind: "invoice" as const,
      purchase_id: p.id,
      purchase_line_id: l.id,
    });
  }
  if (rows.length) {
    const { error } = await supabase.from("product_prices").insert(rows);
    if (error) {
      if (error.code === "23505") return { ok: false, error: "pricesAlreadyTaken" };
      return fail(error, "invoice prices");
    }
  }
  revalidatePath(`/purchases/${p.number}`);
  revalidatePath("/catalogue", "layout");
  return { ok: true, data: { count: rows.length, skipped } };
}
