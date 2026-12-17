import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Staff: open the bank's transfer proof attached to a payment to a subcontractor (finance.view, like
 * his vouchers). The payment row and the file are read with the user's own client (RLS + the
 * transfer-proofs storage policy, both limited to his projects); the link lasts 10 minutes, never cached.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!can(session, "finance.view") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  // a cancelled voucher keeps its proof (its id moved to the void table with it)
  const [{ data: live }, { data: gone }] = await Promise.all([
    supabase.from("subcontractor_payments").select("proof_path").neq("method", "offset").eq("id", id).eq("organization_id", session.organization.id).maybeSingle(),
    supabase.from("subcontractor_payments_void").select("proof_path").eq("id", id).eq("organization_id", session.organization.id).maybeSingle(),
  ]);
  const data = live ?? gone;
  if (!data?.proof_path) return new NextResponse("Not found", { status: 404 });
  const { data: signed } = await supabase.storage.from("transfer-proofs").createSignedUrl(data.proof_path, 600);
  if (!signed?.signedUrl) return new NextResponse("Unavailable", { status: 503 });
  return NextResponse.redirect(signed.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
