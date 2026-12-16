import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/*
 * Piece 4a (Abdulaziz's sheet, Dec 2026): the subcontractor's phone is his contact for WhatsApp
 * (agreement, «paid», his page link). A signed-in user can't add one without it nor empty it, and a
 * number WhatsApp can't reach (a landline, 00…, a leading 0) is refused; subcontractors the database
 * makes by itself (an external team, a labour rate, a read quote) may stay without one.
 */
let owner: string, org: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500000971");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org S') as id")).rows[0].id);
});
afterAll(closePool);

const add = (name: string, phone: string | null) =>
  as({ userId: owner }, (q) => q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,$2,$3) returning id", [org, name, phone]));

describe("the subcontractor's contact phone", () => {
  it("a new subcontractor without a phone is refused; with a mobile it's saved", async () => {
    await expectDenied(add("بدون جوال", null), /subcontractor phone required/);
    expect((await add("أبو فهد", "966551234567")).rows).toHaveLength(1);
  });
  it("a number WhatsApp can't reach is refused", async () => {
    for (const p of ["0112345678", "00966551234567", "0551234567", "9660551234567"]) await expectDenied(add(`رقم ${p}`, p), /subcontractor phone invalid/);
    expect((await add("مقاول دبي", "971501234567")).rows).toHaveLength(1);
  });
  it("his phone can't be emptied; other edits still work", async () => {
    const id = (await add("الإتقان", "966551234568")).rows[0].id;
    await expectDenied(as({ userId: owner }, (q) => q("update public.subcontractors set phone = null where id = $1", [id])), /subcontractor phone required/);
    await as({ userId: owner }, (q) => q("update public.subcontractors set notes = 'ملاحظة' where id = $1", [id]));
    const row = await asAdmin((q) => q<{ notes: string; phone: string }>("select notes, phone from public.subcontractors where id = $1", [id]));
    expect(row.rows[0]).toEqual({ notes: "ملاحظة", phone: "966551234568" });
  });
  it("an older one without a phone (or with an old form) can still be edited in other ways", async () => {
    const a = (await asAdmin((q) => q<{ id: string }>("insert into public.subcontractors (organization_id, name) values ($1,'قديم') returning id", [org]))).rows[0].id;
    const b = (await asAdmin((q) => q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'قديم 2','0112345678') returning id", [org]))).rows[0].id;
    await as({ userId: owner }, (q) => q("update public.subcontractors set notes = 'x' where id = any($1)", [[a, b]]));
  });
  it("an external team made in Schedule becomes a subcontractor: its phone is required (Munira)", async () => {
    await expectDenied(
      as({ userId: owner }, (q) => q("insert into public.teams (organization_id, name, kind, services) values ($1,'فريق الواجهات','external','{exterior}')", [org])),
      /subcontractor phone required/,
    );
    await as({ userId: owner }, (q) => q("insert into public.teams (organization_id, name, kind, services, contact_phone) values ($1,'فريق الواجهات','external','{exterior}','966551234591')", [org]));
    const s = await asAdmin((q) => q<{ phone: string | null }>("select phone from public.subcontractors where organization_id = $1 and name = 'فريق الواجهات'", [org]));
    expect(s.rows).toEqual([{ phone: "966551234591" }]);
    // an in-house crew has no phone to ask for; switched to external it becomes a subcontractor: asked then
    await as({ userId: owner }, (q) => q("insert into public.teams (organization_id, name, kind, services) values ($1,'فريق الجبس الداخلي','inhouse','{gypsum}')", [org]));
    await expectDenied(
      as({ userId: owner }, (q) => q("update public.teams set kind = 'external' where organization_id = $1 and name = 'فريق الجبس الداخلي'", [org])),
      /subcontractor phone required/,
    );
  });
  it("emptying his team's phone in Schedule would empty his: refused", async () => {
    const t = await as({ userId: owner }, (q) =>
      q<{ id: string }>("insert into public.teams (organization_id, name, kind, services, contact_phone) values ($1,'فريق النخبة','external','{gypsum}','966551234590') returning id", [org]),
    );
    await expectDenied(as({ userId: owner }, (q) => q("update public.teams set contact_phone = null where id = $1", [t.rows[0].id])), /subcontractor phone required/);
    const s = await asAdmin((q) => q<{ phone: string }>("select phone from public.subcontractors where organization_id = $1 and name = 'فريق النخبة'", [org]));
    expect(s.rows).toEqual([{ phone: "966551234590" }]);
  });
  it("a team's phone follows the same rule", async () => {
    await expectDenied(
      as({ userId: owner }, (q) => q("insert into public.teams (organization_id, name, kind, services, contact_phone) values ($1,'فريق أرضي','external','{exterior}','0112345678')", [org])),
      /phone invalid/,
    );
  });
});

describe("cleaning stored numbers (migration)", () => {
  it("clear forms are cleaned on subcontractors and unlinked teams; a linked team never overwrites its subcontractor (Munira)", async () => {
    const ids = await asAdmin(async (q) => {
      const a = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'صيغة قديمة','00966551110001') returning id", [org])).rows[0].id;
      const b = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'s_ok','966551110000') returning id", [org])).rows[0].id;
      // his team holds another number and another name (an older sync / data): the migration must not copy it back
      await q("set local session_replication_role = replica");
      await q("update public.teams set contact_phone = '0559990000', name = 's_ok (مقاول)' where subcontractor_id = $1", [b]);
      await q("set local session_replication_role = origin");
      const t = (await q<{ id: string }>("insert into public.teams (organization_id, name, kind, services, contact_phone) values ($1,'فريق بلا مقاول','inhouse','{gypsum}','0551110002') returning id", [org])).rows[0].id;
      const land = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'أرضي','0112345678') returning id", [org])).rows[0].id;
      return { a, b, t, land };
    });
    await asAdmin((q) => q("select private.normalize_contact_phones()"));
    const get = async (sql: string, id: string) => (await asAdmin((q) => q<Record<string, string>>(sql, [id]))).rows[0];
    expect(await get("select phone from public.subcontractors where id = $1", ids.a)).toEqual({ phone: "966551110001" });
    expect(await get("select name, phone from public.subcontractors where id = $1", ids.b)).toEqual({ name: "s_ok", phone: "966551110000" });
    expect(await get("select contact_phone from public.teams where id = $1", ids.t)).toEqual({ contact_phone: "966551110002" });
    expect(await get("select phone from public.subcontractors where id = $1", ids.land)).toEqual({ phone: "0112345678" });
  });
  it("«paid» goes to his cleaned number on WhatsApp (criterion 9)", async () => {
    const r = await asAdmin(async (q) => {
      await q("update public.organizations set whatsapp_auto = true where id = $1", [org]);
      const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'عميل','966511118888') returning id", [org])).rows[0].id;
      const quote = (await q<{ id: string }>("insert into public.quotes (organization_id, client_id, service) values ($1,$2,'gypsum') returning id", [org, client])).rows[0].id;
      const contract = (await q<{ id: string }>("insert into public.contracts (organization_id, quote_id, quote_version, client_id, service, start_date, duration_days, total, status, accepted_at) values ($1,$2,1,$3,'gypsum',current_date,10,5000,'accepted',now()) returning id", [org, quote, client])).rows[0].id;
      const sub = (await q<{ id: string }>("insert into public.subcontractors (organization_id, name, phone) values ($1,'مقاول الصيغة القديمة','00966551110009') returning id", [org])).rows[0].id;
      await q("select private.normalize_contact_phones()");
      const g = (await q<{ id: string }>("insert into public.subcontractor_agreements (organization_id, subcontractor_id, contract_id, scope, basis, rate, quantity_m2, schedule, auto_progress) values ($1,$2,$3,'أسقف','per_m2',20,100,'weekly',false) returning id", [org, sub, contract])).rows[0].id;
      await q("insert into public.subcontractor_payments (organization_id, agreement_id, paid_on, amount, method) values ($1,$2,current_date,500,'transfer')", [org, g]);
      return (await q<{ phone: string }>("select phone from public.client_messages where organization_id = $1 and kind = 'sub_paid'", [org])).rows;
    });
    expect(r).toEqual([{ phone: "966551110009" }]);
  });
  it("private.norm_phone turns clear forms into 9665… and leaves the rest", async () => {
    const r = await asAdmin((q) =>
      q<{ i: string; o: string | null }>(
        "select i, private.norm_phone(i) as o from unnest(array['551234567','0551234567','966551234567','971501234567','0112345678','00971501234567']) as i",
      ),
    );
    expect(Object.fromEntries(r.rows.map((x) => [x.i, x.o]))).toEqual({
      "551234567": "966551234567",
      "0551234567": "966551234567",
      "966551234567": "966551234567",
      "971501234567": "971501234567",
      "0112345678": "0112345678",
      "00971501234567": "971501234567",
    });
  });
  it("00966 5… and 966 05… become 9665…", async () => {
    const r = await asAdmin((q) => q<{ a: string; b: string }>("select private.norm_phone('00966551234567') a, private.norm_phone('9660551234567') b"));
    expect(r.rows[0]).toEqual({ a: "966551234567", b: "966551234567" });
  });
});
