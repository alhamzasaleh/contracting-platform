import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, asServer, closePool, createUser, expectDenied, resetDatabase, type Q } from "./db";

/**
 * Services priced by items (owner, Dec 2026): cameras / security / internet — a subcontractor
 * supplies and installs; the client accepts the quote and that is the agreement (no contract):
 * the database opens the order with its payments, stages and the subcontractor's agreement.
 */
let owner: string, viewer: string, other: string, org: string, orgB: string, client: string, service: string, areaService: string, sub: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = (c: string) => `tok_${c.repeat(20)}`;
const ORDER = {
  days: 5,
  warrantyMonths: 12,
  payments: [
    { label: "مقدم", percent: 60, event: "signing" },
    { label: "عند التسليم", percent: 40, event: "handover" },
  ],
};
const view = (order: unknown = ORDER) => JSON.stringify({ service: "items", items: [], workTypes: [], order });

async function itemsQuote(q: Q, total = 8099, cost = 5550, order: unknown = ORDER, vatPercent = 0, selection: unknown = {}): Promise<{ id: string; number: string }> {
  const r = await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'items',$3) returning id, number", [org, client, service]);
  const v = await asServer<{ id: string }>(q, "insert into public.quote_versions (organization_id, quote_id, version, selection, quantities, client_view, subtotal, vat_percent, vat, total) values ($1,$2,1,$6,'{}',$3,$4,$5,0,$4) returning id", [org, r.rows[0].id, view(order), total, vatPercent, JSON.stringify(selection)]);
  await asServer(q, "insert into public.quote_version_costs (quote_version_id, organization_id, cost, cost_with_contingency, margin_percent, lines) values ($1,$2,$3,$3,28,'[]')", [v.rows[0].id, org, cost]);
  await q("update public.quotes set current_version = 1 where id = $1", [r.rows[0].id]);
  return r.rows[0];
}
const svc = <T extends Record<string, unknown>>(sql: string, params: unknown[]) => as("service_role", (q) => q<T>(sql, params));
const accept = (n: string, t: string) =>
  svc<{ ok: boolean }>("select public.portal_accept_quote($1,$2,'الشيخ صالح','1.2.3.4','iPhone',1) as ok", [n, t]).then((r) => r.rows[0].ok);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009301");
  viewer = await createUser("966500009302");
  other = await createUser("966500009303");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = true"));
  orgB = await as({ userId: other }, async (q) => (await q<{ id: string }>("select public.create_organization('Org B') as id")).rows[0].id);
  await asAdmin((q) => q("update private.platform_settings set allow_self_signup = false"));
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number) values ($1,'الشيخ صالح','966511119911','1000000008') returning id", [org])).rows[0].id;
    sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مؤسسة عدسة رؤيا', '9665' || lpad((floor(random() * 99999999))::int::text, 8, '0')) returning id", [org])).rows[0].id;
    service = (await q<{ id: string }>("insert into public.services (organization_id, code, name_ar, pricing, subcontractor_id, order_days, warranty_months) values ($1,'cctv-a1','كاميرات وأنظمة أمنية','items',$2,5,12) returning id", [org, sub])).rows[0].id;
    areaService = (await q<{ id: string }>("insert into public.services (organization_id, code, name_ar) values ($1,'interior-paint','دهانات داخلية') returning id", [org])).rows[0].id;
  });
});
afterAll(closePool);

describe("saving an items quote through save_quote_version (owner, Dec 2026: «لا يقبل يوجد خطا»)", () => {
  it("takes the app's payload, where an items quote has no quantities (null)", async () => {
    const r = await as({ userId: owner }, async (q) => {
      const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'items',$3) returning id", [org, client, service])).rows[0].id;
      const payload = {
        version: { selection: { lines: [] }, quantities: null, client_view: JSON.parse(view()), pricing_method: "lump", estimated: false,
                   discount: 0, subtotal: 7933, vat_percent: 15, vat: 1189.95, total: 9122.95, notes: null, problems: 0 },
        costs: { cost: 5550, cost_with_contingency: 5550, margin_percent: 30, lines: [], purchase_list: [], marketer_id: null, commission_percent: 0 },
      };
      await asServer(q, "select * from public.save_quote_version($1,$2,$3::jsonb)", [owner, quote, JSON.stringify(payload)]);
      return asServer<{ t: string }>(q, "select jsonb_typeof(quantities) as t from public.quote_versions where quote_id = $1", [quote]);
    });
    expect(r.rows).toEqual([{ t: "object" }]);
  });
});

describe("a new quote and its first version are one step (owner, Dec 2026: a failed save kept an empty quote and its number)", () => {
  const payload = (quantities: unknown) => JSON.stringify({
    version: { selection: { lines: [] }, quantities, client_view: JSON.parse(view()), pricing_method: "lump", estimated: false,
               discount: 0, subtotal: 7933, vat_percent: 15, vat: 1189.95, total: 9122.95, notes: null, problems: 0 },
    costs: { cost: 5550, cost_with_contingency: 5550, margin_percent: 30, lines: [], purchase_list: [], marketer_id: null, commission_percent: 0 },
  });
  const quoteSeq = (q: Q) => asServer<{ v: number | null }>(q, "select max(last_value) as v from public.document_sequences where organization_id = $1 and doc_type = 'quote'", [org]).then((r) => r.rows[0].v);

  it("a refused version leaves no quote and takes no number", async () => {
    await as({ userId: owner }, async (q) => {
      const survey = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,'فيلا الياسمين') returning id", [org, client])).rows[0].id;
      const before = await quoteSeq(q);
      const quotes = (await q<{ n: number }>("select count(*)::int as n from public.quotes where survey_id = $1", [survey])).rows[0].n;
      await q("savepoint s");
      await expect(asServer(q, "select * from public.save_new_quote($1,$2::jsonb,$3::jsonb)", [owner, JSON.stringify({ organization_id: org, survey_id: survey, service: "items", service_id: service }), payload([])])).rejects.toThrow(/quantities_check/);
      await q("rollback to savepoint s");
      expect((await q<{ n: number }>("select count(*)::int as n from public.quotes where survey_id = $1", [survey])).rows[0].n).toBe(quotes);
      expect(await quoteSeq(q)).toBe(before);
    });
  });

  it("a saved version opens its quote numbered, for the survey's client; another organization's survey or no permission is refused", async () => {
    await as({ userId: owner }, async (q) => {
      const survey = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, title) values ($1,$2,'مجلس السهلي') returning id", [org, client])).rows[0].id;
      const r = await asServer<{ quote_id: string; quote_number: string; version: number }>(q, "select * from public.save_new_quote($1,$2::jsonb,$3::jsonb)", [owner, JSON.stringify({ organization_id: org, survey_id: survey, service: "items", service_id: service }), payload({})]);
      expect(r.rows[0].quote_number).toMatch(/^Q-\d{4}-\d{3}$/);
      expect(r.rows[0].version).toBe(1);
      const qr = await asServer<{ client_id: string; created_by: string; title: string }>(q, "select client_id, created_by, title from public.quotes where id = $1", [r.rows[0].quote_id]);
      expect(qr.rows[0]).toEqual({ client_id: client, created_by: owner, title: "مجلس السهلي" });
      await q("savepoint s2");
      await expect(asServer(q, "select * from public.save_new_quote($1,$2::jsonb,$3::jsonb)", [viewer, JSON.stringify({ organization_id: org, survey_id: survey, service: "items", service_id: service }), payload({})])).rejects.toThrow(/not allowed/);
      await q("rollback to savepoint s2");
      await q("savepoint s3");
      await expect(asServer(q, "select * from public.save_new_quote($1,$2::jsonb,$3::jsonb)", [other, JSON.stringify({ organization_id: org, survey_id: survey, service: "items", service_id: service }), payload({})])).rejects.toThrow(/not allowed/);
      await q("rollback to savepoint s3");
      await q("savepoint s4");
      await expect(asServer(q, "select * from public.save_new_quote($1,$2::jsonb,$3::jsonb)", [owner, JSON.stringify({ organization_id: orgB, survey_id: survey, service: "items", service_id: service }), payload({})])).rejects.toThrow(/not allowed/);
      await q("rollback to savepoint s4");
    });
    await expectDenied(as({ userId: owner }, (q) => q("select * from public.save_new_quote($1,'{}'::jsonb,'{}'::jsonb)", [owner])), /permission denied/);
  });
});

describe("the items of a service", () => {
  it("costs.view reads, catalogue.manage + costs.view write; never another organization's", async () => {
    await as({ userId: owner }, (q) => q("insert into public.service_items (organization_id, service_id, name, model, brand, unit, cost) values ($1,$2,'كاميرا 8 ميجا ملونة','DS-2CD2087G2','Hikvision','pcs',575)", [org, service]));
    const mine = await as({ userId: owner }, (q) => q("select name, cost from public.service_items"));
    expect(mine.rows).toEqual([{ name: "كاميرا 8 ميجا ملونة", cost: "575.0000" }]);
    // a viewer has no costs.view
    expect((await as({ userId: viewer }, (q) => q("select id from public.service_items"))).rows).toHaveLength(0);
    await expectDenied(as({ userId: viewer }, (q) => q("insert into public.service_items (organization_id, service_id, name, cost) values ($1,$2,'هارد',450)", [org, service])), /row-level security/);
    expect((await as({ userId: other }, (q) => q("select id from public.service_items"))).rows).toHaveLength(0);
    await expectDenied(as({ userId: other }, (q) => q("insert into public.service_items (organization_id, service_id, name, cost) values ($1,$2,'هارد',450)", [orgB, service])), /not allowed/);
  });

  it("only on an items service", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.service_items (organization_id, service_id, name, cost) values ($1,$2,'دهان',1)", [org, areaService])), /not allowed/);
  });

  it("the area services keep area pricing; a service in use keeps its pricing", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("update public.services set pricing = 'items' where id = $1", [areaService])), /services_items_code/);
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    expect(x.number).toMatch(/^Q-/);
    await expectDenied(as({ userId: owner }, (q) => q("update public.services set pricing = 'area' where id = $1", [service])), /pricing in use/);
  });
});

describe("items quotes", () => {
  it("need an active items service of the organization; it never changes", async () => {
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'items')", [org, client])), /quotes_items_service/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'items',$3)", [org, client, areaService])), /not allowed/);
    await expectDenied(as({ userId: owner }, (q) => q("insert into public.quotes (organization_id, client_id, service, service_id) values ($1,$2,'interior',$3)", [org, client, service])), /quotes_items_service/);
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    await expectDenied(as({ userId: owner }, (q) => q("update public.quotes set service = 'interior', service_id = null where id = $1", [x.id])), /not allowed/);
  });

  it("a version without valid order terms is refused", async () => {
    for (const bad of [null, { ...ORDER, payments: [{ label: "كامل", percent: 90, event: "signing" }] }, { ...ORDER, days: 0 }, { ...ORDER, payments: [{ label: "x", percent: 100, event: "board_closing" }] }]) {
      await expectDenied(as({ userId: owner }, (q) => itemsQuote(q, 100, 50, bad)), /invalid order terms/);
    }
  });

  it("no options on an items quote", async () => {
    const x = await as({ userId: owner }, (q) => itemsQuote(q));
    await expectDenied(as({ userId: owner }, (q) => q("update public.quotes set options = '[{\"version\":1,\"label\":\"أ\"},{\"version\":1,\"label\":\"ب\"}]' where id = $1", [x.id])), /quotes_items_no_options|options/);
  });
});

describe("the client accepts → the order", () => {
  let qt: { id: string; number: string };
  beforeAll(async () => {
    qt = await as({ userId: owner }, async (q) => {
      const x = await itemsQuote(q);
      await q("select public.issue_quote($1, current_date + 7)", [x.id]);
      return x;
    });
    await as({ userId: owner }, (q) => q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok("a"))]));
  });

  it("staff can't make a contract from it", async () => {
    await expectDenied(
      as({ userId: owner }, (q) => q("select public.create_contract($1, current_date, 5, 12, null, $2)", [qt.id, JSON.stringify([{ label: "كامل", percent: 100, due_event: "signing" }])])),
      /items quote has no contract/,
    );
  });

  it("acceptance opens an accepted order with its payments, stages and the subcontractor's agreement", async () => {
    expect(await accept(qt.number, tok("a"))).toBe(true);
    const c = await asAdmin((q) => q<Record<string, unknown>>("select * from public.contracts where quote_id = $1", [qt.id]));
    expect(c.rows).toHaveLength(1);
    const k = c.rows[0];
    expect(k).toMatchObject({ service: "items", status: "accepted", accepted_name: "الشيخ صالح", accepted_ip: "1.2.3.4", duration_days: 5, warranty_months: 12, total: "8099.00", quote_version: 1 });
    expect(String(k.number)).toMatch(/^C-/);
    const pays = await asAdmin((q) => q("select seq, label, percent, amount, due_event, status from public.contract_payments where contract_id = $1 order by seq", [k.id]));
    expect(pays.rows).toEqual([
      { seq: 1, label: "مقدم", percent: "60.000", amount: "4859.40", due_event: "signing", status: "requested" },
      { seq: 2, label: "عند التسليم", percent: "40.000", amount: "3239.60", due_event: "handover", status: "pending" },
    ]);
    const stages = await asAdmin((q) => q("select seq, name, payment_event, is_final from public.project_stages where contract_id = $1 order by seq", [k.id]));
    expect(stages.rows.map((s) => s.name)).toEqual(["توريد الأجهزة", "التمديد والتركيب", "البرمجة والتشغيل", "التسليم"]);
    expect(stages.rows[3]).toMatchObject({ payment_event: "handover", is_final: true });
    const ag = await asAdmin((q) => q("select subcontractor_id, basis, rate, schedule from public.subcontractor_agreements where contract_id = $1", [k.id]));
    expect(ag.rows).toEqual([{ subcontractor_id: sub, basis: "lump", rate: "5550.00", schedule: "stages" }]);
    const quote = await asAdmin((q) => q("select status, client_decision from public.quotes where id = $1", [qt.id]));
    expect(quote.rows[0]).toEqual({ status: "accepted", client_decision: "accepted" });
    // the same link now opens the order (contract stage)
    const v = await svc<{ v: { stage: string; contract: { number: string; service: string } } }>("select public.portal_view($1,$2) as v", [qt.number, tok("a")]);
    expect(v.rows[0].v).toMatchObject({ stage: "contract", contract: { number: k.number, service: "items" } });
    // one notice for one answer: the quote's acceptance, never also «accepted the contract»
    const kinds = await asAdmin((q) => q<{ kind: string }>("select distinct kind from public.notifications where organization_id = $1 and kind in ('quote_accepted','contract_accepted') and created_at > now() - interval '1 minute'", [org]));
    expect(kinds.rows.map((r) => r.kind)).toEqual(["quote_accepted"]);
    // an invoice for the signing payment
    const inv = await asAdmin((q) => q("select count(*)::int as n from public.invoices where contract_id = $1", [k.id]));
    expect(inv.rows[0].n).toBe(1);
  });

  it("no additional works on a work order (more items = a new quote)", async () => {
    const k = await asAdmin((q) => q<{ id: string }>("select id from public.contracts where quote_id = $1", [qt.id]));
    await expectDenied(
      as({ userId: owner }, (q) => q("insert into public.addenda (organization_id, contract_id, title, description, amount, vat, total, extra_days) values ($1,$2,'كاميرا إضافية','كاميرا',500,0,500,1)", [org, k.rows[0].id])),
      /work order has no addenda/,
    );
  });

  it("no measurement sheet on a work order: it has no measured work types (the client never sees one)", async () => {
    const k = await asAdmin((q) => q<{ id: string }>("select id from public.contracts where quote_id = $1", [qt.id]));
    await expectDenied(
      as({ userId: owner }, (q) => q("insert into public.contract_measurements (organization_id, contract_id, lines) values ($1,$2,$3)", [org, k.rows[0].id, JSON.stringify([{ work_type: "walls", measured_area: 10 }])])),
      /work type not in the contract/,
    );
    const n = await asAdmin((q) => q("select count(*)::int as n from public.contract_measurements where contract_id = $1", [k.rows[0].id]));
    expect(n.rows[0].n).toBe(0);
  });

  it("the service's own stages when it has them", async () => {
    await as({ userId: owner }, async (q) => {
      await q("insert into public.service_stages (organization_id, service_id, sort_order, kind, name_ar) values ($1,$2,1,'work','توريد الكاميرات'),($1,$2,2,'work','التركيب'),($1,$2,3,'handover','التسليم والتدريب')", [org, service]);
    });
    const x = await as({ userId: owner }, async (q) => {
      const y = await itemsQuote(q, 1000, 600);
      await q("select public.issue_quote($1, current_date + 7)", [y.id]);
      await q("select public.issue_quote_link($1,$2)", [y.id, hash(tok("b"))]);
      return y;
    });
    expect(await accept(x.number, tok("b"))).toBe(true);
    const stages = await asAdmin((q) => q("select s.name, s.payment_event, s.is_final from public.project_stages s join public.contracts c on c.id = s.contract_id where c.quote_id = $1 order by s.seq", [x.id]));
    expect(stages.rows).toEqual([
      { name: "توريد الكاميرات", payment_event: "material_supply", is_final: false },
      { name: "التركيب", payment_event: null, is_final: false },
      { name: "التسليم والتدريب", payment_event: "handover", is_final: true },
    ]);
  });

  it("his VAT number not on file: the agreement adds his VAT on the lines his quote charged it on (Dec 2026)", async () => {
    await as({ userId: owner }, (q) => q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]));
    try {
      const sel = { lines: [{ qty: 2, cost: 200, subVat: true }, { qty: 1, cost: 200 }] };
      const x = await as({ userId: owner }, async (q) => {
        const y = await itemsQuote(q, 1150, 600, ORDER, 15, sel);
        await q("select public.issue_quote($1, current_date + 7)", [y.id]);
        await q("select public.issue_quote_link($1,$2)", [y.id, hash(tok("sv"))]);
        return y;
      });
      expect(await accept(x.number, tok("sv"))).toBe(true);
      const ag = await asAdmin((q) => q("select a.rate from public.subcontractor_agreements a join public.contracts c on c.id = a.contract_id where c.quote_id = $1", [x.id]));
      // 600 + 15 % of the 400 he charged VAT on
      expect(ag.rows).toEqual([{ rate: "660.00" }]);
    } finally {
      await as({ userId: owner }, (q) => q("update public.organizations set vat_number = null where id = $1", [org]));
    }
  });

  it("a catalogue item keeps whether he adds VAT, to the halala of a VAT-inclusive price", async () => {
    const r = await as({ userId: owner }, (q) => q<{ cost: string; sub_vat: boolean }>("insert into public.service_items (organization_id, service_id, name, cost, sub_vat) values ($1,$2,'كاميرا',565.2174,true) returning cost, sub_vat", [org, service]));
    expect(r.rows[0]).toEqual({ cost: "565.2174", sub_vat: true });
  });

  it("a VAT-registered company pays a VAT-registered subcontractor his price with VAT: the agreement says so", async () => {
    // the cost on the quote is before VAT (claimed back); what we pay him carries it
    await as({ userId: owner }, async (q) => {
      await q("update public.organizations set vat_number = '311111111111113' where id = $1", [org]);
      await q("update public.subcontractors set vat_number = '300000000000003' where id = $1", [sub]);
    });
    try {
      const x = await as({ userId: owner }, async (q) => {
        const y = await itemsQuote(q, 1150, 600, ORDER, 15);
        await q("select public.issue_quote($1, current_date + 7)", [y.id]);
        await q("select public.issue_quote_link($1,$2)", [y.id, hash(tok("c"))]);
        return y;
      });
      expect(await accept(x.number, tok("c"))).toBe(true);
      const ag = await asAdmin((q) => q("select a.rate from public.subcontractor_agreements a join public.contracts c on c.id = a.contract_id where c.quote_id = $1", [x.id]));
      expect(ag.rows).toEqual([{ rate: "690.00" }]);
    } finally {
      await as({ userId: owner }, async (q) => {
        await q("update public.organizations set vat_number = null where id = $1", [org]);
        await q("update public.subcontractors set vat_number = null where id = $1", [sub]);
      });
    }
  });
});
