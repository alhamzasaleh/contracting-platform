import { z } from "zod";
import { NUMBER_RE } from "@/lib/portal";
import { TOKEN_RE } from "@/lib/portal-token";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const schema = z.object({ number: z.string().regex(NUMBER_RE), token: z.string().regex(TOKEN_RE) }).strict();

/**
 * The client page, once it runs in a real browser, says it was opened (owner, Nov 2026, §3.18).
 * A link preview (WhatsApp drawing the card) fetches the HTML only and never calls this; a signed-in
 * staff member's own visit is ignored. The
 * database checks the token and decides whom to tell (public.portal_seen, service role).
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
  // a signed-in staff member opening the client's link (to check it) is not the client: never told,
  // so the real first open still reaches the team (clients never sign in to the app)
  try {
    const { data } = await (await createClient()).auth.getClaims();
    if (data?.claims?.sub) return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  } catch {
    // no / unreadable session: a visitor
  }
  const ip = await clientIp();
  if ((await rateLimit(`portal:seen:${ip}`, 30, 600)) !== "ok") return new Response(null, { status: 429 });
  const admin = createAdminClient();
  // someone else opening a project shared with him (this project only) is not the client opening it
  const { data: shared } = await admin.rpc("portal_link_single", { p_number: parsed.data.number, p_token: parsed.data.token });
  if (shared !== false) return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  const { error } = await admin.rpc("portal_seen", { p_number: parsed.data.number, p_token: parsed.data.token });
  if (error) console.error("[portal] seen failed", { code: error.code });
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
