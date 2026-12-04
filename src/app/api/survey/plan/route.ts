import { NextResponse, type NextRequest } from "next/server";
import { readPlanSheet } from "@/lib/data/plan-read";

// one sheet: the AI answers within 240 s (readPlan's own timeout)
export const maxDuration = 300;

/** «قراءة من المخطط»: one sheet per request, several requests at once (see `readPlanSheet`). */
export async function POST(request: NextRequest) {
  // the app's own pages only (a costly AI read on the user's session)
  if (request.headers.get("origin") !== request.nextUrl.origin) return new NextResponse("Forbidden", { status: 403 });
  const fd = await request.formData().catch(() => null);
  const result = fd ? await readPlanSheet(fd) : { ok: false as const, error: "invalid" };
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
