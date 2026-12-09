import { NextResponse } from "next/server";
import { loadSubPortalProof } from "@/lib/sub-portal";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

/**
 * The subcontractor's page → the bank's transfer proof of one payment to him (owner, Dec 2026). The database
 * checks his link (hash, expiry, revocation, active) and that the payment is his; the private file is then
 * opened with a 10-minute signed URL, never cached. Not a staff route: no session involved.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ number: string; token: string; sp: string }> }) {
  const { number, token, sp } = await params;
  const { path, limited } = await loadSubPortalProof(decodeURIComponent(number), token, decodeURIComponent(sp));
  if (limited) return new NextResponse("Too many requests", { status: 429 });
  if (!path) return new NextResponse("Not found", { status: 404 });
  const { data: signed } = await createAdminClient().storage.from("transfer-proofs").createSignedUrl(path, 600);
  if (!signed?.signedUrl) return new NextResponse("Unavailable", { status: 503 });
  return NextResponse.redirect(signed.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
