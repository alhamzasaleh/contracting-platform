import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closePool, createUser, resetDatabase } from "./db";

/**
 * A room's shape (owner, Dec 2026): parts (added rectangles / cut corners), metres open to another
 * space, and the owner's own area / perimeter for a curved room — checked by the database.
 */
let owner: string, org: string, room: string;

beforeAll(async () => {
  await resetDatabase();
  owner = await createUser("966500009701");
  org = await as({ userId: owner }, async (q) => (await q<{ id: string }>("select public.create_organization('Org A') as id")).rows[0].id);
  room = await as({ userId: owner }, async (q) => {
    const client = (await q<{ id: string }>("insert into public.clients (organization_id, name, phone) values ($1,'عميل','966500009711') returning id", [org])).rows[0].id;
    const survey = (await q<{ id: string }>("insert into public.surveys (organization_id, client_id, mode) values ($1,$2,'rooms') returning id", [org, client])).rows[0].id;
    return (await q<{ id: string }>("insert into public.survey_rooms (organization_id, survey_id, name, length_m, width_m, height_m) values ($1,$2,'غرفة نوم',4.4,3.9,3) returning id", [org, survey])).rows[0].id;
  });
});
afterAll(closePool);

const set = (sql: string, params: unknown[]) => as({ userId: owner }, (q) => q(sql, params));

describe("room shape columns", () => {
  it("a new room is a plain rectangle", async () => {
    const r = await as({ userId: owner }, (q) => q<{ parts: unknown; open_m: string }>("select parts, open_m from public.survey_rooms where id = $1", [room]));
    expect(r.rows[0]).toEqual({ parts: [], open_m: "0.00" });
  });
  it("keeps well-formed parts", async () => {
    await set("update public.survey_rooms set parts = $2::jsonb, open_m = 1.5 where id = $1", [room, JSON.stringify([{ kind: "add", length: 1.3, width: 0.55, open: 1.3 }, { kind: "cut", length: 1, width: 1, open: 0 }])]);
  });
  it("refuses a malformed part, too many parts, a negative open side", async () => {
    await expect(set("update public.survey_rooms set parts = $2::jsonb where id = $1", [room, JSON.stringify([{ kind: "add", length: -1, width: 1, open: 0 }])])).rejects.toThrow(/check/);
    await expect(set("update public.survey_rooms set parts = $2::jsonb where id = $1", [room, JSON.stringify([{ kind: "circle", length: 1, width: 1, open: 0 }])])).rejects.toThrow(/check/);
    await expect(set("update public.survey_rooms set parts = $2::jsonb where id = $1", [room, JSON.stringify([{ kind: "add", length: 1, width: 1, open: 0, x: "<script>" }])])).rejects.toThrow(/check/);
    await expect(set("update public.survey_rooms set parts = $2::jsonb where id = $1", [room, JSON.stringify(Array.from({ length: 13 }, () => ({ kind: "add", length: 1, width: 1, open: 0 })))])).rejects.toThrow(/check/);
    await expect(set("update public.survey_rooms set parts = '{}'::jsonb where id = $1", [room])).rejects.toThrow(/check/);
    await expect(set("update public.survey_rooms set open_m = -1 where id = $1", [room])).rejects.toThrow(/check/);
  });
  it("the owner's own area / perimeter for a curved room", async () => {
    await set("update public.survey_rooms set area_m2 = 20.5, perimeter_m = 18 where id = $1", [room]);
    await expect(set("update public.survey_rooms set area_m2 = 0 where id = $1", [room])).rejects.toThrow(/check/);
  });
});
