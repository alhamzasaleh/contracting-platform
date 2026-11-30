import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { runBackground } from "@/lib/background";
import { backgroundSecret } from "@/lib/background-hook";
import { clientIp, rateLimit } from "@/lib/rate-limit";

/**
 * The database's wake-up call (pg_net, after a transaction queued a push / WhatsApp / client message):
 * checks the shared secret, answers at once and sends the queue afterwards.
 * Anything else is refused. Never logs the request (it carries the secret).
 */
export const maxDuration = 60;

export async function POST(req: Request) {
  const ip = await clientIp();
  // a rate check that's briefly unavailable never drops a genuine wake-up (the secret still decides)
  if ((await rateLimit(`background:${ip}`, 120, 60)) === "limited") return new Response(null, { status: 429 });
  const auth = req.headers.get("authorization") ?? "";
  // the kept secret, else read again once (it may have changed since this server started)
  if (!matches(auth, await backgroundSecret()) && !matches(auth, await backgroundSecret(true))) {
    return new Response(null, { status: 401 });
  }
  after(() => runBackground(200));
  return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });
}

function matches(auth: string, secret: string | null): boolean {
  if (!secret) return false;
  const expected = `Bearer ${secret}`;
  return auth.length === expected.length && timingSafeEqual(Buffer.from(auth), Buffer.from(expected));
}
