/** Only these print pages may be rendered as PDF for staff (signed in). */
export const STAFF_DOCS =
  /^(quotations|contracts|invoices|receipts|handover|payment-vouchers|measurements|credit-notes|sub-payments|sub-receipts|sub-agreements|addenda|owner|cash-transfers|custody)\/[A-Z]{1,3}-\d{4}-\d{3,6}$|^payroll\/\d{4}-(0[1-9]|1[0-2])$|^subcontractors\/SC-\d{4}-\d{3,6}\/statement$|^(quotations|contracts)\/[A-Z]{1,3}-\d{4}-\d{3,6}\/(materials(\/priced)?|framing)$/;

/** The download's name from the document path: Q-2026-001, Q-2026-001-materials-priced, 2026-11. */
export const pdfDocName = (path: string) => path.split("/").slice(1).join("-");

/** A client page's PDF takes the visitor's language and digits only: never a session cookie (the page works by its token). */
export function portalPdfCookies(all: readonly { name: string; value: string }[]): { name: string; value: string }[] {
  return all.filter((c) => c.name === "NEXT_LOCALE" || c.name === "numerals").map(({ name, value }) => ({ name, value }));
}
