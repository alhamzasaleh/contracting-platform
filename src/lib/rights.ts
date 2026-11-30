/** The year in Riyadh, so the server (UTC) and the browser print the same year on New Year's night. */
export function riyadhYear(now: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Riyadh", year: "numeric" }).format(now));
}
