import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, resetDatabase, type Q } from "./db";

/**
 * The success partner's page follows every client who came through him (owner, Nov 2026): survey →
 * offer → the client's answer → contract → work (progress %) → handover, with dates, and his reward —
 * expected from the latest issued offer (a range with options), then the reward itself. Never a price,
 * a contract value, the place or the client's phone.
 */
let owner: string, org: string, marketer: string, mkNo: string, token: string;
const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const tok = () => randomBytes(12).toString("base64url");

type Deal = {
  client: string; ref?: string; stale?: boolean; service?: string; since: string;
  survey?: { date: string; done: boolean } | null;
  offer?: { date?: string; status: string; decision?: string | null; decided_at?: string | null } | null;
  contract?: { number: string; status: string; accepted_at: string | null } | null;
  work?: { started_at: string | null; progress: number | null } | null;
  handover_at?: string | null;
  reward?: { kind: string; min?: number; max?: number; amount?: number; status?: string } | null;
};

async function saveVersion(q: Q, quote: string, subtotal: number) {
  await q("set local role service_role");
  const payload = {
    version: { selection: {}, quantities: {}, client_view: { workTypes: [] }, subtotal, discount: 0, vat_percent: 0, vat: 0, total: subtotal, problems: 0 },
    costs: { cost: 1000, cost_with_contingency: 1050, margin_percent: 30, lines: [], purchase_list: [], marketer_id: marketer, commission_percent: 5 },
  };
  const r = await q<{ version: number }>("select * from public.save_quote_version($1,$2,$3::jsonb)", [owner, quote, JSON.stringify(payload)]);
  await q("set local role authenticated");
  return r.rows[0].version;
}
const newClient = (name: string, viaPartner = true) =>
  as({ userId: owner }, async (q) => (await q<{ id: string }>("insert into public.clients (organization_id, name, phone, id_number, marketer_id) values ($1,$2,'966511112222','1012345678',$3) returning id", [org, name, viaPartner ? marketer : null])).rows[0].id);
const newQuote = (client: string, survey: string | null = null) =>
  as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.quotes (organization_id, client_id, service, survey_id) values ($1,$2,'gypsum',$3) returning id, number", [org, client, survey])).rows[0]);
const view = () => as("service_role", (q) => q<{ v: { deals: Deal[] } }>("select public.marketer_portal_view($1,$2) as v", [mkNo, token])).then((r) => r.rows[0].v);
const deal = async (client: string) => (await view()).deals.filter((d) => d.client === client);

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500012001");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  const m = await as({ userId: owner }, async (q) => (await q<{ id: string; number: string }>("insert into public.marketers (organization_id, name, phone, commission_percent, iban) values ($1,'سعد','966500000777',5,'SA0380000000608010167519') returning id, number", [org])).rows[0]);
  marketer = m.id;
  mkNo = m.number;
  token = tok();
  await as({ userId: owner }, (q) => q("select public.issue_marketer_link($1,$2)", [marketer, hash(token)]));
});
afterAll(closePool);

describe("the partner's page: each client's way", () => {
  it("a client with only a survey booked: the survey with its date, nothing priced", async () => {
    const c = await newClient("عميل المعاينة");
    await as({ userId: owner }, (q) => q("insert into public.surveys (organization_id, client_id, mode, visit_date) values ($1,$2,'rooms', current_date + 3)", [org, c]));
    const [d] = await deal("عميل المعاينة");
    expect(d.survey?.done).toBe(false);
    expect(d.offer ?? null).toBeNull();
    expect(d.reward ?? null).toBeNull();
  });

  it("an issued offer: the expected reward from it; with options a range; a new issued price replaces it", async () => {
    const c = await newClient("عميل الخيارات");
    const qt = await newQuote(c);
    await as({ userId: owner }, async (q) => {
      await saveVersion(q, qt.id, 10000);
      await saveVersion(q, qt.id, 14000);
      await q("update public.quotes set options = '[{\"version\":1,\"label\":\"أ\"},{\"version\":2,\"label\":\"ب\"}]' where id = $1", [qt.id]);
    });
    // not issued yet: no reward shown
    expect((await deal("عميل الخيارات"))[0].reward ?? null).toBeNull();
    await as({ userId: owner }, async (q) => {
      await q("select public.issue_quote($1, null)", [qt.id]);
      await q("select public.issue_quote_link($1,$2)", [qt.id, hash(tok())]);
    });
    let [d] = await deal("عميل الخيارات");
    expect(d.offer?.status).toBe("issued");
    expect(d.reward).toMatchObject({ kind: "expected" });
    expect([Number(d.reward!.min), Number(d.reward!.max)]).toEqual([500, 700]);
    // negotiated: a new single price, issued again
    await as({ userId: owner }, async (q) => {
      await saveVersion(q, qt.id, 12000);
      await q("update public.quotes set options = null where id = $1", [qt.id]);
    });
    [d] = await deal("عميل الخيارات");
    expect(d.offer?.status).toBe("revising");
    expect(d.reward ?? null).toBeNull();
    await as({ userId: owner }, (q) => q("select public.issue_quote($1, null)", [qt.id]));
    [d] = await deal("عميل الخيارات");
    expect([Number(d.reward!.min), Number(d.reward!.max)]).toEqual([600, 600]);
  });

  it("the client declined: shown, with the date, and no reward", async () => {
    const c = await newClient("عميل رفض");
    const qt = await newQuote(c);
    const t = tok();
    await as({ userId: owner }, async (q) => {
      await saveVersion(q, qt.id, 8000);
      await q("select public.issue_quote($1, null)", [qt.id]);
      await q("select public.issue_quote_link($1,$2)", [qt.id, hash(t)]);
    });
    await as("service_role", (q) => q("select public.portal_reject_quote($1,$2,'غالي','1.2.3.4','ua')", [qt.number, t]));
    const [d] = await deal("عميل رفض");
    expect(d.offer?.decision).toBe("rejected");
    expect(d.offer?.decided_at).toBeTruthy();
    expect(d.reward ?? null).toBeNull();
  });

  it("signed and under way: the contract, progress %, and the reward itself", async () => {
    const c = await newClient("عميل التنفيذ");
    const qt = await newQuote(c);
    const t = tok();
    const ct = await as({ userId: owner }, async (q) => {
      await saveVersion(q, qt.id, 20000);
      await q("select public.issue_quote($1, null)", [qt.id]);
      const k = (await q<{ id: string; number: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,20000,'sent') returning id, number", [org, qt.id, c])).rows[0];
      await q("insert into public.contract_payments (organization_id, contract_id, seq, label, percent, amount, due_event) values ($1,$2,1,'دفعة',100,20000,'custom')", [org, k.id]);
      await q("insert into public.client_portal_links (organization_id, contract_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '60 days')", [org, k.id, hash(t)]);
      return k;
    });
    // sent, not signed: still the expected reward
    let [d] = await deal("عميل التنفيذ");
    expect(d.contract?.status).toBe("sent");
    expect(d.reward).toMatchObject({ kind: "expected" });
    await as("service_role", (q) => q("select public.portal_accept($1,$2,'محمد',null,'1.1.1.1','x')", [ct.number, t]));
    const stage = await asAdmin((q) => q<{ id: string }>("select id from public.project_stages where contract_id = $1 order by seq limit 1", [ct.id])).then((r) => r.rows[0]?.id);
    const stages = await asAdmin((q) => q("select 1 from public.project_stages where contract_id = $1", [ct.id])).then((r) => r.rowCount ?? 0);
    if (stage) {
      await as({ userId: owner }, async (q) => {
        await q("insert into public.progress_updates (organization_id, contract_id, stage_id, progress) values ($1,$2,$3,100)", [org, ct.id, stage]);
        await q("update public.project_stages set status = 'in_progress', progress = 100 where id = $1", [stage]);
      });
    }
    [d] = await deal("عميل التنفيذ");
    expect(d.contract).toMatchObject({ number: ct.number, status: "accepted" });
    expect(d.contract?.accepted_at).toBeTruthy();
    expect(d.reward).toMatchObject({ kind: "contract", status: "expected" });
    expect(Number(d.reward!.amount)).toBe(1000);
    if (stage) {
      expect(d.work?.started_at).toBeTruthy();
      expect(d.work!.progress).toBe(Math.round(100 / stages));
    }
    expect(d.handover_at ?? null).toBeNull();
  });

  it("only his clients; never a price, a value, the place or a phone", async () => {
    await newQuote(await newClient("عميل غيره", false));
    const v = await view();
    expect(v.deals.map((d) => d.client)).not.toContain("عميل غيره");
    const text = JSON.stringify(v);
    for (const secret of ["966511112222", "1012345678", "SA038", "base", "total", "subtotal", "cost", "margin", "quote", "latitude", "district", "note"]) expect(text).not.toContain(secret);
    // his voucher view no longer carries the contract's value
    const fn = await asAdmin((q) => q<{ src: string }>("select prosrc as src from pg_proc where proname = 'marketer_portal_voucher'"));
    expect(fn.rows[0].src).not.toContain("'base'");
  });
});

describe("review fixes", () => {
  async function issuedWithOptions(name: string) {
    const c = await newClient(name);
    const qt = await newQuote(c);
    const t = tok();
    await as({ userId: owner }, async (q) => {
      await saveVersion(q, qt.id, 10000);
      await saveVersion(q, qt.id, 14000);
      await q("update public.quotes set options = '[{\"version\":1,\"label\":\"أ\"},{\"version\":2,\"label\":\"ب\"}]' where id = $1", [qt.id]);
      await q("select public.issue_quote($1, current_date + 7)", [qt.id]);
      await q("select public.issue_quote_link($1,$2)", [qt.id, hash(t)]);
    });
    return { c, qt, t };
  }

  it("the client picked an option on his page: the reward of that option, not the range", async () => {
    const { qt, t } = await issuedWithOptions("عميل اختار");
    await as("service_role", (q) => q("select public.portal_accept_quote($1,$2,'محمد','1.1.1.1','ua',2)", [qt.number, t]));
    const [d] = await deal("عميل اختار");
    expect(d.offer?.decision).toBe("accepted");
    expect([Number(d.reward!.min), Number(d.reward!.max)]).toEqual([700, 700]);
  });

  it("a cancelled (sent) contract hands the offer back: read from the offer, the expected reward stays", async () => {
    const c = await newClient("عميل ألغي عقده");
    const qt = await newQuote(c);
    await as({ userId: owner }, async (q) => {
      await saveVersion(q, qt.id, 6000);
      await q("select public.issue_quote($1, null)", [qt.id]);
      const k = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status) values ($1,$2,1,$3,'gypsum',current_date,10,6000,'sent') returning id", [org, qt.id, c])).rows[0];
      await q("update public.contracts set status = 'cancelled' where id = $1", [k.id]);
    });
    const [d] = await deal("عميل ألغي عقده");
    expect(d.contract ?? null).toBeNull();
    expect(d.offer?.status).toBe("issued");
    expect(Number(d.reward!.min)).toBe(300);
  });

  it("his client priced without him (or for another partner) isn't shown as waiting for a price", async () => {
    const c = await newClient("عميل بلا شريك");
    const qt = await newQuote(c);
    await as({ userId: owner }, async (q) => {
      await q("set local role service_role");
      const payload = { version: { selection: {}, quantities: {}, client_view: { workTypes: [] }, subtotal: 5000, discount: 0, vat_percent: 0, vat: 0, total: 5000, problems: 0 }, costs: { cost: 1000, cost_with_contingency: 1050, margin_percent: 30, lines: [], purchase_list: [], marketer_id: null, commission_percent: 0 } };
      await q("select * from public.save_quote_version($1,$2,$3::jsonb)", [owner, qt.id, JSON.stringify(payload)]);
    });
    expect(await deal("عميل بلا شريك")).toEqual([]);
  });

  it("a first version never sent isn't «being revised»", async () => {
    const c = await newClient("عميل مسودة");
    const qt = await newQuote(c);
    await as({ userId: owner }, (q) => saveVersion(q, qt.id, 5000));
    const [d] = await deal("عميل مسودة");
    expect(d.offer ?? null).toBeNull();
    expect(d.reward ?? null).toBeNull();
  });

  it("an offer unanswered long after its validity: stale, no expected reward", async () => {
    const c = await newClient("عميل قديم");
    const qt = await newQuote(c);
    await as({ userId: owner }, async (q) => {
      await saveVersion(q, qt.id, 5000);
      await q("select public.issue_quote($1, current_date + 7)", [qt.id]);
    });
    await asAdmin((q) => q("update public.quotes set valid_until = current_date - 45 where id = $1", [qt.id]));
    const [d] = await deal("عميل قديم");
    expect(d.stale).toBe(true);
    expect(d.reward ?? null).toBeNull();
    expect(d.ref).toMatch(/^[0-9a-f]{10}$/);
  });
});
