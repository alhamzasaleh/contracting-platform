import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;
export type ProjectType = "full" | "labour" | "supply";
export type QuoteVersionFacts = {
  version: number;
  projectType: ProjectType;
  /** the labour choice, shaped like `selection.labour` (for `loadBookingTeam`) */
  labour: { source: string | null; teamId: string | null; externalId: string | null } | null;
};

/**
 * What a member with quotes.view may know of a version's pricing inputs: its project type and labour
 * choice — never the margin or costs (`quote_versions.selection` needs costs.view; owner, Dec 2026).
 */
export async function loadQuoteFacts(supabase: Supabase, quoteId: string, versions: number[]): Promise<QuoteVersionFacts[]> {
  if (!versions.length) return [];
  const { data, error } = await supabase.rpc("quote_version_facts", { p_quote: quoteId, p_versions: versions });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    version: r.version,
    projectType: (["full", "labour", "supply"].includes(r.project_type) ? r.project_type : "full") as ProjectType,
    labour: r.labour,
  }));
}

/** The pricing inputs of the given versions (quotes.view + costs.view — the pricing editors). */
export async function loadQuoteSelections(supabase: Supabase, quoteId: string, versions: number[]): Promise<Map<number, unknown>> {
  if (!versions.length) return new Map();
  const { data, error } = await supabase.rpc("quote_selections", { p_quote: quoteId, p_versions: versions });
  if (error) throw error;
  return new Map((data ?? []).map((r) => [r.version, r.selection as unknown]));
}
