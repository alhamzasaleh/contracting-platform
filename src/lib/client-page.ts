import "server-only";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { portalLogo } from "@/lib/portal";
import { TOKEN_RE } from "@/lib/portal-token";
import { createAdminClient } from "@/lib/supabase/admin";
import { CLIENT_NUMBER_RE, type ClientPageData } from "@/lib/client-page-shared";

export type { ClientPageData, ClientPageProject } from "@/lib/client-page-shared";

/**
 * The client's own page (/c/<CL-…>/<token>, owner Dec 2026): every project of his that was sent to
 * him, each opening its own client page (/p/<number>/<the same token>). Read by the server only:
 * rate limited per IP, then the database checks the token by its hash, expiry and revocation
 * (service role only). Holds names and states only — prices stay on each project's page.
 */
type Loaded = { data: ClientPageData | null; logoUrl: string | null; limited: boolean; unavailable?: boolean };

export async function loadClientPage(number: string, token: string): Promise<Loaded> {
  if (!CLIENT_NUMBER_RE.test(number) || !TOKEN_RE.test(token)) return { data: null, logoUrl: null, limited: false };
  const rl = await rateLimit(`client-page:view:${await clientIp()}`, 30, 60);
  if (rl === "limited") return { data: null, logoUrl: null, limited: true };
  if (rl !== "ok") return { data: null, logoUrl: null, limited: false, unavailable: true };
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("client_page_view", { p_number: number, p_token: token });
  if (error) {
    console.error("[client-page] view failed", { code: error.code }); // never the message (it may hold the token)
    return { data: null, logoUrl: null, limited: false };
  }
  const raw = data as unknown as (Omit<ClientPageData, "org"> & { org: ClientPageData["org"] & { id: string; logo_path: string | null } }) | null;
  if (!raw) return { data: null, logoUrl: null, limited: false };
  // first visit, for the staff's «opened» line (never blocks the page)
  void admin.rpc("client_page_seen", { p_number: number, p_token: token }).then(({ error: e }) => e && console.error("[client-page] seen failed", { code: e.code }));
  return {
    logoUrl: await portalLogo(admin, raw.org.id, raw.org.logo_path),
    limited: false,
    data: {
      org: { name: raw.org.name, legal_name: raw.org.legal_name, phone: raw.org.phone, whatsapp: raw.org.whatsapp, brand: raw.org.brand },
      client: raw.client,
      expires_at: raw.expires_at,
      projects: raw.projects ?? [],
    },
  };
}
