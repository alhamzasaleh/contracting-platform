import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { can, getSession } from "@/lib/auth/session";
import { inputVatCsv, purchaseVatState, taxDay, vatQuarter, type VatPeriod } from "@/lib/finance/input-vat";
import { createClient } from "@/lib/supabase/server";

/** Purchase VAT for the accountant (finance.view + purchases.view; RLS and the member's projects apply). Never cached. */
export async function GET() {
  const session = await getSession();
  if (!can(session, "finance.view") || !can(session, "purchases.view")) return new NextResponse("Forbidden", { status: 403 });
  const t = await getTranslations("finance");
  const supabase = await createClient();
  const orgId = session.organization.id;
  const [{ data: purchases, error }, { data: periods, error: pErr }] = await Promise.all([
    supabase.from("purchases").select("id, number, contract_id, supplier_name, supplier_vat, invoice_number, invoice_date, recorded_at, subtotal, vat, vat_in_cost").eq("organization_id", orgId).eq("status", "recorded").gt("vat", 0).order("invoice_date").limit(20000),
    supabase.from("input_vat_periods").select("id, period, expected, recovered, recovered_on, closed_at, note").eq("organization_id", orgId),
  ]);
  if (error || pErr) return new NextResponse("Unavailable", { status: 503 });
  const closed: VatPeriod[] = (periods ?? []).map((q) => ({ ...q, expected: Number(q.expected), recovered: Number(q.recovered) }));
  const ids = [...new Set((purchases ?? []).map((p) => p.contract_id).filter(Boolean))] as string[];
  const { data: contracts } = ids.length ? await supabase.from("contracts").select("id, number").in("id", ids) : { data: [] };
  const num = new Map((contracts ?? []).map((c) => [c.id, c.number]));
  const state = { open: t("csvOpen"), closed: t("csvClosed"), noNumber: t("csvNoNumber") };
  const rows = (purchases ?? [])
    .filter((p) => p.recorded_at)
    .map((p) => {
      const v = { ...p, recorded_at: p.recorded_at!, vat: Number(p.vat), vat_in_cost: p.vat_in_cost ?? null };
      const day = taxDay(v);
      const q = vatQuarter(day);
      return {
        quarter: t("vatQuarter", { q: Math.floor((Number(q.slice(5, 7)) - 1) / 3) + 1, y: q.slice(0, 4) }),
        number: p.number, day, supplier: p.supplier_name ?? "", supplierVat: p.supplier_vat ?? "", invoice: p.invoice_number ?? "",
        subtotal: Number(p.subtotal), vat: Number(p.vat), project: p.contract_id ? (num.get(p.contract_id) ?? "") : t("vatStock"), state: state[purchaseVatState(v, closed)],
      };
    });
  const head = [t("csvQuarter"), t("csvNumber"), t("csvDay"), t("csvSupplier"), t("csvSupplierVat"), t("csvInvoice"), t("csvSubtotal"), t("csvVat"), t("csvProject"), t("csvState")];
  return new NextResponse(inputVatCsv(rows, head), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="purchase-vat.csv"', "Cache-Control": "no-store, private" },
  });
}
