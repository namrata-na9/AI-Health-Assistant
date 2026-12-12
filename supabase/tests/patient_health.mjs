import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "../../.tools/phase1-db/node_modules/@electric-sql/pglite/dist/index.js";

const db = new PGlite();
const patient = "11111111-1111-4111-8111-111111111111";
const stranger = "22222222-2222-4222-8222-222222222222";
const family = "33333333-3333-4333-8333-333333333333";
const clinician = "44444444-4444-4444-8444-444444444444";
const digest = "a".repeat(64);

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''test.actor'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${patient}'), ('${stranger}'), ('${family}'), ('${clinician}');
  `);
  for (const name of ["foundation", "voice_checkins", "patient_health"].entries()) {
    await db.exec(await readFile(new URL(`../migrations/20261206000${name[0] + 1}_${name[1]}.sql`, import.meta.url), "utf8"));
  }
  await db.exec(`
    insert into public.hercircle_roles values ('${patient}','patient'), ('${stranger}','patient'),
      ('${family}','family'), ('${clinician}','clinician');
    insert into public.hercircle_confirmed_checkins (id,patient_id,observations)
      values ('55555555-5555-4555-8555-555555555555','${patient}','[{"label":"Synthetic voice symptom"}]');
    set role authenticated;
  `);
  const as = (id) => db.query("select set_config('test.actor', $1, false)", [id]);
  await as(patient);
  const write = await db.query(`insert into public.hercircle_health_entries (kind,observed_on,label,private,details)
      values ('symptom','2026-12-06','Fictional urinary urgency',true,'{"domain":"urinary"}') returning id,version`);
  const { id, version } = write.rows[0];
  assert.equal(version, 1);
  const edit = await db.query("update public.hercircle_health_entries set label='Corrected entry' where id=$1 and version=$2 returning version", [id, version]);
  assert.equal(edit.rows[0].version, 2);
  assert.equal((await db.query("update public.hercircle_health_entries set label='Stale change' where id=$1 and version=$2 returning id", [id, version])).rows.length, 0);
  const importQuery = `insert into public.hercircle_health_entries (kind,observed_on,label,source,source_key,source_ref)
    values ('lab','2026-12-05','Synthetic test','csv',$1,'ref') on conflict (patient_id,source_key) do nothing returning id`;
  assert.equal((await db.query(importQuery, [digest])).rows.length, 1);
  assert.equal((await db.query(importQuery, [digest])).rows.length, 0);
  await assert.rejects(db.query("update public.hercircle_health_entries set source_ref='altered' where id=$1", [id]), { code: "42501" });
  assert.equal((await db.query("select id from public.hercircle_confirmed_checkins")).rows.length, 1);
  for (const actor of [stranger, family, clinician]) {
    await as(actor);
    assert.equal((await db.query("select id from public.hercircle_health_entries")).rows.length, 0);
    assert.equal((await db.query("update public.hercircle_health_entries set label='unauthorized' where id=$1 returning id", [id])).rows.length, 0);
  }
  await assert.rejects(db.query("insert into public.hercircle_health_entries (kind,observed_on,label) values ('symptom','2026-12-06','Unauthorized')"),
    { code: "23503" });
  await as(stranger);
  assert.equal((await db.query(importQuery, [digest])).rows.length, 1);
  await as(patient);
  assert.equal((await db.query("delete from public.hercircle_health_entries where id=$1 and version=2 returning id", [id])).rows.length, 1);
  await db.exec("reset role; set role anon");
  await assert.rejects(db.query("select id from public.hercircle_health_entries"), { code: "42501" });
  console.log("PASS: Phase 3 migrations, owner-only CRUD, immutable provenance, concurrent-write guard, per-patient dedupe and Phase 2 record preservation.");
} finally {
  await db.close();
}
