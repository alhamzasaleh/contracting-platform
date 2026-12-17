/**
 * Taking a repair's cost off the subcontractor who declined it (piece 4هـ-2, Abdulaziz's sheet): pure rules
 * the maintenance card uses; the database (`record_sub_backcharge`) checks the same and more (his VAT
 * registration, his agreement on the project).
 */
type Status = "pending" | "approved" | "rejected" | "cancelled";
type Req = {
  status: string; covered: boolean | null; cost: number | null;
  forwards?: { sub_id?: string; sub_name: string; status: string }[];
  backcharges?: { sub_id: string; amount: number; net?: number; status: Status }[];
};

const live = (s: Status) => s === "pending" || s === "approved";
const r2 = (n: number) => Math.round(n * 100) / 100;

/** what can still be taken off: the repair's cost less every waiting / approved deduction on it, before VAT (4هـ-3) */
export function backchargeLeft(r: Req) {
  if (!r.cost || r.cost <= 0) return 0;
  return Math.max(0, r2(r.cost - (r.backcharges ?? []).filter((b) => live(b.status)).reduce((a, b) => a + (b.net ?? b.amount), 0)));
}

/**
 * our VAT on a deduction (piece 4هـ-3): the cost × the rate, rounded half up exactly as the database's
 * round(net × rate / 100, 2) — in decimal, never binary (33.30 × 15 = 499.49999… in floating point; Munira)
 */
export function backchargeVat(net: number, rate: number): { vat: number; total: number } {
  const vat = Math.round(Number((net * rate).toFixed(6))) / 100;
  return { vat, total: r2(net + vat) };
}

/** who it can be taken off: each subcontractor who declined it, once the repair is done, covered and costed, without a live deduction */
export function backchargeTargets(r: Req): { id: string; name: string }[] {
  if ((r.status !== "resolved" && r.status !== "closed") || r.covered === false || backchargeLeft(r) <= 0) return [];
  const taken = new Set((r.backcharges ?? []).filter((b) => live(b.status)).map((b) => b.sub_id));
  // his LATEST forward decides (bug-hunter): declined, then sent again and repaired by him = nothing to take off
  const last = new Map<string, { name: string; status: string }>();
  for (const f of r.forwards ?? []) if (f.sub_id) last.set(f.sub_id, { name: f.sub_name, status: f.status });
  return [...last].filter(([id, f]) => f.status === "declined" && !taken.has(id)).map(([id, f]) => ({ id, name: f.name }));
}

const ERRORS: [string, string][] = [
  ["more than the repair cost", "backchargeOverCost"],
  ["subcontractor address missing", "backchargeNoAddress"],
  ["tax status changed", "backchargeTaxChanged"],
  ["he did not decline it", "backchargeNotDeclined"],
  ["repair not done", "backchargeNotDone"],
  ["request not covered", "backchargeNotCovered"],
  ["already deducted", "backchargeTwice"],
  ["subcontractor not on this project", "backchargeNoAgreement"],
  ["already decided", "backchargeDecided"],
  ["a reason is required", "backchargeReason"],
  ["cost below the deduction", "backchargeCostBelow"],
  ["not allowed", "noAccess"],
  ["his invoice is on the offset", "backchargeOffsetInvoiced"],
  ["voucher in a closed quarter", "subPayClosedQuarter"],
];
/** the database's refusals as the screen names them (`errors.<key>`) */
export function backchargeError(message: string | undefined): string {
  return ERRORS.find(([m]) => message?.includes(m))?.[1] ?? "error";
}
