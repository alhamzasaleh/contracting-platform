import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { detailsToFill, documentIsSupplier, withoutBuyer, type SupplierDetails } from "@/lib/catalogue/supplier-details";

type Client = Awaited<ReturnType<typeof createClient>>;

/** The document's own name and VAT number, with the details read from it. */
export type ReadSupplierDetails = SupplierDetails & { doc_name: string | null; doc_vat: string | null };

/**
 * Fills a supplier's missing unified number / address / city from his own document (owner, Dec 2026):
 * only when the document is his (VAT numbers, else names), never with our company's own details,
 * and each column only while it is still empty (a concurrent edit by the owner is never overwritten).
 * Returns the columns written; an error is returned, never thrown.
 */
export async function fillSupplierDetails(supabase: Client, orgId: string, supplierId: string, read: ReadSupplierDetails): Promise<{ filled: string[]; error?: string }> {
  const [{ data: rec }, { data: org }] = await Promise.all([
    supabase.from("suppliers").select("name, vat_number, cr_number, address, city").eq("id", supplierId).eq("organization_id", orgId).maybeSingle(),
    supabase.from("organizations").select("cr_number, address, city").eq("id", orgId).maybeSingle(),
  ]);
  if (!rec || !documentIsSupplier({ name: read.doc_name, vat: read.doc_vat }, rec)) return { filled: [] };
  const fill = detailsToFill(rec, withoutBuyer(read, org ?? { cr_number: null, address: null, city: null }));
  const filled: string[] = [];
  for (const [col, value] of Object.entries(fill) as [keyof SupplierDetails, string][]) {
    const { data, error } = await supabase.from("suppliers").update(col === "cr_number" ? { cr_number: value } : col === "address" ? { address: value } : { city: value }).eq("id", supplierId).eq("organization_id", orgId).is(col, null).select("id");
    if (error) return { filled, error: error.code ?? "error" };
    if (data?.length) filled.push(col);
  }
  return { filled };
}

/** Our company's details, to drop them from what is read for a new supplier. */
export async function orgDetails(supabase: Client, orgId: string): Promise<SupplierDetails> {
  const { data } = await supabase.from("organizations").select("cr_number, address, city").eq("id", orgId).maybeSingle();
  return data ?? { cr_number: null, address: null, city: null };
}
