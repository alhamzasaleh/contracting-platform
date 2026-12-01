import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Staff: a client's photo / file / voice note from the inbox (inbox.manage). Read with the user's own
 * client (RLS + the wa-media storage policy); the address stays the same across the page's refreshes
 * (a voice note keeps playing), the 10-minute file link is made on each open and never cached.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!can(session, "inbox.manage") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("wa_messages").select("media_path").eq("id", id).eq("organization_id", session.organization.id).maybeSingle();
  if (!data?.media_path) return new NextResponse("Not found", { status: 404 });
  const { data: signed } = await supabase.storage.from("wa-media").createSignedUrl(data.media_path, 600);
  if (!signed?.signedUrl) return new NextResponse("Unavailable", { status: 503 });
  return NextResponse.redirect(signed.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
