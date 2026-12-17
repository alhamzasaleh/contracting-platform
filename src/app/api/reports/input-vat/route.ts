import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { can, getSession } from "@/lib/auth/session";
import { creditVatState, inputVatCsv, purchaseVatState, taxDay, vatQuarter, voucherTaxDay, voucherVatState, type VatPeriod } from "@/lib/finance/input-vat";
import { loadVatCredits, loadVatSince, loadVatVouchers } from "@/lib/data/input-vat";
import { createClient } from "@/lib/supabase/server";

/** Purchase VAT for the accountant (finance.view + purchases.view; RLS and the member's projects apply). Never cached. */
export async function GET() {
  const session = await getSession();
  if (!can(session, "finance.view") || !can(session, "purchases.view")) return new NextResponse("Forbidden", { status: 403 });
  const t = await getTranslations("finance");
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: purchases, error }, { data: periods, error: pErr }, vouchers, vatSince, credits] = await Promise.all([
    supabase.from("purchases").select("id, number, contract_id, supplier_name, supplier_vat, invoice_number, invoice_date, recorded_at, subtotal, vat, vat_in_cost").eq("organization_id", orgId).eq("status", "recorded").gt("vat", 0).order("invoice_date").limit(20000),
    supabase.from("input_vat_periods").select("id, period, expected, expected_subs, vat_since, recovered, recovered_on, closed_at, note").eq("organization_id", orgId),
    loadVatVouchers(supabase, orgId).catch(() => null),
    loadVatSince(supabase, orgId).catch(() => undefined),
    loadVatCredits(supabase, orgId).catch(() => null),
  ]);
  if (error || pErr || !vouchers || vatSince === undefined || !credits) return new NextResponse("Unavailable", { status: 503 });
  const closed: VatPeriod[] = (periods ?? []).map((q) => ({ ...q, expected: Number(q.expected), expected_subs: Number(q.expected_subs ?? 0), recovered: Number(q.recovered) }));
  const ids = [...new Set([...(purchases ?? []).map((p) => p.contract_id), ...vouchers.map((v) => v.contract_id), ...credits.map((n) => n.contract_id)].filter(Boolean))] as string[];
  const { data: contracts } = ids.length ? await supabase.from("contracts").select("id, number").in("id", ids) : { data: [] };
  const num = new Map((contracts ?? []).map((c) => [c.id, c.number]));
  const state = { open: t("csvOpen"), closed: t("csvClosed"), noNumber: t("csvNoNumber"), noInvoice: t("csvNoInvoice"), beforeReg: t("csvBeforeReg") };
  const quarterOf = (day: string) => {
    const q = vatQuarter(day);
    return t("vatQuarter", { q: Math.floor((Number(q.slice(5, 7)) - 1) / 3) + 1, y: q.slice(0, 4) });
  };
  const purchaseRows = (purchases ?? [])
    .filter((p) => p.recorded_at)
    .map((p) => {
      const v = { ...p, recorded_at: p.recorded_at!, vat: Number(p.vat), vat_in_cost: p.vat_in_cost ?? null };
      const day = taxDay(v);
      return {
        quarter: quarterOf(day), kind: t("csvKindPurchase"),
        number: p.number, day, supplier: p.supplier_name ?? "", supplierVat: p.supplier_vat ?? "", invoice: p.invoice_number ?? "",
        subtotal: Number(p.subtotal), vat: Number(p.vat), project: p.contract_id ? (num.get(p.contract_id) ?? "") : t("vatStock"), state: state[purchaseVatState(v, closed)],
      };
    });
  // subcontractors' vouchers carrying VAT (piece 2c-1): his invoice's date, else the voucher's
  const voucherRows = vouchers.map((v) => {
    const day = voucherTaxDay(v);
    return {
      quarter: quarterOf(day), kind: v.number ? t("csvKindVoucher") : t("csvKindOffset"), number: v.number, day, supplier: v.sub.name, supplierVat: v.sub_vat ?? "", invoice: v.invoice_number ?? "",
      subtotal: Math.max(0, v.taxable - v.vat), vat: v.vat, project: v.contract_id ? (num.get(v.contract_id) ?? "") : "", state: state[voucherVatState(v, closed, vatSince)],
    };
  });
  // his credit notes (piece 5ج-2): negative, in the quarter of their own date; «invoice» = his invoice it lowers
  const creditRows = credits.map((n) => ({
    quarter: quarterOf(n.note_date), kind: t("csvKindSubCredit"), number: n.note_number, day: n.note_date, supplier: n.sub.name, supplierVat: n.sub_vat ?? "", invoice: n.invoice_number ?? "",
    subtotal: -n.net, vat: -n.vat, project: n.contract_id ? (num.get(n.contract_id) ?? "") : "", state: state[creditVatState(n, closed, vatSince)],
  }));
  const rows = [...purchaseRows, ...voucherRows, ...creditRows].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const head = [t("csvQuarter"), t("csvKind"), t("csvNumber"), t("csvDay"), t("csvSupplier"), t("csvSupplierVat"), t("csvInvoice"), t("csvSubtotal"), t("csvVat"), t("csvProject"), t("csvState")];
  return new NextResponse(inputVatCsv(rows, head), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="purchase-vat.csv"', "Cache-Control": "no-store, private" },
  });
}
