import { redirect } from "next/navigation";

/** Subcontractors moved under «المشاريع» (piece 3, Dec 2026). */
export default async function P({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const { s } = await searchParams;
  redirect(s ? `/dev/preview/projects/subcontractors/${s}` : "/dev/preview/projects/subcontractors");
}
