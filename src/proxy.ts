import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { normalizeSupabaseUrl } from "@/env";
import { TILE_HOSTS, VECTOR_HOSTS } from "@/components/maps/tiles";

/**
 * Runs before every page request:
 *  1. Generates a per-request CSP nonce (strict script policy).
 *  2. Refreshes the Supabase session cookie.
 *  3. Shows the public site (/site) at "/" to everyone — staff too: their home is /dashboard
 *     (Saleh, Dec 2026: one address for both «غير منطقي») — and sends signed-out
 *     visitors of any other private page to /login (pages still re-check on the server).
 */

const PUBLIC_PATHS = ["/login", "/auth", "/p", "/m", "/s", "/site", "/setup", "/dev/preview", "/offline"];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function buildCsp(nonce: string, supabaseUrl?: string) {
  const isDev = process.env.NODE_ENV === "development";
  const supabase = supabaseUrl ? new URL(supabaseUrl).origin : "";
  const supabaseWs = supabase.replace(/^http/, "ws");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Inline style attributes are needed by animation libraries; scripts stay strict.
    "style-src 'self' 'unsafe-inline'",
    // map backgrounds (src/components/maps/tiles.ts) — images and data only, never scripts
    `img-src 'self' blob: data: ${TILE_HOSTS.join(" ")} ${supabase}`.trim(),
    "font-src 'self' data:",
    `connect-src 'self' ${VECTOR_HOSTS.join(" ")} ${supabase} ${supabaseWs}`.trim(),
    // clients' voice notes / videos in the inbox (short-lived signed links to private storage)
    `media-src 'self' blob: ${supabase}`.trim(),
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const supabaseUrl = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const csp = buildCsp(nonce, supabaseUrl);
  const { pathname, search } = request.nextUrl;

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const finalize = (res: NextResponse) => {
    res.headers.set("Content-Security-Policy", csp);
    return res;
  };

  // Not connected to Supabase yet: show the friendly setup page.
  if (!supabaseUrl || !supabaseKey) {
    if (isPublic(pathname)) return finalize(NextResponse.next({ request: { headers: requestHeaders } }));
    return finalize(NextResponse.redirect(new URL("/setup", request.url)));
  }

  let response = NextResponse.next({ request: { headers: requestHeaders } });

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request: { headers: requestHeaders } });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });

  // Validates the JWT (signature + expiry) and refreshes it if needed.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  // lastcoat.sa: the address itself is always the company's site; staff have /dashboard
  if (pathname === "/") {
    const rewrite = NextResponse.rewrite(new URL(`/site${search}`, request.url), { request: { headers: requestHeaders } });
    for (const c of response.cookies.getAll()) rewrite.cookies.set(c);
    return finalize(rewrite);
  }

  if (!signedIn && !isPublic(pathname)) {
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", `${pathname}${search}`);
    const redirect = NextResponse.redirect(url);
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return finalize(redirect);
  }

  // a signed-in user opening the sign-in page goes home — but never the page's own server call:
  // right after Face ID / fingerprint the browser already holds the session and the form calls
  // finishPasskeySignIn on /login; redirecting that POST cut it off («ما وصل الطلب»)
  if (signedIn && pathname === "/login" && request.method === "GET") {
    const redirect = NextResponse.redirect(new URL("/dashboard", request.url));
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return finalize(redirect);
  }

  return finalize(response);
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|icons/|manifest.webmanifest|sw.js|robots.txt|sitemap.xml|maplibre/|e1x7dq67abuwdmhp48jfyp696fv8g6.html).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
