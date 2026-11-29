import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Staff: open the supplier quote a price was read from (costs.view). The price row and the file
 * are read with the user's own client (RLS + the supplier-docs storage policy); the link lasts 10 min.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!can(session, "costs.view") || !/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("product_prices").select("document_path").eq("id", id).eq("organization_id", session.organization.id).maybeSingle();
  if (!data?.document_path) return new NextResponse("Not found", { status: 404 });
  const { data: signed } = await supabase.storage.from("supplier-docs").createSignedUrl(data.document_path, 600);
  if (!signed?.signedUrl) return new NextResponse("Unavailable", { status: 503 });
  return NextResponse.redirect(signed.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
