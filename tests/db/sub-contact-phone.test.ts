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
    for (const p of ["0112345678", "00966551234567", "0551234567"]) await expectDenied(add(`رقم ${p}`, p), /subcontractor phone invalid/);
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
  it("an external team made in Schedule creates its subcontractor without a phone", async () => {
    await as({ userId: owner }, (q) => q("insert into public.teams (organization_id, name, kind, services) values ($1,'فريق الواجهات','external','{exterior}')", [org]));
    const s = await asAdmin((q) => q<{ phone: string | null }>("select phone from public.subcontractors where organization_id = $1 and name = 'فريق الواجهات'", [org]));
    expect(s.rows).toEqual([{ phone: null }]);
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
