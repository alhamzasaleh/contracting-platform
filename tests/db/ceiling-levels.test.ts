import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asAdmin, closePool, createUser, expectDenied, resetDatabase } from "./db";

/**
 * Ceiling levels, cornices, frames and curtain pockets (owner, Dec 2026): kept on the survey's rooms;
 * new catalogue categories «كرنيش» / «براويز»; the rates the pricing reads are added for every seeded
 * organization (and on seeding), the labour ones at 0 until the owner sets them.
 */
let owner: string, viewer: string, org: string, room: string;
const RATE_KEYS = ["gypsum.curtain.boardPerM", "gypsum.curtain.cPerM", "gypsum.level.cPerM", "labour.gypsum.cornice", "labour.gypsum.curtain", "labour.gypsum.frame", "labour.gypsum.level"];

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009901");
  viewer = await createUser("966500009902");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  await as({ userId: owner }, async (q) => {
    await q("insert into public.memberships (organization_id, user_id, role) values ($1,$2,'viewer')", [org, viewer]);
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, phone, name) values ($1,'966500008899','عميل') returning id", [org])).rows[0].id;
    const survey = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, mode) values ($1,$2,'rooms') returning id", [org, client])).rows[0].id;
    room = (await q<{ id: string }>(
      "insert into public.survey_rooms (organization_id, survey_id, name, length_m, width_m, height_m) values ($1,$2,'مجلس',7,4.4,3) returning id",
      [org, survey],
    )).rows[0].id;
  });
});
afterAll(closePool);

describe("survey rooms", () => {
  it("keep their coffers, wall cornice, frames and curtain pocket; nothing by default", async () => {
    const r0 = await as({ userId: owner }, (q) => q<{ levels: unknown[]; wall_cornice: boolean; frames_m: string; curtain_m: string }>("select levels, wall_cornice, frames_m, curtain_m from public.survey_rooms where id = $1", [room]));
    expect(r0.rows[0]).toEqual({ levels: [], wall_cornice: false, frames_m: "0.00", curtain_m: "0.00" });
    const levels = [{ l: 5.43, w: 2.91, drop: 0.2, cornice: true }];
    await as({ userId: owner }, (q) => q("update public.survey_rooms set levels = $2::jsonb, wall_cornice = true, frames_m = 8, curtain_m = 6 where id = $1", [room, JSON.stringify(levels)]));
    const r = await as({ userId: owner }, (q) => q<{ levels: unknown[] }>("select levels from public.survey_rooms where id = $1", [room]));
    expect(r.rows[0].levels).toEqual(levels);
  });

  it("refuse a non-list, more than 6 coffers and lengths out of range", async () => {
    const set = (sql: string, v: unknown[] = []) => as({ userId: owner }, (q) => q(`update public.survey_rooms set ${sql} where id = $1`, [room, ...v]));
    await expectDenied(set(`levels = '{"l":1}'::jsonb`), /check constraint/);
    await expectDenied(set("levels = $2::jsonb", [JSON.stringify(Array.from({ length: 7 }, () => ({ l: 1, w: 1, drop: 0.2, cornice: false })))]), /check constraint/);
    // every coffer checked: size, a drop of 5 cm – 1.5 m, a yes/no cornice
    await expectDenied(set("levels = $2::jsonb", [JSON.stringify([{ l: 150, w: 150, drop: 50, cornice: false }])]), /check constraint/);
    await expectDenied(set("levels = $2::jsonb", [JSON.stringify([{ l: 2, w: 2, drop: 0.2, cornice: "yes" }])]), /check constraint/);
    await expectDenied(set("levels = $2::jsonb", [JSON.stringify([{ l: 2, w: 2 }])]), /check constraint/);
    await expectDenied(set("frames_m = -1"), /check constraint/);
    await expectDenied(set("curtain_m = 5000"), /check constraint/);
  });

  it("a viewer can't change them", async () => {
    await as({ userId: viewer }, (q) => q("update public.survey_rooms set frames_m = 99 where id = $1", [room]));
    const r = await as({ userId: owner }, (q) => q<{ frames_m: string }>("select frames_m from public.survey_rooms where id = $1", [room]));
    expect(Number(r.rows[0].frames_m)).toBe(8);
  });
});

describe("catalogue and rates", () => {
  it("cornice and frame are material categories", async () => {
    await as({ userId: owner }, async (q) => {
      await q("insert into public.equivalence_groups (organization_id, name, category, role, purchase_unit, length_m) values ($1,'كرنيش 10 سم','cornice','cornice','bar',1), ($1,'برواز 4 سم','frame','frame','bar',2.4)", [org]);
    });
    const r = await asAdmin((q) => q<{ n: number }>("select count(*)::int as n from public.equivalence_groups where organization_id = $1 and category in ('cornice','frame')", [org]));
    expect(r.rows[0].n).toBe(2);
  });

  it("seeding the pricing engine adds the new rates (labour at 0 until set), once", async () => {
    await as({ userId: owner }, (q) => q("select public.seed_pricing_engine($1)", [org]));
    const rows = await asAdmin((q) => q<{ key: string; value: string; label: string }>("select key, value, label from public.consumption_rates where organization_id = $1 and key = any($2) order by key", [org, RATE_KEYS]));
    expect(rows.rows.map((r) => r.key)).toEqual(RATE_KEYS);
    expect(Object.fromEntries(rows.rows.map((r) => [r.key, Number(r.value)]))).toMatchObject({ "gypsum.level.cPerM": 2, "gypsum.curtain.boardPerM": 0.25, "gypsum.curtain.cPerM": 1, "labour.gypsum.cornice": 0 });
    expect(rows.rows.every((r) => r.label.length > 3)).toBe(true);
    // the owner's value stays when seeding runs again
    await asAdmin((q) => q("update public.consumption_rates set value = 12 where organization_id = $1 and key = 'labour.gypsum.cornice'", [org]));
    await as({ userId: owner }, (q) => q("select public.seed_pricing_engine($1)", [org]));
    const again = await asAdmin((q) => q<{ value: string }>("select value from public.consumption_rates where organization_id = $1 and key = 'labour.gypsum.cornice'", [org]));
    expect(Number(again.rows[0].value)).toBe(12);
  });
});
