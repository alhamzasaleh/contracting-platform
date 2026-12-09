import { NextResponse, type NextRequest } from "next/server";
import { preparePlanRead } from "@/lib/data/plan-read";
import { sameOrigin } from "@/lib/same-origin";

// one sheet: the AI answers within 240 s (readPlan's own timeout)
export const maxDuration = 300;

const KEEP_ALIVE_MS = 15_000;

/**
 * «قراءة من المخطط»: one sheet per request, several requests at once (see `preparePlanRead`).
 * The checks run first and the answer starts at once — its headers carry a renewed session cookie
 * before the next sheet is sent with the old one (a refresh token used twice ends the session) —,
 * then the reading follows in the body when the AI is done (spaces meanwhile keep the line open;
 * JSON ignores them).
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const fd = await request.formData().catch(() => null);
  const prep = fd ? await preparePlanRead(fd) : { ok: false as const, error: "invalid" };
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (!prep.ok) return new NextResponse(JSON.stringify(prep), { headers });
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const tick = setInterval(() => controller.enqueue(enc.encode(" ")), KEEP_ALIVE_MS);
      try {
        const result = await prep.run().catch(() => ({ ok: false, error: "aiFailed" }));
        controller.enqueue(enc.encode(JSON.stringify(result)));
      } finally {
        clearInterval(tick);
        controller.close();
      }
    },
  });
  return new NextResponse(body, { headers });
}
