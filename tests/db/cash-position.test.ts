import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asServer, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Bank and box balances (owner, Nov 2026): public.cash_movements(org, since) lists every amount the
 * app recorded after a day — receipts in, supplier / subcontractor / payroll / reward / refund
 * payments out, petty cash — with its account (bank | cash). finance.view only; a project the
 * viewer can't see still counts, without its number.
 */
let owner: string, fin: string, restricted: string, sup: string, org: string, client: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
type Move = { day: string; account: string; amount: string; kind: string; number: string | null };
const moves = (user: string, since = "2000-01-01") =>
  as({ userId: user }, (q) => q<Move>("select to_char(day,'YYYY-MM-DD') as day, account, amount, kind, number from public.cash_movements($1, $2::date) order by kind, account", [org, since])).then((r) => r.rows);

async function paidContract(total: number): Promise<{ id: string; number: string; payment: string }> {
  const token = "tok_" + randomBytes(24).toString("hex");
  const made = await as({ userId: owner }, async (q) => {
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',$3,$3)", [org, quote, total]);
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,$4,'sent') returning id, number", [org, quote, client, total])).rows[0];
    const payment = (await q<{ id: string }>("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'دفعة',100,$3,'signing') returning id", [org, c.id, total])).rows[0].id;
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '60 days')", [org, c.id, hash(token)]);
    return { ...c, payment, token };
  });
  await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [made.number, made.token]));
  return made;
}

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009501");
  fin = await createUser("966500009502");
  restricted = await createUser("966500009503");
  sup = await createUser("966500009504");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'),($1,$3,'finance'),($1,$4,'supervisor')", [org, fin, restricted, sup]);
    await q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, restricted]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل','966511112222','1000000008') returning id", [org])).rows[0].id;
  });
  const c = await paidContract(10000);
  await as({ userId: fin }, async (q) => {
    await q("select public.record_client_payment($1, current_date, 6000, 'transfer', null)", [c.payment]);
    await q("select public.record_client_payment($1, current_date, 4000, 'cash', null)", [c.payment]);
    // a purchase for the project, paid from the box
    const p = (await q<{ id: string }>("insert into public.purchases (organization_id, supplier_name, contract_id, invoice_date, subtotal, vat, total) values ($1,'مورد',$2,current_date,300,0,300) returning id", [org, c.id])).rows[0].id;
    await q("insert into public.purchase_lines (organization_id, purchase_id, seq, kind, description, quantity, unit_price, amount) values ($1,$2,1,'expense','بند',1,300,300)", [org, p]);
    await q("select public.submit_purchase_paid($1, (now() at time zone 'Asia/Riyadh')::date, 'cash')", [p]);
    // petty cash: 1000 into the custody, 150 spent
    const acc = (await q<{ id: string }>("insert into public.petty_cash_accounts (organization_id, holder_id, name) values ($1,$2,'عهدة المشرف') returning id", [org, sup])).rows[0].id;
    await q("insert into public.petty_cash_entries (organization_id, account_id, kind, amount, description) values ($1,$2,'topup',1000,'تعبئة')", [org, acc]);
    await q("insert into public.petty_cash_entries (organization_id, account_id, kind, amount, description) values ($1,$2,'expense',150,'بنزين')", [org, acc]);
  });
});
afterAll(closePool);

describe("cash_movements", () => {
  it("receipts in by their method, the purchase out of the box, petty cash bank → box → spent", async () => {
    const m = await moves(fin);
    const sum = (account: string) => m.filter((x) => x.account === account).reduce((s, x) => s + Number(x.amount), 0);
    expect(m.filter((x) => x.kind === "receipt").map((x) => [x.account, Number(x.amount)]).sort()).toEqual([["bank", 6000], ["cash", 4000]]);
    expect(m.find((x) => x.kind === "purchase")).toMatchObject({ account: "cash", amount: "-300.00" });
    expect(m.filter((x) => x.kind === "petty_topup").map((x) => [x.account, Number(x.amount)]).sort()).toEqual([["bank", -1000], ["cash", 1000]]);
    expect(m.find((x) => x.kind === "petty_expense")).toMatchObject({ account: "cash", amount: "-150.00" });
    expect(sum("bank")).toBe(5000);
    expect(sum("cash")).toBe(4550);
    expect(m.find((x) => x.kind === "purchase")?.number).toMatch(/^PO-/);
  });
  it("only after the day given", async () => {
    expect(await moves(fin, "2999-01-01")).toEqual([]);
  });
  it("a project out of the viewer's scope still counts, without its number", async () => {
    const m = await moves(restricted);
    expect(m.filter((x) => x.kind === "receipt")).toHaveLength(2);
    expect(m.find((x) => x.kind === "purchase")?.number).toBeNull();
    expect(m.find((x) => x.kind === "receipt")?.number).toBeNull();
  });
  it("finance.view only", async () => {
    await expectDenied(moves(sup), /not allowed|permission/);
  });
});

describe("box balance setting", () => {
  it("finance keeps the box's balance and day next to the bank's", async () => {
    await as({ userId: fin }, (q) => q("insert into public.finance_settings (organization_id, cash_balance, cash_balance_on, box_balance, box_balance_on) values ($1, 50000, current_date - 1, 2000, current_date - 1) on conflict (organization_id) do update set box_balance = 2000, box_balance_on = current_date - 1", [org]));
    const r = await asAdmin((q) => q<{ box: string }>("select box_balance as box from public.finance_settings where organization_id = $1", [org]));
    expect(Number(r.rows[0].box)).toBe(2000);
  });
});
