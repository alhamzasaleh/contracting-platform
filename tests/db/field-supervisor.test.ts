import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Field supervisor «مشرف ميداني» (owner, Dec 2026): runs the site — stages, visits, maintenance,
 * purchases for his projects, quantities without prices — and never reads a selling price, a contract
 * value, a payment, a subcontractor's money or a repair's cost.
 */
let owner: string, field: string, scoped: string, sup: string;
let org: string, client: string, contract: { id: string; number: string }, draftContract: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const VIEW = JSON.stringify({ method: "unit", service: "gypsum", discountPercent: 0, vatPercent: 15, subtotal: 5000, discount: 0,
  workTypes: [{ workType: "ceilings", area: 100, pricePerM2: 50, total: 5000 }] });

async function makeContract(accept: boolean) {
  const token = "tok_" + randomBytes(24).toString("hex");
  const made = await as({ userId: owner }, async (q) => {
    const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
    await asServer(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, total, vat_percent) values ($1,$2,1,'{}','{}',$3::jsonb,5000,5750,15)", [org, quote, VIEW]);
    await q("select public.issue_quote($1, null)", [quote]);
    const c = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,5750,'sent') returning id, number", [org, quote, client])).rows[0];
    await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'الدفعة',100,5750,'custom')", [org, c.id]);
    await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '60 days')", [org, c.id, hash(token)]);
    return c;
  });
  if (accept) await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [made.number, token]));
  return made;
}

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009001");
  field = await createUser("966500009002");
  scoped = await createUser("966500009003");
  sup = await createUser("966500009004");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org F') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'field'),($1,$3,'field'),($1,$4,'supervisor')", [org, field, scoped, sup]);
    await q("update public.memberships set project_scope = 'assigned' where organization_id = $1 and user_id = $2", [org, scoped]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number, city) values ($1,'عميل ميداني','966511119999','1000000008','الرياض') returning id", [org])).rows[0].id;
  });
  contract = await makeContract(true);
  draftContract = (await makeContract(false)).id;
  await asAdmin(async (q) => {
    const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول جبس', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
    const ag = (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule) values ($1,$2,$3,'أسقف',  'per_m2', 12, 100, 'weekly') returning id", [org, sub, contract.id])).rows[0].id;
    await q("insert into public.subcontractor_work (organization_id, agreement_id, quantity_m2, amount) values ($1,$2,40,480)", [org, ag]);
    await q("insert into public.addenda (organization_id, contract_id, title, description, amount, vat, total, extra_days, status) values ($1,$2,'إضافة','أعمال إضافية',1000,150,1150,3,'sent')", [org, contract.id]);
    await q("insert into public.maintenance_requests (organization_id, contract_id, body, covered, cost) values ($1,$2,'تشقق في السقف',true,300)", [org, contract.id]);
  });
});
afterAll(closePool);

describe("field supervisor role", () => {
  it("has its own permissions and can be invited", async () => {
    const perms = await as({ userId: field }, async (q) => (await q<{ p: string[] }>("select private.member_permissions($1, auth.uid()) as p", [org])).rows[0].p);
    expect([...perms].sort()).toEqual(["projects.manage", "projects.quantities", "projects.view", "purchases.manage", "purchases.view", "schedule.view"]);
    await as({ userId: owner }, (q) => q("insert into public.member_invitations (organization_id, phone, role) values ($1,'966500009099','field')", [org]));
  });

  it("can't read contracts, quotes, payments or invoices directly", async () => {
    await as({ userId: field }, async (q) => {
      for (const t of ["contracts", "quotes", "quote_versions", "quote_version_costs", "contract_payments", "invoices", "client_receipts", "addenda", "contract_measurements", "subcontractor_agreements", "subcontractor_work", "subcontractor_payments"]) {
        expect((await q(`select 1 from public.${t}`)).rowCount, t).toBe(0);
      }
    });
  });

  it("lists accepted projects through project_contracts, without the value", async () => {
    const rows = await as({ userId: field }, async (q) => (await q<Record<string, unknown>>("select * from public.project_contracts($1)", [org])).rows);
    expect(rows.map((r) => r.id)).toEqual([contract.id]);
    expect(rows[0]).not.toHaveProperty("total");
    expect(rows[0].client_name).toBe("عميل ميداني");
    expect(rows[0].client_phone).toBe("966511119999");
    expect(rows[0].client_number).toBeNull(); // no clients.view → no link to the client's file
    // a supervisor with quotes.view sees the draft too
    const all = await as({ userId: sup }, async (q) => (await q<{ id: string }>("select id from public.project_contracts($1)", [org])).rows.map((r) => r.id));
    expect(all).toEqual(expect.arrayContaining([contract.id, draftContract]));
  });

  it("sees only his assigned projects when scoped", async () => {
    const before = await as({ userId: scoped }, async (q) => (await q("select 1 from public.project_contracts($1)", [org])).rowCount);
    expect(before).toBe(0);
    await as({ userId: owner }, (q) => q("insert into public.project_members (organization_id, contract_id, user_id) values ($1,$2,$3)", [org, contract.id, scoped]));
    const after = await as({ userId: scoped }, async (q) => (await q("select 1 from public.project_contracts($1)", [org])).rowCount);
    expect(after).toBe(1);
  });

  it("reads the same quantities as the bill of quantities, without prices", async () => {
    await asAdmin(async (q) => {
      const v = (await q<{ id: string }>("select v.id from public.quote_versions v join public.contracts c on c.quote_id = v.quote_id and c.quote_version = v.version where c.id = $1", [contract.id])).rows[0].id;
      await q(
        "insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines, purchase_list) values ($1,$2,1000,1050,20,$3::jsonb,$4::jsonb)",
        [v, org, JSON.stringify([{ key: "b", group: "material", need: 30, needUnit: "m2", cost: 220, unitPrice: 22, purchase: { kind: "units", perPack: 2.88 } }]),
          JSON.stringify([{ key: "b", label: "لوح جبس", brand: "Knauf", colour: null, packs: [{ size: 2.88, count: 11, price: 22 }], qty: 11, unit: "sheet", leftover: 1.68, productId: null, cost: 242 }])],
      );
    });
    const field_ = await as({ userId: field }, async (q) => (await q<{ r: { items: unknown[]; needs: unknown[] } }>("select public.project_quantities($1) as r", [contract.id])).rows[0].r);
    const own = await as({ userId: owner }, async (q) => {
      const v = (await q<{ id: string }>("select v.id from public.quote_versions v join public.contracts c on c.quote_id = v.quote_id and c.quote_version = v.version where c.id = $1", [contract.id])).rows[0].id;
      return (await q<{ r: { items: unknown[]; needs: unknown[] } }>("select public.quote_version_quantities($1) as r", [v])).rows[0].r;
    });
    expect(field_.items).toEqual(own.items);
    expect(field_.needs).toEqual(own.needs);
    expect(field_.items).toHaveLength(1);
  });

  it("reads quantities without prices, never for a draft", async () => {
    const qty = await as({ userId: field }, async (q) => (await q<{ r: Record<string, unknown> }>("select public.project_quantities($1) as r", [contract.id])).rows[0].r);
    expect(JSON.stringify(qty)).not.toMatch(/price|cost|total/i);
    await expectDenied(as({ userId: field }, (q) => q("select public.project_quantities($1)", [draftContract])), /not allowed/);
  });

  it("sees addenda, subcontractors and measurements without money", async () => {
    await as({ userId: field }, async (q) => {
      const ad = (await q<Record<string, unknown>>("select * from public.project_addenda_field($1)", [contract.id])).rows;
      expect(ad).toHaveLength(1);
      expect(ad[0]).not.toHaveProperty("total");
      const subs = (await q<Record<string, unknown>>("select * from public.project_subcontractors_field($1)", [contract.id])).rows;
      expect(subs[0]).toMatchObject({ name: "مقاول جبس", scope: "أسقف" });
      expect(Number(subs[0].done_m2)).toBe(40);
      expect(subs[0]).not.toHaveProperty("rate");
      expect(subs[0]).not.toHaveProperty("amount");
    });
  });

  it("can't create or send a measurement sheet (it carries prices), nor read its basis", async () => {
    await expectDenied(as({ userId: field }, (q) => q("insert into public.contract_measurements (organization_id, contract_id, lines) values ($1,$2,'[{\"work_type\":\"ceilings\",\"measured_area\":101}]'::jsonb)", [org, contract.id])));
    await expectDenied(as({ userId: field }, (q) => q("select public.measurement_basis($1)", [contract.id])), /not allowed/);
  });

  it("handles maintenance but never reads or sets its cost", async () => {
    await expectDenied(as({ userId: field }, (q) => q("select cost from public.maintenance_requests")), /permission denied/);
    await as({ userId: field }, async (q) => {
      const r = (await q<{ id: string; covered: boolean }>("select id, covered from public.maintenance_requests")).rows;
      expect(r).toHaveLength(1);
      expect((await q("select * from public.maintenance_costs($1)", [org])).rowCount).toBe(0);
    });
    const id = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.maintenance_requests limit 1")).rows[0].id);
    await as({ userId: field }, (q) => q("update public.maintenance_requests set status = 'in_progress', reply = 'نجي بكرة' where id = $1", [id]));
    await expectDenied(as({ userId: field }, (q) => q("update public.maintenance_requests set cost = 50 where id = $1", [id])));
    await expectDenied(as({ userId: field }, (q) => q("update public.maintenance_requests set covered = false where id = $1", [id])), /costs\.view/);
    // a new request by the field supervisor: allowed without cost / covered
    await as({ userId: field }, (q) => q("insert into public.maintenance_requests (organization_id, contract_id, body) values ($1,$2,'دهان متقشر')", [org, contract.id]));
    const costs = await as({ userId: owner }, async (q) => (await q<{ cost: string | null }>("select cost from public.maintenance_costs($1) order by created_at", [org])).rows);
    expect(costs.map((c) => (c.cost == null ? null : Number(c.cost)))).toEqual([300, 0]);
  });

  it("does his site work: a progress update and a purchase for his project", async () => {
    const stage = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.project_stages where contract_id = $1 order by seq limit 1", [contract.id])).rows[0].id);
    await as({ userId: field }, (q) => q("insert into public.progress_updates (organization_id, contract_id, stage_id, progress, note) values ($1,$2,$3,40,'تقدم')", [org, contract.id, stage]));
    const status = await as({ userId: field }, async (q) => {
      const p = (await q<{ id: string }>("insert into public.purchases (organization_id, contract_id, supplier_name, subtotal, vat, total) values ($1,$2,'مورد',100,0,100) returning id", [org, contract.id])).rows[0];
      await q("insert into public.purchase_lines (organization_id, purchase_id, seq, kind, description, quantity, unit_price, amount) values ($1,$2,1,'expense','نقل',1,100,100)", [org, p.id]);
      await q("select public.submit_purchase($1)", [p.id]);
      return (await q<{ status: string }>("select status from public.purchases where id = $1", [p.id])).rows[0].status;
    });
    expect(["recorded", "pending_approval"]).toContain(status);
  });

  it("reads every purchase of his project with its prices — not only his own (Saleh, Dec 2026) — and still no contract price", async () => {
    // a purchase the owner recorded on the same project
    const pid = await as({ userId: owner }, async (q) => {
      const p = (await q<{ id: string }>("insert into public.purchases (organization_id, contract_id, supplier_name, subtotal, vat, total) values ($1,$2,'مورد المالك',480,0,480) returning id", [org, contract.id])).rows[0];
      await q("insert into public.purchase_lines (organization_id, purchase_id, seq, kind, description, quantity, unit_price, amount) values ($1,$2,1,'expense','دهان',4,120,480)", [org, p.id]);
      return p.id;
    });
    await as({ userId: field }, async (q) => {
      const p = (await q<{ total: string; created_by: string }>("select total, created_by from public.purchases where id = $1", [pid])).rows;
      expect(p).toHaveLength(1);
      expect(Number(p[0].total)).toBe(480);
      expect(p[0].created_by).toBe(owner);
      const l = (await q<{ unit_price: string }>("select unit_price from public.purchase_lines where purchase_id = $1", [pid])).rows;
      expect(Number(l[0].unit_price)).toBe(120);
      // the contract's and the client's prices stay out of his reach
      for (const t of ["contracts", "quote_versions", "quote_version_costs", "contract_payments", "invoices"]) {
        expect((await q(`select 1 from public.${t}`)).rowCount, t).toBe(0);
      }
      const rows = (await q<Record<string, unknown>>("select * from public.project_contracts($1)", [org])).rows;
      expect(JSON.stringify(rows)).not.toMatch(/"(total|subtotal|amount|price)/);
    });
  });

  it("sees stock quantities but never their value or cost, general stock included (Saleh, Dec 2026)", async () => {
    await asAdmin(async (q) => {
      const item = (await q<{ id: string }>("insert into public.inventory_items (organization_id, name, unit) values ($1,'مسامير جبس','pcs') returning id", [org])).rows[0].id;
      await q("insert into public.inventory_movements (organization_id, item_id, contract_id, kind, quantity, unit_cost) values ($1,$2,null,'adjust',500,0.12),($1,$2,$3,'adjust',200,0.12)", [org, item, contract.id]);
    });
    await as({ userId: field }, async (q) => {
      const qty = (await q<{ quantity: string }>("select quantity from public.inventory_movements order by quantity")).rows.map((r) => Number(r.quantity));
      expect(qty).toEqual([200, 500]);
      expect((await q("select * from public.inventory_move_costs($1)", [org])).rowCount).toBe(0);
    });
    await expectDenied(as({ userId: field }, (q) => q("select unit_cost from public.inventory_movements")), /permission denied/);
    await expectDenied(as({ userId: owner }, (q) => q("select unit_cost from public.inventory_movements")), /permission denied/);
    const costs = await as({ userId: owner }, async (q) => (await q<{ unit_cost: string }>("select unit_cost from public.inventory_move_costs($1)", [org])).rows.map((r) => Number(r.unit_cost)));
    expect(costs).toEqual([0.12, 0.12]);
  });

  it("can't issue a subcontractor's page link", async () => {
    const sub = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.subcontractors limit 1")).rows[0].id);
    await expectDenied(as({ userId: field }, (q) => q("select public.issue_subcontractor_link($1, $2)", [sub, hash("x")])), /not allowed/);
  });

  it("isn't told about money in notifications", async () => {
    await asAdmin(async (q) => {
      await q("select private.notify($1, 'purchases.manage', 'agreement_review', '{}'::jsonb, '/purchases/subcontractors', 'test:ar', $2)", [org, contract.id]);
      await q("select private.notify($1, 'projects.manage', 'measurement_waiting', '{}'::jsonb, '/projects/x', 'test:mw', $2)", [org, contract.id]);
    });
    const kinds = await as({ userId: field }, async (q) => (await q<{ kind: string }>("select kind from public.notifications where user_id = auth.uid()")).rows.map((r) => r.kind));
    expect(kinds).not.toContain("agreement_review");
    expect(kinds).not.toContain("measurement_waiting");
    const supKinds = await as({ userId: sup }, async (q) => (await q<{ kind: string }>("select kind from public.notifications where user_id = auth.uid()")).rows.map((r) => r.kind));
    expect(supKinds).toEqual(expect.arrayContaining(["agreement_review", "measurement_waiting"]));
  });

  it("can't change a subcontractor's IBAN / VAT number nor a supplier's VAT number on file", async () => {
    const sub = await asAdmin(async (q) => (await q<{ id: string }>("select id from public.subcontractors limit 1")).rows[0].id);
    await expectDenied(as({ userId: field }, (q) => q("update public.subcontractors set iban = 'SA0380000000608010167519' where id = $1", [sub])), /payee numbers/);
    await expectDenied(as({ userId: field }, (q) => q("insert into public.subcontractors (organization_id, name, iban, phone) values ($1,'مقاول وهمي','SA0380000000608010167519', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0'))", [org])), /payee numbers/);
    await as({ userId: field }, (q) => q("update public.subcontractors set phone = '966500000001' where id = $1", [sub]));
    const supplier = await as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.suppliers (organization_id, name, vat_number) values ($1,'مورد ضريبي','300000000000003') returning id", [org])).rows[0].id);
    await expectDenied(as({ userId: field }, (q) => q("update public.suppliers set vat_number = '311111111111113' where id = $1", [supplier])), /payee numbers/);
    await as({ userId: owner }, (q) => q("update public.subcontractors set iban = 'SA0380000000608010167519' where id = $1", [sub]));
  });

  it("notification links open the project file at its tab", async () => {
    const link = (user: string, kind: string) =>
      asAdmin(async (q) => (await q<{ l: string | null }>("select private.member_link($1, $2, $3, '/reports', $4) as l", [org, user, kind, contract.id])).rows[0].l);
    expect(await link(owner, "payment_late")).toBe(`/projects/${contract.number}?tab=payments#payments`);
    expect(await link(owner, "transfer_proof")).toBe(`/projects/${contract.number}?tab=payments#payments`);
    expect(await link(owner, "project_losing")).toBe(`/projects/${contract.number}?tab=costs`);
    expect(await link(field, "payment_late")).toBe(`/projects/${contract.number}`);
  });

  it("a contract's state is told only to its organization's members", async () => {
    // a signed-in account that isn't a member of the contract's organization
    const other = await createUser("966500009005");
    const rows = await as({ userId: other }, async (q) => (await q("select * from private.contract_state($1)", [contract.id])).rows);
    expect(rows).toEqual([]);
  });
});
