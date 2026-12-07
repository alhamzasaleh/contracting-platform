import { z } from "zod";
import { CLIENT_NUMBER_RE } from "@/lib/client-page-shared";
import { TOKEN_RE } from "@/lib/portal-token";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const schema = z.object({ number: z.string().regex(CLIENT_NUMBER_RE), token: z.string().regex(TOKEN_RE) }).strict();

/**
 * The client's own page, once it runs in a real browser, says it was opened (staff see «فتحها أول
 * مرة»). A link preview (WhatsApp drawing the card) never runs it; a signed-in staff member's own
 * visit is ignored. The database checks the token (public.client_page_seen, service role).
 * Never logs the body: it carries the token.
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return new Response(null, { status: 400 });
  try {
    const { data } = await (await createClient()).auth.getClaims();
    if (data?.claims?.sub) return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  } catch {
    // no / unreadable session: a visitor
  }
  if ((await rateLimit(`client-page:seen:${await clientIp()}`, 30, 600)) !== "ok") return new Response(null, { status: 429 });
  const { error } = await createAdminClient().rpc("client_page_seen", { p_number: parsed.data.number, p_token: parsed.data.token });
  if (error) console.error("[client-page] seen failed", { code: error.code });
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
