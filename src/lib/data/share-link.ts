import "server-only";
import type { createClient } from "@/lib/supabase/server";

export type ShareLinkState = { expires_at: string; open_count: number; last_opened_at: string | null } | null;

/**
 * The live view-only link given to someone else for this quote (before a contract) or contract —
 * shown on its page with «إيقاف رابط المشاهدة». Only its state: the link itself is never stored.
 */
export async function loadShareLink(supabase: Awaited<ReturnType<typeof createClient>>, doc: { quote: string } | { contract: string }): Promise<ShareLinkState> {
  let q = supabase.from("client_portal_links").select("expires_at, open_count, last_opened_at").eq("single", true).is("revoked_at", null).gt("expires_at", new Date().toISOString());
  q = "contract" in doc ? q.eq("contract_id", doc.contract) : q.eq("quote_id", doc.quote).is("contract_id", null);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0] ?? null;
}
