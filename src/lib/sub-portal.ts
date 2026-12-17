import "server-only";
import type { SubWarrantyRow } from "@/lib/subcontractors/link";
import type { ReceiptAck } from "@/lib/subcontractors/receipt";
import { workRaisesOf, type WorkRaise } from "@/lib/subcontractors/payday";
import { projectLabel } from "@/lib/project-label";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import type { Brand, InvoiceParty } from "@/lib/supabase/database.types";
import type { InvoiceDoc } from "@/lib/invoices";
import { portalLogo } from "@/lib/portal";
import { TOKEN_RE } from "@/lib/portal-token";
import { subStatement, SUB_NUMBER_RE, SUB_VOUCHER_RE } from "@/lib/subcontractors/statement";
import type { SubReceiptDoc, SubVoucherDoc } from "@/lib/data/subcontractors";
import { SUB_RECEIPT_RE } from "@/lib/subcontractors/receipts";
import { createAdminClient } from "@/lib/supabase/admin";
import { portalAgreementValue, portalVatShown, portalVatWords } from "@/lib/subcontractors/portal";
import { dueOfWork } from "@/lib/items/subcontractor";
import type { SubDue } from "@/components/subcontractors/sub-dues";
import type { DocOrg } from "@/components/subcontractors/documents";
import { SUB_AGREEMENT_RE, type AgreementTerms, type TermChange } from "@/lib/subcontractors/agreement";
import type { PortalSign } from "@/components/subcontractors/agreement-portal";

/**
 * The subcontractor's own page (/s/<SC-…>/<token>). Read by the server only: rate limited per IP, then the
 * database checks the token by its hash, expiry, revocation and that he is active (service role only).
 * It holds no costs, client prices, margins, client phones or IDs.
 */
export type SubPortalAgreement = {
  id: string; contract: string; client: string; title?: string | null; city: string | null; district: string | null; scope: string; basis: "lump" | "per_m2"; rate: number;
  quantity_m2: number | null; schedule: "weekly" | "progress" | "stages"; status: "active" | "closed"; created_at: string;
  /** his price includes his VAT; vat_review = the owner hasn't said yet for this lump sum (piece 2d) */
  price_includes_vat: boolean; vat_review: boolean;
  /** the value as the staff card shows it (recorded + what is left at today's VAT) and the words beside it */
  agreed: number; words: ReturnType<typeof portalVatWords>;
  /** his schedule tied to the order's stages (stages agreements) */
  dues?: SubDue[];
  /** the agreement's number and where its signature stands (piece 5ب): null = never sent to him */
  number?: string | null;
  sign?: PortalSign;
  /** what staff changed after he signed */
  changed?: TermChange[];
  /** his warranty, only once he signed it */
  warranty?: SubWarrantyRow | null;
  /** recorded = the Riyadh day it was entered (piece 4d: due from the later of the two) */
  work: { work_date: string; recorded?: string | null; /** each later increase on its own day (Abdulaziz, Dec 2026) */ raises?: WorkRaise[] | null; quantity_m2: number | null; percent: number | null; amount: number; net: number; vat: number; note?: string | null }[];
  /** proof = the bank's transfer proof is on file (opened through /s/<SC>/<token>/proof/<SP>) */
  /** vat / taxable as the database fixed them; estimated = VAT on it and his tax invoice not in yet */
  /** a repair deduction settling his work here (4هـ-3 rule 6): no money, his invoice for that work like a voucher; `our_invoice` = ours behind it */
  /** what was taken off him on it (the database's `sub_taken_at`): offsets on it + what its deductions still hold */
  taken_now?: number;
  offsets?: { id: string; paid_on: string; amount: number; vat: number; taxable: number; invoice_number: string | null; invoice_date: string | null; estimated: boolean; our_invoice: string | null }[];
  payments: { number: string; paid_on: string; amount: number; method: string; proof?: boolean; /** his answer from this page (piece 5أ) */ ack?: ReceiptAck | null; vat: number; taxable: number; invoice_number: string | null; invoice_date: string | null; estimated: boolean; /** when entered (same-day order with deductions) */ at?: string | null }[];
  /** vouchers the company cancelled: said «ملغى» with the day (the owner's reason stays internal), counted nowhere */
  voids?: { number: string; paid_on: string; amount: number; cancelled_at: string }[];
  /** repair costs taken off his balance (piece 4هـ-2): approved ones count, cancelled ones are said; no request number */
  backcharges?: { id: string; amount: number; status: "approved" | "cancelled"; on: string; cancelled_on: string | null; about?: string | null; forward_id?: string | null; at?: string | null; vat?: number; invoice?: string | null; credit_note?: string | null }[];
  /** money he gave back (piece 5ج-1): live ones are taken off what he was paid; cancelled ones are said, never why */
  receipts?: SubPortalReceipt[];
  /** his credit notes we recorded (piece 5ج-2) and the one we still wait for (null = none) */
  credit_notes?: SubPortalCredit[];
  credit_expected?: SubPortalCreditExpected | null;
};
/** the note we wait for and why (Sara): money he gave back, the agreement closed, or his work cut */
export type SubPortalCreditExpected = { vat: number; net: number; invoice_number: string | null; reason: "refund" | "closed" | "work"; refund: { number: string; amount: number } | null };
export type SubPortalCredit = { number: string; date: string; net: number; vat: number; invoice_number: string | null };
export type SubPortalReceipt = { number: string; received_on: string; amount: number; method: "cash" | "transfer"; about: "refund" | "repair" | "mixed"; status: "live" | "cancelled"; cancelled_on: string | null; at?: string | null };
export type SubPortalData = {
  org: { name: string; legal_name: string | null; phone: string | null; brand: Brand; /** the company's account (money he owes us) */ bank?: { name: string; account_name: string; iban: string } | null };
  subcontractor: { number: string; name: string; vat_number: string | null; vat_since: string | null; vat_since_estimated: boolean };
  /** the company's VAT rate and the details his tax invoice to us must carry */
  vat_rate: number;
  buyer: { name: string; legal_name: string | null; vat_number: string | null; cr_number: string | null; address: string | null; city: string | null };
  expires_at: string;
  /** the weekday he is paid on (0 = Sunday; piece 4و) */
  payday?: number;
  /** Riyadh day the page was read (what «before your registration» is judged against) */
  today: string;
  agreements: SubPortalAgreement[];
  statement: ReturnType<typeof subStatement>;
  /** warranty requests the company sent him (piece 4هـ-1): open ones first, then the last 10 finished */
  maintenance?: SubMaintenance[];
  /** paid extra work offered to him from a maintenance request (piece 4ز): his price only */
  orders?: SubOrder[];
};
export type SubOrder = {
  id: string; scope: string; status: "offered" | "accepted" | "declined" | "withdrawn"; total: number; vat: number; net: number;
  sent_on: string; answered_on: string | null; reason: string | null; client: string; city: string | null; district: string | null;
};
export type SubMaintenance = {
  id: string; body: string; photos: string[]; status: "sent" | "accepted" | "declined" | "done";
  visit_on: string | null; reason: string | null; done_on: string | null; sent_on: string;
  client: string; city: string | null; district: string | null;
};

type Loaded = { data: SubPortalData | null; logoUrl: string | null; limited: boolean; unavailable?: boolean };
const n = (v: unknown) => Number(v ?? 0);

export async function loadSubPortal(number: string, token: string): Promise<Loaded> {
  if (!SUB_NUMBER_RE.test(number) || !TOKEN_RE.test(token)) return { data: null, logoUrl: null, limited: false };
  const rl = await rateLimit(`sub:view:${await clientIp()}`, 30, 60);
  if (rl === "limited") return { data: null, logoUrl: null, limited: true };
  if (rl !== "ok") return { data: null, logoUrl: null, limited: false, unavailable: true };
  const admin = createAdminClient();
  const [{ data, error }, voidsRes, maintRes, bcRes, acksRes, ordersRes] = await Promise.all([
    admin.rpc("subcontractor_portal_view", { p_number: number, p_token: token }),
    admin.rpc("subcontractor_portal_voids", { p_number: number, p_token: token }),
    admin.rpc("subcontractor_portal_maintenance", { p_number: number, p_token: token }),
    admin.rpc("subcontractor_portal_backcharges", { p_number: number, p_token: token }),
    admin.rpc("subcontractor_portal_payment_acks", { p_number: number, p_token: token }),
    admin.rpc("subcontractor_portal_orders", { p_number: number, p_token: token }),
  ]);
  if (error) {
    console.error("[sub-portal] view failed", { code: error.code }); // never the message (it may hold the token)
    return { data: null, logoUrl: null, limited: false };
  }
  if (voidsRes.error) console.error("[sub-portal] voids failed", { code: voidsRes.error.code });
  if (maintRes.error) console.error("[sub-portal] maintenance failed", { code: maintRes.error.code });
  // his answers on his vouchers: a failed read shows the buttons again (the database answers a repeat with the first)
  if (acksRes.error) console.error("[sub-portal] receipts failed", { code: acksRes.error.code });
  const acks = new Map((Array.isArray(acksRes.data) ? (acksRes.data as unknown as (ReceiptAck & { voucher: string })[]) : []).map(({ voucher, ...a }) => [voucher, a]));
  // a deduction lowers what he is owed: a failed read must not show him more than his balance
  if (bcRes.error) {
    console.error("[sub-portal] backcharges failed", { code: bcRes.error.code });
    return { data: null, logoUrl: null, limited: false, unavailable: true };
  }
  const bcs = (Array.isArray(bcRes.data) ? bcRes.data : []) as unknown as { id: string; agreement_id: string; amount: unknown; status: "approved" | "cancelled"; on: string; cancelled_on: string | null; about?: string | null; forward_id?: string | null; at?: string | null; vat?: unknown; invoice?: string | null; credit_doc?: string | null }[];
  const maintRaw = (Array.isArray(maintRes.data) ? maintRes.data : []) as unknown as (Omit<SubMaintenance, "client"> & { client: string; title: string | null })[];
  // the request's photos for 10 minutes (only those the company chose to show him)
  const photoPaths = [...new Set(maintRaw.flatMap((m) => m.photos ?? []))];
  const signed = photoPaths.length ? ((await admin.storage.from("project-photos").createSignedUrls(photoPaths, 600)).data ?? []) : [];
  const photoUrl = new Map(signed.filter((x) => x.signedUrl && x.path).map((x) => [x.path as string, x.signedUrl]));
  const maintenance: SubMaintenance[] = maintRaw.map((m) => ({
    id: m.id, body: m.body, status: m.status, visit_on: m.visit_on ?? null, reason: m.reason ?? null, done_on: m.done_on ?? null, sent_on: m.sent_on,
    client: projectLabel(m.client, m.title), city: m.city ?? null, district: m.district ?? null,
    photos: (m.photos ?? []).map((x) => photoUrl.get(x)).filter((u): u is string => !!u),
  }));
  // an order he can accept: a failed read hides the section (nothing in it moves his money until he answers)
  if (ordersRes.error) console.error("[sub-portal] orders failed", { code: ordersRes.error.code });
  const orders: SubOrder[] = ((Array.isArray(ordersRes.data) ? ordersRes.data : []) as unknown as (Omit<SubOrder, "client" | "total" | "vat" | "net"> & { client: string; title: string | null; total: unknown; vat: unknown; net: unknown })[]).map((o) => ({
    id: o.id, scope: o.scope, status: o.status, total: Number(o.total), vat: Number(o.vat), net: Number(o.net), sent_on: o.sent_on, answered_on: o.answered_on ?? null,
    reason: o.reason ?? null, client: projectLabel(o.client, o.title), city: o.city ?? null, district: o.district ?? null,
  }));
  const voids = (Array.isArray(voidsRes.data) ? voidsRes.data : []) as unknown as ({ agreement_id: string; number: string; paid_on: string; amount: unknown; cancelled_at: string })[];
  const raw = data as unknown as (Omit<SubPortalData, "statement" | "org" | "agreements" | "today"> & { org: SubPortalData["org"] & { id: string; logo_path: string | null; bank_name?: string | null; bank_account_name?: string | null; bank_iban?: string | null }; agreements: Omit<SubPortalAgreement, "agreed" | "words">[] }) | null;
  if (!raw) return { data: null, logoUrl: null, limited: false };
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  const vatRate = raw.vat_rate == null ? 15 : n(raw.vat_rate);
  const sub = { ...raw.subcontractor, vat_number: raw.subcontractor.vat_number ?? null, vat_since: raw.subcontractor.vat_since ?? null, vat_since_estimated: raw.subcontractor.vat_since_estimated === true };
  const agreements = (raw.agreements ?? []).map((g) => {
    const shaped = {
      ...g, client: projectLabel(g.client, g.title), rate: n(g.rate), quantity_m2: g.quantity_m2 == null ? null : n(g.quantity_m2),
      price_includes_vat: g.price_includes_vat === true, vat_review: g.vat_review === true,
      // VAT as he may see it (portalVatShown): none the owner hasn't settled on a lump sum still in question
      work: (g.work ?? []).map((w) => ({ ...w, raises: workRaisesOf(w.raises), amount: n(w.amount), net: n(w.net ?? w.amount), vat: portalVatShown({ vat_review: g.vat_review === true }, { kind: "work", vat: n(w.vat) }).vat, quantity_m2: w.quantity_m2 == null ? null : n(w.quantity_m2), percent: w.percent == null ? null : n(w.percent) })),
      payments: (g.payments ?? []).map((p) => ({ ...p, amount: n(p.amount), proof: p.proof === true, ack: acks.get(p.number) ?? null, taxable: n(p.taxable), invoice_number: p.invoice_number ?? null, invoice_date: p.invoice_date ?? null,
        ...portalVatShown({ vat_review: g.vat_review === true }, { kind: "payment", vat: n(p.vat), invoice_number: p.invoice_number ?? null }) })),
      // what was taken off him here: the database's rule (offsets on it + what its deductions still hold)
      taken_now: (g as { taken?: unknown }).taken == null ? undefined : n((g as { taken?: unknown }).taken),
      offsets: (g.offsets ?? []).map((o) => ({ ...o, amount: n(o.amount), taxable: n(o.taxable), invoice_number: o.invoice_number ?? null, invoice_date: o.invoice_date ?? null, our_invoice: o.our_invoice ?? null,
        ...portalVatShown({ vat_review: g.vat_review === true }, { kind: "payment", vat: n(o.vat), invoice_number: o.invoice_number ?? null }) })),
      voids: voids.filter((v) => v.agreement_id === g.id).map(({ agreement_id: _a, ...v }) => ({ ...v, amount: n(v.amount) })),
      dues: (g.dues ?? []).map((d) => ({ ...d, percent: n(d.percent), amount: n(d.amount) })),
      backcharges: bcs.filter((b) => b.agreement_id === g.id).map((b) => ({ id: b.id, amount: n(b.amount), status: b.status, on: b.on, cancelled_on: b.cancelled_on ?? null, about: b.about ?? null, forward_id: b.forward_id ?? null, at: b.at ?? null,
        // piece 4هـ-3: our VAT in it and our documents (his own copies open from his link)
        vat: n(b.vat), invoice: b.invoice ?? null, credit_note: b.credit_doc ?? null })),
      credit_notes: ((g as { credit_notes?: { note_number: string; note_date: string; net: unknown; vat: unknown; invoice_number: string | null }[] }).credit_notes ?? []).map((c) => ({ number: c.note_number, date: c.note_date, net: n(c.net), vat: n(c.vat), invoice_number: c.invoice_number ?? null })),
      credit_expected: (() => {
        const e = (g as { credit_expected?: { vat: unknown; net: unknown; invoice_number: string | null; reason?: string; refund?: { number: string; amount: unknown } | null } | null }).credit_expected;
        if (!e) return null;
        const reason = e.reason === "refund" || e.reason === "closed" ? e.reason : "work";
        return { vat: n(e.vat), net: n(e.net), invoice_number: e.invoice_number ?? null, reason, refund: e.refund ? { number: e.refund.number, amount: n(e.refund.amount) } : null } satisfies SubPortalCreditExpected;
      })(),
      receipts: ((g as { refunds?: (Omit<SubPortalReceipt, "amount"> & { amount: unknown })[] }).refunds ?? []).map((r) => ({ number: r.number, received_on: r.received_on, amount: n(r.amount), method: r.method, about: r.about, status: r.status, cancelled_on: r.cancelled_on ?? null, at: r.at ?? null })),
    };
    return { ...shaped, agreed: portalAgreementValue(shaped, sub, vatRate, today), words: portalVatWords(shaped, sub, today) };
  });
  const statement = subStatement(
    agreements.map((g) => ({ id: g.id, contract: g.contract, client: g.client, scope: g.scope, stages: g.schedule === "stages" })),
    agreements.flatMap((g) => {
      const seq = g.dues.length ? dueOfWork(g.dues, g.work) : [];
      return g.work.map((w, i) => ({ ...w, note: null, agreement_id: g.id, due: g.dues.find((d) => d.seq === seq[i]) ?? null }));
    }),
    agreements.flatMap((g) => g.payments.map((p) => ({ ...p, agreement_id: g.id, received_at: p.ack?.status === "received" ? p.ack.received_at : null }))),
    agreements.flatMap((g) => (g.voids ?? []).map((v) => ({ ...v, agreement_id: g.id }))),
    agreements.flatMap((g) => g.backcharges.map((b) => ({ ...b, agreement_id: g.id }))),
    agreements.flatMap((g) => g.receipts.map((r) => ({ agreement_id: g.id, number: r.number, on: r.received_on, amount: r.amount, status: r.status, at: r.at, method: r.method }))),
    agreements.flatMap((g) => g.credit_notes.map((c) => ({ agreement_id: g.id, number: c.number, on: c.date, vat: c.vat, invoice_number: c.invoice_number }))),
    // offsets (4هـ-3 stage B, rule 9): his VAT on the work a deduction settled, his invoice on it
    agreements.flatMap((g) => (g.offsets ?? []).map((o) => ({ agreement_id: g.id, on: o.paid_on, amount: o.amount, vat: o.vat, invoice_number: o.invoice_number, estimated: o.estimated }))),
  );
  return {
    logoUrl: await portalLogo(admin, raw.org.id, raw.org.logo_path),
    limited: false,
    data: { org: { name: raw.org.name, legal_name: raw.org.legal_name, phone: raw.org.phone, brand: raw.org.brand, bank: raw.org.bank_iban ? { name: raw.org.bank_name ?? "", account_name: raw.org.bank_account_name ?? "", iban: raw.org.bank_iban } : null }, subcontractor: sub, vat_rate: vatRate, buyer: raw.buyer, expires_at: raw.expires_at, payday: raw.payday == null ? undefined : n(raw.payday), today, agreements, statement, maintenance, orders },
  };
}

/** One of his payment vouchers (print / PDF): the same token checks and per-IP limit as his page. */
export async function loadSubPortalVoucher(number: string, token: string, voucher: string): Promise<{ doc: SubVoucherDoc | null; org: DocOrg | null; brand: Brand | null }> {
  if (!SUB_NUMBER_RE.test(number) || !TOKEN_RE.test(token) || !SUB_VOUCHER_RE.test(voucher)) return { doc: null, org: null, brand: null };
  if ((await rateLimit(`sub:view:${await clientIp()}`, 30, 60)) !== "ok") return { doc: null, org: null, brand: null };
  const admin = createAdminClient();
  const [{ data, error }, acksRes] = await Promise.all([
    admin.rpc("subcontractor_portal_voucher", { p_number: number, p_token: token, p_voucher: voucher }),
    admin.rpc("subcontractor_portal_payment_acks", { p_number: number, p_token: token }),
  ]);
  if (acksRes.error) console.error("[sub-portal] receipts failed", { code: acksRes.error.code });
  const received = (Array.isArray(acksRes.data) ? (acksRes.data as unknown as { voucher: string; received_at: string | null }[]) : []).find((a) => a.voucher === voucher)?.received_at ?? null;
  if (error) {
    console.error("[sub-portal] voucher failed", { code: error.code });
    return { doc: null, org: null, brand: null };
  }
  const raw = data as unknown as (Omit<SubVoucherDoc, "org"> & { org: DocOrg & { id: string; logo_path: string | null; brand: Brand } }) | null;
  if (!raw) return { doc: null, org: null, brand: null };
  const { id, logo_path, brand, ...org } = raw.org;
  return {
    brand,
    org: { ...org, logoUrl: await portalLogo(admin, id, logo_path) },
    doc: { voucher: { ...raw.voucher, amount: n(raw.voucher.amount), cancelled: raw.voucher.cancelled ? { on: raw.voucher.cancelled.on } : null,
      earned_then: raw.voucher.earned_then == null ? null : n(raw.voucher.earned_then), paid_before: raw.voucher.paid_before == null ? null : n(raw.voucher.paid_before), taken_then: n(raw.voucher.taken_then ?? 0),
      vat: n(raw.voucher.vat ?? 0), taxable: n(raw.voucher.taxable ?? 0), rate: raw.voucher.rate == null ? undefined : n(raw.voucher.rate), invoice_number: raw.voucher.invoice_number ?? null, invoice_date: (raw.voucher as { invoice_date?: string | null }).invoice_date ?? null, earned_vat: !!raw.voucher.earned_vat,
      received_at: raw.voucher.cancelled ? null : received }, sub: (raw as unknown as { subcontractor: SubVoucherDoc["sub"] }).subcontractor, agreement: { ...raw.agreement, client: projectLabel(raw.agreement.client, (raw.agreement as { title?: string | null }).title) } },
  };
}

/** One of his receipt vouchers (piece 5ج-1, print / PDF): the same token checks and per-IP limit as his page. */
export async function loadSubPortalReceipt(number: string, token: string, receipt: string): Promise<{ doc: SubReceiptDoc | null; org: DocOrg | null; brand: Brand | null }> {
  if (!SUB_NUMBER_RE.test(number) || !TOKEN_RE.test(token) || !SUB_RECEIPT_RE.test(receipt)) return { doc: null, org: null, brand: null };
  if ((await rateLimit(`sub:view:${await clientIp()}`, 30, 60)) !== "ok") return { doc: null, org: null, brand: null };
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("subcontractor_portal_receipt", { p_number: number, p_token: token, p_receipt: receipt });
  if (error) {
    console.error("[sub-portal] receipt failed", { code: error.code });
    return { doc: null, org: null, brand: null };
  }
  const raw = data as unknown as ({ org: DocOrg & { id: string; logo_path: string | null; brand: Brand }; receipt: Record<string, unknown> & { cancelled: { on: string } | null }; subcontractor: SubReceiptDoc["sub"]; agreement: SubReceiptDoc["agreement"] & { title?: string | null } }) | null;
  if (!raw) return { doc: null, org: null, brand: null };
  const { id, logo_path, brand, ...org } = raw.org;
  const x = raw.receipt;
  return {
    brand,
    org: { ...org, logoUrl: await portalLogo(admin, id, logo_path) },
    doc: {
      receipt: { number: String(x.number), received_on: String(x.received_on), amount: n(x.amount), method: x.method as "cash" | "transfer", reference: (x.reference as string | null) ?? null, about: x.about as "refund" | "repair" | "mixed",
        earned_then: n(x.earned_then), paid_before: n(x.paid_before), received_before: n(x.received_before), taken_then: n(x.taken_then),
        // his copy: the day only, never the owner's reason
        cancelled: x.cancelled ? { on: x.cancelled.on } : null },
      sub: raw.subcontractor,
      agreement: { ...raw.agreement, client: projectLabel(raw.agreement.client, raw.agreement.title) },
    },
  };
}

export const SUB_INVOICE_RE = /^(INV|CN)-\d{4}-\d{3,6}$/;

/**
 * Our tax invoice to him for a repair deduction, or the credit note that cancelled it (piece 4هـ-3), under his
 * live link only (same token checks and per-IP limit as his page). Null = not his, not ours to him, or a bad link.
 */
export async function loadSubPortalInvoice(number: string, token: string, doc: string): Promise<{ doc: (InvoiceDoc & { credit: { invoice: string } | null }) | null; logoUrl: string | null; brand: Brand | null }> {
  const none = { doc: null, logoUrl: null, brand: null };
  if (!SUB_NUMBER_RE.test(number) || !TOKEN_RE.test(token) || !SUB_INVOICE_RE.test(doc)) return none;
  if ((await rateLimit(`sub:view:${await clientIp()}`, 30, 60)) !== "ok") return none;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("subcontractor_portal_invoice", { p_number: number, p_token: token, p_doc: doc });
  if (error) {
    console.error("[sub-portal] invoice failed", { code: error.code }); // never the message (it may hold the token)
    return none;
  }
  const x = data as unknown as (Record<string, unknown> & { org: { id: string; logo_path: string | null; brand: Brand }; seller: InvoiceParty; buyer: InvoiceParty }) | null;
  if (!x) return none;
  return {
    brand: x.org.brand,
    logoUrl: await portalLogo(admin, x.org.id, x.org.logo_path),
    doc: {
      party: "subcontractor", number: String(x.number), kind: x.kind === "tax" ? "tax" : "simple", issue_date: String(x.issue_date), due_date: String(x.due_date ?? x.issue_date),
      description: String(x.description ?? ""), seller: x.seller, buyer: x.buyer, subtotal: n(x.subtotal), vat_percent: n(x.vat_percent), vat: n(x.vat), total: n(x.total),
      paid: 0, credited: n(x.credited), contract: String(x.contract ?? ""), project: (x.title as string | null) ?? null, created_at: (x.created_at as string | undefined) ?? undefined, payment: null,
      credit: x.doc === "credit_note" ? { invoice: String(x.invoice ?? "") } : null,
    },
  };
}

/**
 * The storage path of a payment's transfer proof, under his live link only (same token checks and
 * per-IP limit as his page). Null = no such payment of his, no proof, or the link isn't valid.
 */
export async function loadSubPortalProof(number: string, token: string, voucher: string): Promise<{ path: string | null; limited: boolean }> {
  if (!SUB_NUMBER_RE.test(number) || !TOKEN_RE.test(token) || !SUB_VOUCHER_RE.test(voucher)) return { path: null, limited: false };
  const rl = await rateLimit(`sub:view:${await clientIp()}`, 30, 60);
  if (rl !== "ok") return { path: null, limited: true };
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("subcontractor_portal_proof", { p_number: number, p_token: token, p_voucher: voucher });
  if (error) {
    console.error("[sub-portal] proof failed", { code: error.code }); // never the message (it may hold the token)
    return { path: null, limited: false };
  }
  return { path: typeof data === "string" ? data : null, limited: false };
}

/** his agreement as his page shows it: the version waiting for him, else the one he signed (never a draft) — piece 5ب */
export type SubPortalAgreementDoc = {
  terms: AgreementTerms;
  version: number;
  status: "sent" | "signed";
  sent_at: string;
  signed_at: string | null;
  signed_name: string | null;
  signature: string | null;
  remark: string | null;
  remark_at: string | null;
  /** his ID / iqama is asked on signing (no unified number, never given on an earlier signature) */
  id_needed: boolean;
  /** his ID / iqama as written in this version (when he has no unified number) */
  id_number?: string | null;
  /** what staff changed after he signed */
  changed: TermChange[];
};

export async function loadSubPortalAgreement(number: string, token: string, agreement: string): Promise<{ doc: SubPortalAgreementDoc | null; logoUrl: string | null; brand: Brand | null }> {
  const none = { doc: null, logoUrl: null, brand: null };
  if (!SUB_NUMBER_RE.test(number) || !TOKEN_RE.test(token) || !SUB_AGREEMENT_RE.test(agreement)) return none;
  if ((await rateLimit(`sub:view:${await clientIp()}`, 30, 60)) !== "ok") return none;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("subcontractor_portal_agreement", { p_number: number, p_token: token, p_agreement: agreement });
  if (error) {
    // «not found» is his answer for someone else's / a draft agreement: no detail
    if (!/agreement not found/.test(error.message)) console.error("[sub-portal] agreement failed", { code: error.code });
    return none;
  }
  const raw = data as unknown as (SubPortalAgreementDoc & { org: { id: string; logo_path: string | null; brand: Brand } }) | null;
  if (!raw) return none;
  const { org, ...doc } = raw;
  return { doc, brand: org.brand, logoUrl: await portalLogo(admin, org.id, org.logo_path) };
}
