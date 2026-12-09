import "server-only";
import { projectLabel } from "@/lib/project-label";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import type { Brand } from "@/lib/supabase/database.types";
import { MARKETER_NUMBER_RE } from "@/lib/marketers";
import type { PartnerDeal } from "@/lib/marketers/pipeline";
import { portalLogo } from "@/lib/portal";
import { TOKEN_RE } from "@/lib/portal-token";
import type { PaymentVoucherDoc } from "@/lib/data/marketers";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The success partner's own page (/m/<MK-…>/<token>). Read by the server only: rate limited per IP,
 * then the database checks the token by its hash, expiry, revocation and that the partner is active
 * (public.marketer_portal_view, service role only). It holds no prices, contract values, places, client phones or IDs.
 */
export type MarketerPortalData = {
  org: { name: string; legal_name: string | null; phone: string | null; brand: Brand };
  marketer: { number: string; name: string; commission_percent: number };
  expires_at: string;
  /** every client who came through him and where each stands (src/lib/marketers/pipeline.ts) */
  deals: PartnerDeal[];
};

type Loaded = { data: MarketerPortalData | null; logoUrl: string | null; limited: boolean; unavailable?: boolean };

export async function loadMarketerPortal(number: string, token: string): Promise<Loaded> {
  if (!MARKETER_NUMBER_RE.test(number) || !TOKEN_RE.test(token)) return { data: null, logoUrl: null, limited: false };
  const rl = await rateLimit(`marketer:view:${await clientIp()}`, 30, 60);
  if (rl === "limited") return { data: null, logoUrl: null, limited: true };
  // can't check the limit (database unreachable) → refuse, never let it through
  if (rl !== "ok") return { data: null, logoUrl: null, limited: false, unavailable: true };
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("marketer_portal_view", { p_number: number, p_token: token });
  if (error) {
    // never log the message (it may contain the token)
    console.error("[marketer-portal] view failed", { code: error.code });
    return { data: null, logoUrl: null, limited: false };
  }
  const raw = data as unknown as (MarketerPortalData & { org: { id: string; logo_path: string | null } }) | null;
  if (!raw) return { data: null, logoUrl: null, limited: false };
  const n = (v: unknown) => Number(v ?? 0);
  const logoUrl = await portalLogo(admin, raw.org.id, raw.org.logo_path);
  return {
    logoUrl,
    limited: false,
    data: {
      org: { name: raw.org.name, legal_name: raw.org.legal_name, phone: raw.org.phone, brand: raw.org.brand },
      marketer: { ...raw.marketer, commission_percent: n(raw.marketer.commission_percent) },
      expires_at: raw.expires_at,
      deals: (raw.deals ?? []).map((d) => ({
        ...d,
        // «العميل · اسم المشروع» (owner, Dec 2026: one client with two projects must read as two lines)
        client: projectLabel(d.client, d.title),
        reward: !d.reward
          ? null
          : d.reward.kind === "expected"
            ? { kind: "expected", min: n(d.reward.min), max: n(d.reward.max) }
            : { ...d.reward, amount: n(d.reward.amount), paid_amount: n(d.reward.paid_amount), vouchers: (d.reward.vouchers ?? []).map((v) => ({ ...v, amount: n(v.amount) })) },
      })),
    },
  };
}

export const VOUCHER_RE = /^PV-\d{4}-\d{3,6}$/;

/** One of the partner's own payment vouchers (print / PDF): the same token checks and per-IP limit as his page. */
export async function loadMarketerVoucher(number: string, token: string, voucher: string): Promise<{ doc: PaymentVoucherDoc | null; brand: Brand | null }> {
  if (!MARKETER_NUMBER_RE.test(number) || !TOKEN_RE.test(token) || !VOUCHER_RE.test(voucher)) return { doc: null, brand: null };
  if ((await rateLimit(`marketer:view:${await clientIp()}`, 30, 60)) !== "ok") return { doc: null, brand: null };
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("marketer_portal_voucher", { p_number: number, p_token: token, p_voucher: voucher });
  if (error) {
    console.error("[marketer-portal] voucher failed", { code: error.code });
    return { doc: null, brand: null };
  }
  const raw = data as unknown as (Omit<PaymentVoucherDoc, "org"> & { org: PaymentVoucherDoc["org"] & { id: string; logo_path: string | null; brand: Brand } }) | null;
  if (!raw) return { doc: null, brand: null };
  const n = (v: unknown) => Number(v ?? 0);
  const { id, logo_path, brand, ...org } = raw.org;
  return {
    brand,
    doc: {
      org: { ...org, logoUrl: await portalLogo(admin, id, logo_path) },
      voucher: { ...raw.voucher, amount: n(raw.voucher.amount), paid_before: n(raw.voucher.paid_before) },
      marketer: raw.marketer,
      // his own copy: the reward and his percentage, never the contract's value
      contract: { number: raw.contract.number, client: projectLabel(raw.contract.client, (raw.contract as { title?: string | null }).title), percent: n(raw.contract.percent) },
    },
  };
}
