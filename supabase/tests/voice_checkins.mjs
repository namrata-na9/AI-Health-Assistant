import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "../../.tools/phase1-db/node_modules/@electric-sql/pglite/dist/index.js";

const db = new PGlite();
const patient = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const family = "33333333-3333-4333-8333-333333333333";
const observation = [{ category: "symptom", label: "hot flashes", timing: "current", presence: "present",
                       severity: 4, severity_scale: "0-10" }];
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''test.actor'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
  `);
  for (const path of ["202612060001_foundation.sql", "202612060002_voice_checkins.sql"]) {
    await db.exec(await readFile(new URL("../migrations/" + path, import.meta.url), "utf8"));
  }
  await db.exec(`
    insert into auth.users values ('${patient}'), ('${other}'), ('${family}');
    insert into public.hercircle_roles values ('${patient}','patient'), ('${other}','patient'), ('${family}','family');
    insert into public.hercircle_processing_consents (patient_id,purpose,granted,policy_version)
      values ('${patient}','conversational_ai',true,'demo-v1');
    set role authenticated;
  `);
  const actor = (id) => db.query("select set_config('test.actor',$1,false)", [id]);
  await actor(other);
  await assert.rejects(db.query("insert into hercircle_checkins (turns) values ('[]')"), { code: "42501" });
  await actor(patient);
  const { rows: [{ id }] } = await db.query("insert into hercircle_checkins (turns) values ('[]') returning id");
  await db.query("update hercircle_checkins set state='review', observations=$2 where id=$1", [id, JSON.stringify(observation)]);
  assert.deepEqual((await db.query("select id from hercircle_confirmed_checkins")).rows, []);
  const confirm = (input = observation) =>
    db.query("select id from hercircle_confirm_checkin($1,1,$2)", [id, JSON.stringify(input)]);
  for (const user of [other, family]) {
    await actor(user);
    assert.deepEqual((await db.query("select id from hercircle_checkins")).rows, []);
    await assert.rejects(confirm(), { code: "PT404" });
  }
  await actor(patient);
  await assert.rejects(db.query("insert into hercircle_confirmed_checkins (id,patient_id,observations) values ($1,$2,$3)",
    [id, patient, JSON.stringify(observation)]), { code: "42501" });
  await assert.rejects(confirm([]), { code: "PT422" });
  assert.deepEqual((await confirm()).rows, [{ id }]);
  assert.deepEqual((await confirm()).rows, [{ id }]);
  await assert.rejects(confirm([{ ...observation[0], label: "night sweats" }]), { code: "PT409" });
  assert.deepEqual((await db.query("select symptom_code, severity from hercircle_confirmed_symptoms")).rows,
    [{ symptom_code: "hot_flashes", severity: 4 }]);
  assert.deepEqual((await db.query("select state, turns, observations from hercircle_checkins")).rows,
    [{ state: "confirmed", turns: [], observations: [] }]);
  await actor(other);
  assert.deepEqual((await db.query("select id from hercircle_confirmed_checkins")).rows, []);
  assert.deepEqual((await db.query("select symptom_code from hercircle_confirmed_symptoms")).rows, []);
  await db.exec("reset role; set role anon");
  await assert.rejects(confirm(), { code: "42501" });
  console.log("PASS: local PostgreSQL Phase 2 consent, draft isolation, atomic confirmation, retry, and cross-patient denial.");
} finally {
  await db.close();
}
