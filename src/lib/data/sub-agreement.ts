import "server-only";
import { notFound } from "next/navigation";
import type { SessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { AgreementTerms } from "@/lib/subcontractors/agreement";
import type { AgreementDocVersion } from "@/components/subcontractors/agreement-document";

export type SubAgreementDoc = { terms: AgreementTerms; version: AgreementDocVersion; sub: string };

/**
 * The staff copy of an agreement (piece 5ب, ق12): a chosen version (`?v=n`), else the one he signed last, else the one
 * waiting for him, else a draft from the live agreement. `draft` = the live terms as they would be sent now (the send
 * dialog's «اقرأ قبل الإرسال» after an edit — Sara, round 2). Reads under RLS (purchases.view + costs.view + the project).
 */
export async function loadSubAgreementDoc(session: SessionContext, number: string, v?: number | null, draftOnly = false): Promise<SubAgreementDoc> {
  const supabase = await createClient();
  const { data: g, error } = await supabase
    .from("subcontractor_agreements")
    .select("id, subcontractor_id")
    .eq("organization_id", session.organization.id)
    .eq("number", number)
    .maybeSingle();
  if (error) throw error;
  if (!g) notFound();
  const [{ data: versions, error: ve }, { data: sub }] = await Promise.all([
    supabase
      .from("subcontractor_agreement_versions")
      .select("version, status, terms, sent_at, signed_at, signed_name, signature, id_number")
      .eq("agreement_id", g.id)
      .order("version", { ascending: false }),
    supabase.from("subcontractors").select("number").eq("id", g.subcontractor_id).maybeSingle(),
  ]);
  if (ve) throw ve;
  const list = versions ?? [];
  const pick = draftOnly ? undefined : v != null ? list.find((x) => x.version === v) : (list.find((x) => x.status === "signed") ?? list.find((x) => x.status === "sent"));
  if (!draftOnly && v != null && !pick) notFound();
  if (pick) {
    return {
      terms: pick.terms as AgreementTerms,
      version: { version: pick.version, status: pick.status, sent_at: pick.sent_at, signed_at: pick.signed_at, signed_name: pick.signed_name, signature: pick.signature, id_number: pick.id_number },
      sub: sub?.number ?? "",
    };
  }
  const { data: draft, error: de } = await supabase.rpc("sub_agreement_draft", { p_agreement: g.id });
  if (de) throw de;
  if (!draft) notFound();
  return { terms: draft as unknown as AgreementTerms, version: null, sub: sub?.number ?? "" };
}
