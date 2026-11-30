import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Staff: open a transfer receipt the client sent (finance.view). The receipt row and the file are read
 * with the user's own client (RLS + the transfer-proofs storage policy, both limited to his projects);
 * the link lasts 10 minutes and is never cached.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!can(session, "finance.view") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("transfer_proofs").select("file_path").eq("id", id).eq("organization_id", session.organization.id).maybeSingle();
  if (!data?.file_path) return new NextResponse("Not found", { status: 404 });
  const { data: signed } = await supabase.storage.from("transfer-proofs").createSignedUrl(data.file_path, 600);
  if (!signed?.signedUrl) return new NextResponse("Unavailable", { status: 503 });
  return NextResponse.redirect(signed.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
