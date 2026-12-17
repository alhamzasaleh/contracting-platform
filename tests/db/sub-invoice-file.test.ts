import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * His tax invoice's file on a voucher (Saleh, 17 Dec 2026: «هل في مكان ارفع فيه صورة الفاتوره الضريبيه
 * بعد ما ادفع؟» → «اي اضيفهم»): attached when paying or later, finance.manage + the project only, kept
 * when the voucher is cancelled.
 */
let owner: string, fin: string, viewer: string, other: string, org: string, contract: string, contract2: string, agreement: string;

const obj = async (c: string, ext = "jpg", prefix = "subinv-") => {
  const name = `${org}/${c}/${prefix}${randomUUID()}.${ext}`;
  await asAdmin(async (q) => {
    await q("insert into storage.buckets (id, name, public) values ('transfer-proofs','transfer-proofs',false) on conflict do nothing");
    await q("insert into storage.objects (bucket_id, name) values ('transfer-proofs', $1)", [name]);
  });
  return name;
};
const attach = (user: string, payment: string, path: string | null, type: string | null = path ? "image/jpeg" : null) =>
  as({ userId: user }, async (q) => (await q<{ old: string | null }>("select public.set_sub_invoice_file($1,$2,$3) as old", [payment, path, type])).rows[0].old);
const pay = async (amount = 50) =>
  as({ userId: fin }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,$3,'transfer') returning id", [org, agreement, amount])).rows[0].id);
const fileOf = (payment: string) => asAdmin(async (q) => (await q<{ path: string; file_type: string }>("select path, file_type from public.subcontractor_invoice_files where payment_id = $1", [payment])).rows[0] ?? null);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500007101");
  fin = await createUser("966500007102");
  viewer = await createUser("966500007103");
  other = await createUser("966500007104");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org INV') as id")).rows[0].id);
  const mk = async () =>
    as({ userId: owner }, async (q) => {
      const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'عميل','966511117777','1099999999') returning id", [org])).rows[0].id;
      const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
      await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total) values ($1,$2,1,'{}','{}','{}',5000,5000)", [org, quote]);
      await q("select public.issue_quote($1, null)", [quote]);
      const c = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'sent') returning id", [org, quote, client])).rows[0].id;
      await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'كامل',100,5000,'custom')", [org, c]);
      return c;
    });
  contract = await mk();
  contract2 = await mk();
  await asAdmin((q) => q("update public.contracts set status = 'accepted', accepted_at = now() where id in ($1,$2)", [contract, contract2]));
  await as({ userId: owner }, (q) => q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'finance'),($1,$3,'viewer'),($1,$4,'finance')", [org, fin, viewer, other]));
  const sub = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول الكاميرات','966500009292') returning id", [org])).rows[0].id);
  agreement = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'تركيب','per_m2',20,100,'weekly',false) returning id", [org, sub, contract])).rows[0].id);
  await as({ userId: owner }, (q) => q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2, amount) values ($1,$2,50,0)", [org, agreement]));
});
afterAll(closePool);

describe("his invoice's file on a voucher", () => {
  it("finance attaches it, replaces it (the old path comes back to be removed) and removes it", async () => {
    const p = await pay();
    const a = await obj(contract);
    expect(await attach(fin, p, a)).toBeNull();
    expect(await fileOf(p)).toEqual({ path: a, file_type: "image/jpeg" });
    // the same file again (a lost answer): nothing changes
    expect(await attach(fin, p, a)).toBeNull();
    const b = await obj(contract, "pdf");
    expect(await attach(fin, p, b, "application/pdf")).toBe(a);
    expect(await fileOf(p)).toEqual({ path: b, file_type: "application/pdf" });
    expect(await attach(fin, p, null)).toBe(b);
    expect(await fileOf(p)).toBeNull();
  });

  it("only a file of that project, named for it, in the bucket, of its own type, used once", async () => {
    const p = await pay(40);
    await expectDenied(attach(fin, p, `${org}/${contract}/subinv-${randomUUID()}.jpg`), /invalid file/);
    await expectDenied(attach(fin, p, await obj(contract2)), /invalid file/);
    await expectDenied(attach(fin, p, await obj(contract, "jpg", "sub-")), /invalid file/);
    await expectDenied(attach(fin, p, await obj(contract), "application/pdf"), /invalid file/);
    await expectDenied(attach(fin, p, await obj(contract), "image/gif"), /invalid file/);
    const p2 = await pay(41);
    const used = await obj(contract);
    await attach(fin, p2, used);
    await expectDenied(attach(fin, p, used), /invalid file/);
  });

  it("users never write the table; a viewer can't attach; nor a member limited to other projects", async () => {
    const p = await pay(42);
    const f = await obj(contract);
    await expectDenied(attach(viewer, p, f), /not allowed/);
    await expectDenied(as({ userId: fin }, (q) => q("insert into public.subcontractor_invoice_files (organization_id, payment_id, agreement_id, contract_id, path, file_type) values ($1,$2,$3,$4,$5,'image/jpeg')", [org, p, agreement, contract, f])));
    await as({ userId: owner }, async (q) => {
      await q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, other]);
      await q("insert into public.project_members (organization_id, contract_id, user_id) values ($1,$2,$3)", [org, contract2, other]);
    });
    await expectDenied(attach(other, p, f), /not allowed/);
    await attach(fin, p, f);
    const seen = (u: string) => as({ userId: u }, async (q) => (await q<{ n: number }>("select count(*)::int as n from public.subcontractor_invoice_files where payment_id = $1", [p])).rows[0].n);
    expect(await seen(fin)).toBe(1);
    expect(await seen(other)).toBe(0);
    expect(await seen(viewer)).toBe(0);
  });

  it("a cancelled voucher keeps its file, and takes no new one", async () => {
    const p = await pay(43);
    const f = await obj(contract);
    await attach(fin, p, f);
    await as({ userId: owner }, (q) => q("select public.cancel_sub_payment($1, 'خطأ في المبلغ')", [p]));
    expect(await fileOf(p)).toEqual({ path: f, file_type: "image/jpeg" });
    await expectDenied(attach(fin, p, await obj(contract)), /not allowed/);
  });

  it("is in the audit log for who reads his vouchers", async () => {
    const n = await as({ userId: owner }, async (q) => (await q<{ n: number }>("select count(*)::int as n from public.audit_log where table_name = 'subcontractor_invoice_files'")).rows[0].n);
    expect(n).toBeGreaterThan(0);
  });
});
