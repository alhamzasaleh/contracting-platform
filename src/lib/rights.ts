/** Whose rights the line names (owner, Nov 2026): the establishment's legal name, else its name. */
export function rightsName(org: { name: string; legal_name?: string | null; legalName?: string | null }): string {
  return (org.legal_name ?? org.legalName)?.trim() || org.name;
}

/** The year in Riyadh, so the server (UTC) and the browser print the same year on New Year's night. */
export function riyadhYear(now: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Riyadh", year: "numeric" }).format(now));
}
