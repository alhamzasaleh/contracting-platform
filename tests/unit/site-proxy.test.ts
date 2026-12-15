import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * lastcoat.sa (owner, Nov 2026): a visitor at the address sees the company's site; staff signed
 * in get their home there; every other private page still sends visitors to sign in.
 */
let signedIn = false;
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getClaims: async () => ({ data: signedIn ? { claims: { sub: "u1" } } : null }) } }),
}));

const env = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, site: process.env.NEXT_PUBLIC_SITE_URL };
beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
});
afterAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = env.url;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = env.key;
  process.env.NEXT_PUBLIC_SITE_URL = env.site;
});

const call = async (path: string) => {
  const { proxy } = await import("@/proxy");
  return proxy(new NextRequest(new URL(path, "https://lastcoat.sa")));
};

describe("the address itself", () => {
  it("shows the public site to a visitor, keeping the address", async () => {
    signedIn = false;
    const res = await call("/");
    expect(res.headers.get("x-middleware-rewrite")).toBe("https://lastcoat.sa/site");
    expect(res.headers.get("location")).toBeNull();
  });
  it("shows the public site to signed-in staff too: the dashboard has its own address (Saleh, Dec 2026)", async () => {
    signedIn = true;
    const res = await call("/");
    expect(res.headers.get("x-middleware-rewrite")).toBe("https://lastcoat.sa/site");
    expect(res.headers.get("location")).toBeNull();
  });
  it("the dashboard is a private page: a visitor goes to sign in, staff stay", async () => {
    signedIn = false;
    expect((await call("/dashboard")).headers.get("location")).toBe("https://lastcoat.sa/login?next=%2Fdashboard");
    signedIn = true;
    const res = await call("/dashboard");
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });
  it("after signing in, and for any unsafe «next», staff land on the dashboard", async () => {
    const { safeNext } = await import("@/lib/validation/phone");
    expect(safeNext(undefined)).toBe("/dashboard");
    expect(safeNext("//evil.com")).toBe("/dashboard");
    expect(safeNext("/")).toBe("/dashboard");
    expect(safeNext("/projects")).toBe("/projects");
  });
  it("still sends a visitor of a private page to sign in", async () => {
    signedIn = false;
    const res = await call("/clients");
    expect(res.headers.get("location")).toBe("https://lastcoat.sa/login?next=%2Fclients");
  });
  it("lets visitors open /site directly", async () => {
    signedIn = false;
    const res = await call("/site");
    expect(res.headers.get("location")).toBeNull();
  });
});

describe("search engines", () => {
  it("may read the address only, and the sitemap lists it", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://lastcoat.sa";
    const robots = (await import("@/app/robots")).default();
    expect(robots.rules).toEqual({ userAgent: "*", allow: "/$", disallow: "/" });
    expect(robots.sitemap).toBe("https://lastcoat.sa/sitemap.xml");
    const map = (await import("@/app/sitemap")).default();
    expect(map.map((m) => m.url)).toEqual(["https://lastcoat.sa/"]);
  });
  it("the sitemap is reachable without signing in", async () => {
    const { config } = await import("@/proxy");
    expect(config.matcher[0].source).toContain("sitemap.xml");
  });
});

describe("signing in with Face ID / fingerprint (owner, Nov 2026: «ما وصل الطلب» after the face was accepted)", () => {
  const post = async (path: string, headers: Record<string, string>) => {
    const { proxy } = await import("@/proxy");
    return proxy(new NextRequest(new URL(path, "https://lastcoat.sa"), { method: "POST", headers }));
  };

  it("the sign-in page's own server call, made right after the passkey set the session, is never redirected", async () => {
    signedIn = true;
    const res = await post("/login", { "next-action": "abc123", "content-type": "text/plain;charset=UTF-8" });
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("location")).toBeNull();
  });

  it("a failed enrolment's report (also a server call on /login, signed in after the code) isn't redirected either", async () => {
    signedIn = true;
    const res = await post("/login?next=%2Fprojects", { "next-action": "def456" });
    expect(res.headers.get("location")).toBeNull();
  });

  it("opening the sign-in page while signed in goes to the dashboard", async () => {
    signedIn = true;
    const res = await call("/login");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/dashboard");
  });
});
