import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * «مدفوعة الآن» (owner, Nov 2026): public.submit_purchase_paid records the purchase and its supplier
 * payment in one step. Above the approval limit the choice is kept on the purchase and the payment is
 * recorded by the database when the purchase is approved — never lost, never typed by hand.
 */
let owner: string, fin: string, buyer: string, org: string;
const today = () => asAdmin((q) => q<{ d: string }>("select to_char((now() at time zone 'Asia/Riyadh')::date, 'YYYY-MM-DD') as d")).then((r) => r.rows[0].d);

async function draft(userId: string, total: number, invoiceDate: string | null = null) {
  return as({ userId }, async (q) => {
    const p = (await q<{ id: string; number: string }>(
      "insert into public.purchases (organization_id, supplier_name, invoice_date, subtotal, vat, total) values ($1,'مورد',$2,$3,0,$3) returning id, number",
      [org, invoiceDate, total],
    )).rows[0];
    await q("insert into public.purchase_lines (organization_id, purchase_id, seq, kind, description, quantity, unit_price, amount) values ($1,$2,1,'expense','بند',1,$3,$3)", [org, p.id, total]);
    return p;
  });
}
const row = (id: string) =>
  asAdmin((q) => q<{ status: string; paid_on: string | null; paid_from: string | null; pay_now_on: string | null; pay_now_from: string | null }>(
    "select status, to_char(paid_on,'YYYY-MM-DD') as paid_on, paid_from, to_char(pay_now_on,'YYYY-MM-DD') as pay_now_on, pay_now_from from public.purchases where id = $1", [id],
  )).then((r) => r.rows[0]);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009401");
  fin = await createUser("966500009402");
  buyer = await createUser("966500009403");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'), ($1,$3,'supervisor')", [org, fin, buyer]);
    await q("insert into public.pricing_settings (organization_id, purchase_approval_limit) values ($1, 5000) on conflict (organization_id) do update set purchase_approval_limit = 5000", [org]);
  });
});
afterAll(closePool);

describe("submit_purchase_paid", () => {
  it("under the limit: recorded and paid at once (bank / cash, the chosen day)", async () => {
    const d = await today();
    const p = await draft(fin, 300, d);
    const r = await as({ userId: fin }, (q) => q<{ s: string }>("select public.submit_purchase_paid($1,$2,'cash') as s", [p.id, d]));
    expect(r.rows[0].s).toBe("recorded");
    expect(await row(p.id)).toMatchObject({ status: "recorded", paid_on: d, paid_from: "cash", pay_now_on: null });
  });

  it("above the limit: the choice waits on the purchase and is paid by the approval", async () => {
    const d = await today();
    const p = await draft(fin, 9000, d);
    const r = await as({ userId: fin }, (q) => q<{ s: string }>("select public.submit_purchase_paid($1,$2,'bank') as s", [p.id, d]));
    expect(r.rows[0].s).toBe("pending_approval");
    expect(await row(p.id)).toMatchObject({ status: "pending_approval", paid_on: null, pay_now_on: d, pay_now_from: "bank" });
    // the approver sees on the approval that approving records the payment
    const ap = await asAdmin((q) => q<{ details: Record<string, unknown> }>("select details from public.approvals where entity_id = $1 and status = 'pending'", [p.id]));
    expect(ap.rows[0].details).toMatchObject({ pay_now_on: d, pay_now_from: "bank" });
    await as({ userId: owner }, (q) => q("update public.approvals set status = 'approved' where entity_id = $1 and status = 'pending'", [p.id]));
    expect(await row(p.id)).toMatchObject({ status: "recorded", paid_on: d, paid_from: "bank", pay_now_on: null, pay_now_from: null });
  });

  it("rejected: the waiting choice goes (never paid by a later submit)", async () => {
    const p = await draft(fin, 8000, await today());
    await as({ userId: fin }, async (q) => q("select public.submit_purchase_paid($1,$2,'bank')", [p.id, await today()]));
    await as({ userId: owner }, (q) => q("update public.approvals set status = 'rejected' where entity_id = $1 and status = 'pending'", [p.id]));
    expect(await row(p.id)).toMatchObject({ status: "rejected", pay_now_on: null });
    // submitted again without the choice: recorded once approved, never paid by itself
    await as({ userId: fin }, (q) => q("select public.submit_purchase($1)", [p.id]));
    await as({ userId: owner }, (q) => q("update public.approvals set status = 'approved' where entity_id = $1 and status = 'pending'", [p.id]));
    expect(await row(p.id)).toMatchObject({ status: "recorded", paid_on: null });
  });
  it("finance only; nobody writes the choice or the payment by hand", async () => {
    const p = await draft(buyer, 200, await today());
    await expectDenied(as({ userId: buyer }, async (q) => q("select public.submit_purchase_paid($1,$2,'bank')", [p.id, await today()])), /not allowed|permission/);
    expect((await row(p.id)).status).toBe("draft");
    await expectDenied(as({ userId: fin }, async (q) => q("update public.purchases set pay_now_on = $2, pay_now_from = 'bank' where id = $1", [p.id, await today()])), /submit_purchase_paid/);
  });

  it("a day in the future or before the invoice is refused, and nothing is recorded", async () => {
    const p = await draft(fin, 200, "2026-11-20");
    await expectDenied(as({ userId: fin }, (q) => q("select public.submit_purchase_paid($1,'2026-11-19','bank')", [p.id])), /invalid payment/);
    await expectDenied(as({ userId: fin }, (q) => q("select public.submit_purchase_paid($1, (now() at time zone 'Asia/Riyadh')::date + 2,'bank')", [p.id])), /invalid payment/);
    await expectDenied(as({ userId: fin }, (q) => q("select public.submit_purchase_paid($1,'2026-11-21','cheque')", [p.id])), /invalid payment/);
    // without an invoice date (Qoyod dates the bill by it; a payment can't come before its bill)
    const noDate = await draft(fin, 200);
    await expectDenied(as({ userId: fin }, async (q) => q("select public.submit_purchase_paid($1,$2,'bank')", [noDate.id, await today()])), /invalid payment/);
    expect((await row(p.id)).status).toBe("draft");
  });
});
