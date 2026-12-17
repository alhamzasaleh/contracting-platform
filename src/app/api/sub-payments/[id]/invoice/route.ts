import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Staff: open the file of his tax invoice attached to a voucher (Saleh, Dec 2026) — finance.view, like
 * his vouchers and their transfer proofs. Read with the user's own client (RLS + the transfer-proofs
 * storage policy, both limited to his projects); a cancelled voucher keeps its file. 10-minute link, never cached.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!can(session, "finance.view") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("subcontractor_invoice_files").select("path").eq("payment_id", id).eq("organization_id", session.organization.id).maybeSingle();
  if (!data?.path) return new NextResponse("Not found", { status: 404 });
  const { data: signed } = await supabase.storage.from("transfer-proofs").createSignedUrl(data.path, 600);
  if (!signed?.signedUrl) return new NextResponse("Unavailable", { status: 503 });
  return NextResponse.redirect(signed.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
