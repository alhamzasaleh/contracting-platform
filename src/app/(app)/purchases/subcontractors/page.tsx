import { redirect } from "next/navigation";
import { SUB_NUMBER_RE } from "@/lib/subcontractors/statement";

/**
 * Subcontractors moved under «المشاريع» (owner, Dec 2026 — piece 3). Old links and notifications
 * stored before keep working: «?s=SC-…» opens his page, anything else the list.
 */
export default async function OldSubcontractorsPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const { s } = await searchParams;
  redirect(typeof s === "string" && SUB_NUMBER_RE.test(s) ? `/projects/subcontractors/${s}` : "/projects/subcontractors");
}
