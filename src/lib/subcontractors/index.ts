/**
 * Subcontractors & petty cash (Phase 8) — pure helpers.
 */
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Postgres round(x, 2): half a halala away from zero (74.925 → 74.93), never float-wise down. */
const pg2 = (x: number) => Math.sign(x) * Math.round(Number((Math.abs(x) * 100).toFixed(6))) / 100;

/**
 * His VAT on an agreement (piece 2a, Dec 2026): the rate (pricing settings), whether the agreed price
 * includes it, and the day his registration took effect (null = not registered).
 */
export type AgreementVat = { rate: number; inclusive: boolean; since: string | null };

/** The most VAT his invoice may carry on a voucher — the database's `private.sub_invoice_vat_cap`:
 *  none unless he is registered on its day, else what its amount holds at the rate (Munira, round 11). */
export function invoiceVatCap(vat: AgreementVat | undefined, day: string, amount: number): number {
  if (!vat || !vat.since || vat.since > day || vat.rate <= 0 || !(amount > 0)) return 0;
  return pg2((amount * vat.rate) / (100 + vat.rate));
}
/**
 * The most VAT his invoice may carry on a voucher — `private.sub_invoice_vat_max`: what its amount holds, 15% of
 * the net of that amount, or the covered work's VAT (`covered` = the voucher's estimate), each a rounding of the
 * same base (his page: «فرق هللة … مقبول» — Munira, 2d round 4). Nothing when he isn't registered that day.
 */
export function invoiceVatMax(vat: AgreementVat | undefined, day: string, amount: number, covered = 0): number {
  const cap = invoiceVatCap(vat, day, amount);
  if (!(cap > 0) || !vat) return 0;
  const fromNet = pg2((pg2((amount * 100) / (100 + vat.rate)) * vat.rate) / 100);
  return Math.max(cap, fromNet, covered > 0 ? pg2(covered) : 0);
}
export type Agreement = { basis: "lump" | "per_m2"; rate: number; quantity_m2: number | null; vat?: AgreementVat };
type WorkLine = { quantity_m2: number | null; percent: number | null; amount: number };

/** One work line's split — the database's `private.sub_work_split`: not registered on its day → no VAT. */
export function splitLine(base: number, vat: AgreementVat | undefined, day: string) {
  const b = pg2(base);
  if (!vat || !vat.since || vat.since > day || vat.rate <= 0) return { net: b, vat: 0, amount: b };
  if (vat.inclusive) {
    const net = pg2(b / (1 + vat.rate / 100));
    return { net, vat: pg2(b - net), amount: b };
  }
  const v = pg2((b * vat.rate) / 100);
  return { net: b, vat: v, amount: pg2(b + v) };
}

export type SubWorkCostRow = { agreement_id: string; amount: number | string; net?: number | string | null; vat?: number | string | null; work_date?: string | null };

/**
 * A work line as the project's cost (rule 9, = private.project_actuals): before VAT while the company was
 * VAT-registered on the work's day (it recovers his VAT), else the total. Older rows without a split: the total.
 */
export function subWorkCost(w: SubWorkCostRow, orgVatSince: string | null): number {
  if (w.net == null) return Number(w.amount);
  const since = orgVatSince ? new Date(orgVatSince).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }) : null;
  const recovered = !!since && !!w.work_date && since <= w.work_date;
  return pg2(Number(w.net) + (recovered ? 0 : Number(w.vat ?? 0)));
}

const todayRiyadh = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });

/**
 * The agreement's value: the work recorded as recorded + what is left at today's VAT (Abdulaziz's rule 4).
 * Without work lines, the whole price at today's VAT.
 */
export function agreementTotal(g: Agreement, work: WorkLine[] = [], today: string = todayRiyadh()) {
  const price = g.basis === "lump" ? g.rate : g.rate * (g.quantity_m2 ?? 0);
  const done = work.reduce((s, w) => s + (g.basis === "per_m2" ? (w.quantity_m2 ?? 0) : (w.percent ?? 0)), 0);
  const leftShare = g.basis === "per_m2" ? Math.max(0, (g.quantity_m2 ?? 0) - done) * g.rate : (g.rate * Math.max(0, 100 - done)) / 100;
  const recorded = work.reduce((s, w) => s + w.amount, 0);
  // no VAT known (older callers): the price as agreed
  if (!g.vat) return r2(price);
  if (!work.length) return r2(splitLine(price, g.vat, today).amount);
  return r2(recorded + splitLine(leftShare, g.vat, today).amount);
}

const share = (g: Agreement & { work?: WorkLine[] }): number | null => {
  if (!g.work?.length) return null;
  if (g.basis === "per_m2") {
    if (!g.quantity_m2 || g.work.some((w) => w.quantity_m2 == null)) return null;
    return Math.min(100, Math.round((g.work.reduce((a, w) => a + (w.quantity_m2 ?? 0), 0) / g.quantity_m2) * 100));
  }
  if (g.work.some((w) => w.percent == null)) return null;
  return Math.min(100, Math.round(g.work.reduce((a, w) => a + (w.percent ?? 0), 0)));
};

/**
 * The agreement's value and its VAT were its price including VAT or not (the card's two answers, the dialog):
 * each recorded line priced again from its base on its own day — the database's reprice — + what is left at today's VAT.
 * Work before his registration keeps zero VAT (Saleh, Dec 2026).
 */
export function splitUnder(
  g: Agreement & { work?: (WorkLine & { work_date: string; net?: number; vat?: number })[] },
  inclusive: boolean,
  today: string = todayRiyadh(),
): { total: number; vat: number } {
  if (!g.vat) return { total: agreementTotal(g, g.work ?? [], today), vat: 0 };
  const vat = { ...g.vat, inclusive };
  const price = g.basis === "lump" ? g.rate : g.rate * (g.quantity_m2 ?? 0);
  const work = g.work ?? [];
  if (!work.length) {
    const s = splitLine(price, vat, today);
    return { total: r2(s.amount), vat: r2(s.vat) };
  }
  // the line's base: what the agreement priced it at (inclusive → its total, before VAT → its net)
  const lines = work.map((w) => splitLine(g.vat!.inclusive || w.net == null ? w.amount : w.net, vat, w.work_date));
  const done = work.reduce((a, w) => a + (g.basis === "per_m2" ? (w.quantity_m2 ?? 0) : (w.percent ?? 0)), 0);
  const leftShare = g.basis === "per_m2" ? Math.max(0, (g.quantity_m2 ?? 0) - done) * g.rate : (g.rate * Math.max(0, 100 - done)) / 100;
  const left = splitLine(leftShare, vat, today);
  return { total: r2(lines.reduce((a, l) => a + l.amount, 0) + left.amount), vat: r2(lines.reduce((a, l) => a + l.vat, 0) + left.vat) };
}

/** The agreement's value were its price including VAT or not (= splitUnder().total). */
export const valueUnder = (g: Parameters<typeof splitUnder>[0], inclusive: boolean, today?: string) => splitUnder(g, inclusive, today).total;

/** Earned so far vs paid (no retention): what's due now, what's left on the agreement, and warnings. */
/**
 * Below zero, what the balance is made of: `ahead` = paid beyond the work done (an advance), `owesUs` = what the
 * approved repair deductions took past what he was owed (Munira / Sara, round 3: a balance of −200 can be 100 of each).
 */
export function creditSplit(earned: number, paid: number, taken: number) {
  const ahead = r2(Math.max(0, paid - earned));
  return { ahead, owesUs: r2(Math.max(0, paid + taken - earned - ahead)) };
}

export function subSummary(g: Agreement & { work?: WorkLine[] }, earned: number, paid: number, taken = 0) {
  const total = agreementTotal(g, g.work ?? []);
  return {
    total,
    earned: r2(earned),
    paid: r2(paid),
    /** an approved repair deduction on it (piece 4هـ-2): lowers what is due, like a payment */
    taken: r2(taken),
    due: r2(Math.max(0, earned - paid - taken)),
    remaining: r2(total - paid - taken),
    // paid ahead of the work done (warn, don't block) — a repair deduction is never an advance: it is what he owes us
    // back (Sara, round 3: paid 1,200 for 1,200 of work, then 180 taken off, read «advance 180» with a red warning)
    overpaid: paid > earned + 0.005,
    ...creditSplit(earned, paid, taken),
    overEarned: earned > total + 0.005, // more work recorded than agreed (variation?)
    // the share of the job done (m² or %), not of the money: his VAT starts part way (Sara, Dec 2026)
    progress: share(g) ?? (total > 0 ? Math.min(100, Math.round((earned / total) * 100)) : 0),
  };
}

/** What a work entry earns (the database computes the same; shown before saving). */
export const workAmount = (g: Agreement, input: { quantity_m2?: number | null; percent?: number | null }, day: string = todayRiyadh()) =>
  splitLine(g.basis === "per_m2" ? (input.quantity_m2 ?? 0) * g.rate : (g.rate * (input.percent ?? 0)) / 100, g.vat, day).amount;

/** His account on an agreement once one work entry is deleted: said before deleting (left < 0 = paid ahead). */
export function afterWorkDeleted(work: { id: string; amount: number }[], paid: number, id: string) {
  const earned = r2(work.reduce((s, w) => s + (w.id === id ? 0 : w.amount), 0));
  return { earned, paid: r2(paid), left: r2(earned - paid) };
}

/** What is still left to record on an agreement: area (per m²) or share of the job in % (lump sum). The database refuses more. */
export function workRemaining(g: Agreement, work: { quantity_m2: number | null; percent: number | null }[]): number {
  const done = work.reduce((s, w) => s + (g.basis === "per_m2" ? (w.quantity_m2 ?? 0) : (w.percent ?? 0)), 0);
  return r2(Math.max(0, (g.basis === "per_m2" ? (g.quantity_m2 ?? 0) : 100) - done));
}

/** A refused work entry (price_subcontractor_work) → a message key for the person. */
export function subWorkError(message: string | null | undefined): "subWorkOver" | "agreementClosed" | "futureDate" | null {
  if (!message) return null;
  if (message === "future date") return "futureDate";
  if (/more than the agreement/.test(message)) return "subWorkOver";
  if (/agreement is closed/.test(message)) return "agreementClosed";
  return null;
}

export type PettyEntry = { kind: "topup" | "expense" | "return"; amount: number };

/** Petty cash balance: top-ups minus expenses and cash returned. Negative = the holder fronted money. */
export const pettyBalance = (entries: PettyEntry[]) => r2(entries.reduce((s, e) => s + (e.kind === "topup" ? e.amount : -e.amount), 0));

/**
 * A voucher may already be in Qoyod (its cancellation is then refused — the reversal there isn't built):
 * the same rule as `private.sub_payment_void_qoyod`. Only a job queued and never claimed, or one that
 * stopped before reaching Qoyod (`missing:…`, `vat_split…`), is surely not there.
 */
export function voucherInQoyod(jobs: { status: string; first_claimed_at: string | null; last_error: string | null }[]) {
  return jobs.some(
    (j) =>
      !(
        (j.status === "queued" && !j.first_claimed_at) ||
        (j.status === "failed" && (j.last_error ?? "").startsWith("missing:")) ||
        // refused before posting: his invoice's VAT couldn't be laid on Qoyod lines (2d round 7)
        ((j.status === "queued" || j.status === "failed") && (j.last_error ?? "").startsWith("vat_split"))
      ),
  );
}

/**
 * The VAT a new voucher would carry — the database's `private.sub_payment_share` on what the card holds
 * (work lines in date order, live vouchers' own VAT): an estimate for the payment dialog («تقريباً»).
 */
export function voucherVat(
  g: { vat?: AgreementVat; work: { work_date: string; amount: number; vat?: number }[]; payments: { amount: number; vat?: number }[] },
  amount: number,
  day: string,
): number {
  const rate = g.vat?.rate ?? 0;
  if (!(amount > 0) || rate <= 0) return 0;
  const paid = g.payments.reduce((a, p) => a + p.amount, 0) + amount;
  const before = g.payments.reduce((a, p) => a + (p.vat ?? 0), 0);
  let cum = 0;
  let vat = 0;
  for (const w of [...g.work].filter((w) => w.work_date <= day).sort((a, b) => (a.work_date < b.work_date ? -1 : a.work_date > b.work_date ? 1 : 0))) {
    const part = Math.max(0, Math.min(cum + w.amount, paid) - cum);
    if (part > 0 && (w.vat ?? 0) > 0 && w.amount > 0) vat += ((w.vat ?? 0) * part) / w.amount;
    cum += w.amount;
  }
  const advance = Math.max(0, paid - cum);
  if (advance > 0 && g.vat?.since && g.vat.since <= day) vat += (advance * rate) / (100 + rate);
  const own = Math.max(pg2(vat) - before, 0);
  // covering only its own work, it carries those lines' VAT even a rounding above the whole figure
  // (the database's `private.sub_payment_share` — Munira, 2d round 4)
  const prior = paid - amount;
  let covered = 0;
  let c = 0;
  for (const w of [...g.work].filter((w) => w.work_date <= day).sort((a, b) => (a.work_date < b.work_date ? -1 : a.work_date > b.work_date ? 1 : 0))) {
    if ((w.vat ?? 0) > 0) covered += Math.max(0, Math.min(c + w.amount, paid) - Math.max(c, prior));
    c += w.amount;
  }
  covered = pg2(covered);
  const whole = pg2((covered * rate) / (100 + rate));
  if (covered > 0 && covered <= amount && own - whole >= 0 && own - whole <= 0.05) return own;
  return Math.min(own, pg2((amount * rate) / (100 + rate)));
}

/** His invoice number as the database keeps it (`private.sub_invoice_text`): trimmed, Arabic / Persian digits in Latin. */
export const invoiceText = (v: string) =>
  v.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).trim();

/** Another live voucher of his (any agreement given) carrying the same invoice number — said, never refused (Sara). */
export const invoiceTwin = <P extends { id: string; number: string; invoice_number?: string | null }>(payments: P[], value: string, except?: string): P | undefined => {
  const key = invoiceText(value).toLowerCase();
  return key ? payments.find((p) => p.id !== except && (p.invoice_number ?? "").toLowerCase() === key) : undefined;
};
