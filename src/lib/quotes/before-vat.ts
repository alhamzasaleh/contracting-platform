/**
 * Registering for VAT (owner, Dec 2026: «العبرة بتاريخ توقيع العقد»): a version priced without VAT
 * before the company got its VAT number can't become a contract after it — the same rule as the
 * database's private.version_before_vat (organizations.vat_since is set by the database).
 */
export function pricedBeforeVat(vatSince: string | null | undefined, v: { created_at: string; vat_percent: number | string | null } | null | undefined): boolean {
  if (!vatSince || !v) return false;
  return Number(v.vat_percent ?? 0) === 0 && new Date(v.created_at).getTime() < new Date(vatSince).getTime();
}

type Db = { from: (t: "quote_versions") => { select: (c: string) => { eq: (k: string, v: unknown) => { eq: (k: string, v: unknown) => { maybeSingle: () => PromiseLike<{ data: { created_at: string; vat_percent: number | string | null } | null }> } } } } };

/** The client accepted, on his page, a version priced before the registration: the owner may price it again (the database clears his answer). */
export async function acceptedBeforeVat(supabase: unknown, vatSince: string | null | undefined, quote: { id: string; client_version?: number | null; current_version?: number | null }): Promise<boolean> {
  if (!vatSince) return false;
  const version = quote.client_version ?? quote.current_version;
  if (version == null) return false;
  const { data } = await (supabase as Db).from("quote_versions").select("created_at, vat_percent").eq("quote_id", quote.id).eq("version", version).maybeSingle();
  return pricedBeforeVat(vatSince, data);
}

/**
 * Additional works priced without VAT once the company is registered — the database's addenda_before_vat
 * (vat_percent 0, an amount): never sent nor accepted any more. A draft is fixed by saving it again
 * (the server prices it at today's VAT); otherwise cancel it and make a new one (Dec 2026).
 */
export function addendumBeforeVat(registered: boolean, a: { status: string; vat_percent?: number | string | null; amount: number | string | null }): boolean {
  if (!registered) return false;
  if (a.status === "accepted" || a.status === "cancelled" || a.status === "rejected") return false;
  return Number(a.vat_percent ?? 0) === 0 && Number(a.amount ?? 0) > 0;
}
