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
  for (const name of ["foundation", "voice_checkins", "patient_health", "support_circle", "supporter_journey", "clinical"].entries()) {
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
  const call = async (name, args) => {
    const slots = args.map((_, i) => "$" + (i + 1)).join(",");
    return (await db.query(`select public.hercircle_clinical_${name}(${slots}) as result`, args)).rows[0].result;
  };
  await as(clinician);
  const practice = await call("command", ["practice", { name: "Lavender independent care" }]);
  const invite = await call("command", ["invite", { workspace_id: practice.id, email: "patient@example.com" }]);
  await assert.rejects(call("read", [invite.id, 30, false]), { code: "PT404" });
  await as(stranger);
  await assert.rejects(call("command", ["accept", { id: invite.id }]), { code: "PT404" });
  await as(patient);
  await call("command", ["accept", { id: invite.id }]);
  await db.query(`insert into public.hercircle_health_entries(kind, observed_on, label, details, private)
    values ('sleep', current_date, 'Night sleep', '{"hours":6,"notes":"private narrative"}', false),
           ('symptom',current_date,'Private flushes','{"severity":8}',true),
           ('lab',current_date,'Fictional thyroid','{"value":0,"unit":"mIU/L"}',false),
           ('sleep',current_date-20,'Older sleep','{"hours":7}',false)`);
  const preview = await call("read", [invite.id, 7, true, ["sleep"]]);
  assert.deepEqual(preview.entries.map((row) => row.label), ["Night sleep"]);
  assert(!JSON.stringify(preview).includes("private narrative"));
  await call("command", ["consent", { id: invite.id, scopes: ["sleep","lab","symptom","reports"] }]);
  await as(clinician);
  const actual = await call("read", [invite.id, 7, false, ["treatment"]]);
  assert(actual.entries.some((row) => row.kind === "lab" && row.details.value === 0));
  assert(!JSON.stringify(actual).includes("Private flushes"));
  assert.deepEqual((await db.query("select id from public.hercircle_health_entries")).rows, []);
  assert.equal((await call("index", [false])).connections[0].id, invite.id);
  await assert.rejects(call("read", [invite.id, 7, true, ["sleep"]]), { code: "PT404" });
  await as(patient);
  await db.query("insert into public.hercircle_processing_consents(patient_id,purpose,granted,policy_version) values ($1,'conversational_ai',true,'demo-v1')", [patient]);
  const ready = (await db.query("insert into public.hercircle_checkins default values returning id,version")).rows[0];
  await db.query("update public.hercircle_checkins set state='review' where id=$1", [ready.id]);
  await db.query("select public.hercircle_confirm_checkin($1,$2,$3)", [ready.id, ready.version,
    JSON.stringify([{category:"symptom",label:"Fresh hot flashes",timing:"current",presence:"present",evidence:"voice transcript"}])]);
  await as(clinician);
  assert((await call("read", [invite.id, 7, false])).voice.some((row) => row.observations.some((item) => item.label === "Fresh hot flashes")));
  assert(!JSON.stringify(await call("read", [invite.id, 30, false])).includes("voice transcript"));
  assert((await call("read", [invite.id, 30, false])).entries.some((row) => row.label === "Older sleep"));
  await as(stranger);
  await assert.rejects(call("read", [invite.id, 30, false]), { code: "PT404" });
  await as(patient);
  await call("command", ["revoke", { id: invite.id }]);
  await as(clinician);
  await assert.rejects(call("read", [invite.id, 30, false]), { code: "PT404" });
  console.log("PASS live PostgreSQL clinical invitation, preview, consent, dates, voice sync, scope isolation and revocation");
} finally {
  await db.close();
}
