/**
 * The record-payment dialog's amount (Sara, batch 9: it showed 3678.9799999999996 and called a full
 * payment partial). Money is in whole halalas; «partial» uses the database's half-halala tolerance
 * (`record_client_payment`), so what is left never stays «requested» by a rounding crumb.
 */
const halalas = (n: number) => Math.round(n * 100) / 100;

export function paymentPrefill(outstanding: number, initial?: { amount: number }): string {
  return String(halalas(initial?.amount ?? outstanding));
}

export function partialPayment(amount: number, outstanding: number): boolean {
  return amount < halalas(outstanding) - 0.005;
}
