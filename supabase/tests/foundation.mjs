import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "../../.tools/phase1-db/node_modules/@electric-sql/pglite/dist/index.js";

const db = new PGlite();
const patient = "01ac91ba-3ce8-408e-b715-64e5e25e68a1";
const other = "01ac91ba-3ce8-408e-b715-64e5e25e68a2";
const family = "01ac91ba-3ce8-408e-b715-64e5e25e68a3";
const clinician = "01ac91ba-3ce8-408e-b715-64e5e25e68a4";
const employer = "01ac91ba-3ce8-408e-b715-64e5e25e68a5";
const clinic = "01ac91ba-3ce8-408e-b715-64e5e25e68a6";
const company = "01ac91ba-3ce8-408e-b715-64e5e25e68a7";
const relationship = "01ac91ba-3ce8-408e-b715-64e5e25e68a8";

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''test.actor'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
    create table public.hercircle_preflight_probe (id int primary key);
    insert into public.hercircle_preflight_probe values (1);
  `);
  await db.exec(await readFile(new URL("../migrations/202612060001_foundation.sql", import.meta.url), "utf8"));
  assert.deepEqual((await db.query("select id from public.hercircle_preflight_probe")).rows, [{ id: 1 }]);
  await db.exec(`
    insert into auth.users values ('${patient}'), ('${other}'), ('${family}'), ('${clinician}'), ('${employer}');
    insert into public.hercircle_roles values ('${patient}','patient'), ('${other}','patient'),
      ('${family}','family'), ('${clinician}','clinician'), ('${employer}','employer');
    insert into public.hercircle_profiles (id, preferred_name) values ('${patient}','Maya Demo'), ('${other}','Jordan Demo');
    insert into public.hercircle_confirmed_symptoms (patient_id, symptom_code)
      values ('${patient}','hot_flashes'), ('${other}','night_sweats');
    insert into public.hercircle_workspaces values ('${clinic}','Demo Clinic','clinic'), ('${company}','Demo Employer','employer_demo');
    insert into public.hercircle_workspace_memberships values ('${clinic}','clinic','${clinician}','clinician',true),
      ('${company}','employer_demo','${employer}','employer',true);
    insert into public.hercircle_relationships (id, patient_id, recipient_id, recipient_role, workspace_id)
      values ('${relationship}','${patient}','${clinician}','clinician','${clinic}');
    insert into public.hercircle_sharing_grants (relationship_id, recipient_role, scope)
      values ('${relationship}','clinician','clinic.symptoms.read');
  `);
  await db.exec("set role anon");
  await assert.rejects(db.query("select * from public.hercircle_profiles"), { code: "42501" });
  await db.exec("reset role; set role authenticated");
  const selectActor = (id) => db.query("select set_config('test.actor', $1, false)", [id]);
  for (const [id, symptom] of [[patient, "hot_flashes"], [other, "night_sweats"], [family, null], [clinician, null], [employer, null]]) {
    await selectActor(id);
    assert.deepEqual((await db.query("select symptom_code from public.hercircle_confirmed_symptoms")).rows,
                     symptom ? [{ symptom_code: symptom }] : []);
  }
  await selectActor(clinician);
  assert.deepEqual((await db.query("select id from public.hercircle_workspaces")).rows, [{ id: clinic }]);
  assert.deepEqual((await db.query("select scope from public.hercircle_sharing_grants")).rows, [{ scope: "clinic.symptoms.read" }]);
  await selectActor(employer);
  assert.deepEqual((await db.query("select id from public.hercircle_workspaces")).rows, [{ id: company }]);
  assert.deepEqual((await db.query("select scope from public.hercircle_sharing_grants")).rows, []);
  await selectActor(patient);
  assert.deepEqual((await db.query("select id from public.hercircle_profiles")).rows, [{ id: patient }]);
  assert.deepEqual((await db.query("update public.hercircle_profiles set preferred_name = 'Edited' returning id")).rows, [{ id: patient }]);
  await assert.rejects(db.query("update public.hercircle_roles set role = 'employer'"), { code: "42501" });
  await assert.rejects(db.query("insert into public.hercircle_confirmed_symptoms (patient_id,symptom_code) values ($1,'fake')", [patient]), { code: "42501" });
  await assert.rejects(db.query("insert into public.hercircle_processing_consents (patient_id,purpose,granted,policy_version) values ($1,'voice_processing',true,'demo-v1')", [other]), { code: "42501" });
  await db.query("insert into public.hercircle_processing_consents (patient_id,purpose,granted,policy_version) values ($1,'voice_processing',false,'demo-v1')", [patient]);
  assert.deepEqual((await db.query("update public.hercircle_processing_consents set granted = true returning granted")).rows, [{ granted: true }]);
  await selectActor(other);
  assert.deepEqual((await db.query("select * from public.hercircle_processing_consents")).rows, []);
  console.log("PASS: migration, fixture preservation, PostgreSQL grants/RLS with simulated Supabase identities, ownership, consents and role isolation.");
} finally {
  await db.close();
}
