import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "../../.tools/phase1-db/node_modules/@electric-sql/pglite/dist/index.js";

const db = new PGlite();
const patient = "11111111-1111-4111-8111-111111111111";
const stranger = "22222222-2222-4222-8222-222222222222";
const family = "33333333-3333-4333-8333-333333333333";
const clinician = "44444444-4444-4444-8444-444444444444";

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''test.actor'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${patient}','patient@example.com'), ('${stranger}','stranger@example.com'), ('${family}','family@example.com'), ('${clinician}','clinician@example.com');
  `);
  for (const name of ["foundation", "voice_checkins", "patient_health", "support_circle", "supporter_journey"].entries()) {
    await db.exec(await readFile(new URL(`../migrations/20261206000${name[0] + 1}_${name[1]}.sql`, import.meta.url), "utf8"));
  }
  await db.exec(`
    insert into public.hercircle_roles values ('${patient}','patient'), ('${stranger}','patient'),
      ('${family}','family'), ('${clinician}','clinician'), ('${clinician}','family');
    insert into public.hercircle_confirmed_checkins (id,patient_id,observations)
      values ('55555555-5555-4555-8555-555555555555','${patient}','[{"label":"Synthetic voice symptom"}]');
    set role authenticated;
  `);
  const as = (id) => db.query("select set_config('test.actor', $1, false)", [id]);
  await as(patient);
  const command = async (op, data) => (await db.query("select public.hercircle_support_command($1,$2) as value", [op, data])).rows[0].value;
  const { id: invite } = await command("invite", { email: "family@example.com", relationship_type: "friend" });
  await as(family);
  await command("accept_invite", { id: invite });
  const { id: relationship } = (await db.query("select id from public.hercircle_relationships")).rows[0];
  const read = async (preview = false) => (await db.query("select public.hercircle_journey_read($1,$2) as value",
    [relationship, preview])).rows[0].value;
  const save = (categories, observations) => db.query("select public.hercircle_journey_save($1,$2,$3)",
    [relationship, categories, observations]);
  assert.deepEqual((await read()).shared, []);
  await assert.rejects(read(true), { code: "PT404" });
  await assert.rejects(save([], []), { code: "PT404" });
  await as(patient);
  const entries = await db.query(`insert into public.hercircle_health_entries (kind,observed_on,label,details,private)
    values ('sleep',current_date,'Synthetic sleep','{"interruptions":3,"notes":"Private detail"}',false),
           ('sleep',current_date-1,'Synthetic fatigue','{"fatigue":7}',false),
           ('symptom',current_date,'Private sexual symptom','{"domain":"sexual","eligible_sexual_summary":true}',true),
           ('symptom',current_date,'Eligible sexual symptom','{"domain":"sexual","eligible_sexual_summary":true,"notes":"Sensitive context"}',false)
           returning id,version`);
  const [sleep, fatigue, hidden, sexual] = entries.rows.map((item) => `manual:${item.id}:${item.version}`);
  const candidates = await read(true);
  assert(candidates.candidates.some((item) => item.ref === sleep));
  assert(!JSON.stringify(candidates).includes("Private detail"));
  await assert.rejects(save(["sexual"], [hidden]), { code: "PT422" });
  await assert.rejects(save(["mood"], [sleep]), { code: "PT422" });
  await save(["sleep", "sexual"], [sleep, sexual]);
  await as(family);
  assert((await read()).shared.some((item) => item.code === "sexual_wellbeing"));
  assert(!JSON.stringify(await read()).includes("Sensitive context"));
  await as(patient);
  await save(["sleep"], [sleep]);
  const second = await command("invite", { email: "clinician@example.com", relationship_type: "friend" });
  await as(clinician);
  await command("accept_invite", { id: second.id });
  await assert.rejects(read(), { code: "PT404" });
  await as(patient);
  const first = await read(true);
  await as(family);
  const supporter = await read();
  assert.equal(supporter.candidates, null);
  assert.deepEqual(supporter.shared.map((item) => item.code), ["interrupted_sleep"]);
  assert(!("ref" in supporter.shared[0]));
  assert.deepEqual((await db.query("select id from public.hercircle_health_entries")).rows, []);
  await db.query(`insert into public.hercircle_supporter_chat(turns) values ('[{"question":"Fictional","answer":"Listen"}]')`);
  await as(stranger);
  await assert.rejects(read(), { code: "PT404" });
  assert.deepEqual((await db.query("select turns from public.hercircle_supporter_chat")).rows, []);
  await as(patient);
  assert.deepEqual((await db.query("select turns from public.hercircle_supporter_chat")).rows, []);
  await save(["sleep"], [fatigue]);
  assert.notEqual((await read(true)).version, first.version);
  await db.query("update public.hercircle_health_entries set private=true where id=$1", [entries.rows[1].id]);
  await as(family);
  assert.deepEqual((await read()).shared, []);
  await as(patient);
  await command("revoke", { id: invite });
  await as(family);
  await assert.rejects(read(), { code: "PT404" });
  console.log("PASS journey approval, source filtering, version changes, revocation and chat isolation");
} finally {
  await db.close();
}
