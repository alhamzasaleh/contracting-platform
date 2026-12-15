/** The database's refusals of a payment / reopening of a subcontractor agreement → the screen's message key (null = not one of them). */
export const SUB_PAY_ERRORS = {
  "more than the agreement": "subPayOverAgreement",
  "more than he earned on a closed agreement": "subPayOverEarned",
  "order cancelled: its subcontractor agreement stays closed": "agreementOrderCancelled",
  "future date": "futureDate",
} as const;

export function subPayError(message: string): (typeof SUB_PAY_ERRORS)[keyof typeof SUB_PAY_ERRORS] | null {
  return (SUB_PAY_ERRORS as Record<string, (typeof SUB_PAY_ERRORS)[keyof typeof SUB_PAY_ERRORS]>)[message] ?? null;
}
