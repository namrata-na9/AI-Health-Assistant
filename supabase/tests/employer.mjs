import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "../../.tools/phase1-db/node_modules/@electric-sql/pglite/dist/index.js";

const db = new PGlite();
const employer = "11111111-1111-4111-8111-111111111111";
const otherEmployer = "22222222-2222-4222-8222-222222222222";
const patient = "33333333-3333-4333-8333-333333333333";
const org = "c4bd9f4c-fdce-467e-be40-aab15f9d0402";
const otherOrg = "55555555-5555-4555-8555-555555555555";
const migrations = ["foundation", "voice_checkins", "patient_health", "support_circle", "supporter_journey", "clinical", "employer"];
const as = (actor) => db.query("select set_config('test.actor', $1, false)", [actor]);
const index = async () => (await db.query("select public.hercircle_employer_index() as result")).rows[0].result;
const report = async (id, date) => (await db.query("select public.hercircle_employer_report($1, $2) as result", [id, date])).rows[0].result;

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''test.actor'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
  `);
  for (const [ordinal, name] of migrations.entries()) {
    await db.exec(await readFile(new URL("../migrations/20261206000" + (ordinal + 1) + "_" + name + ".sql", import.meta.url), "utf8"));
  }
  await db.exec(`
    insert into auth.users(id) values ('${employer}'), ('${otherEmployer}'), ('${patient}');
    insert into public.hercircle_roles values ('${employer}','employer'), ('${otherEmployer}','employer'), ('${patient}','patient');
    insert into public.hercircle_workspaces(id,name,kind) values ('${otherOrg}','Other fictional organization','employer_demo');
    insert into public.hercircle_workspace_memberships(workspace_id,workspace_kind,user_id,role) values
      ('${org}','employer_demo','${employer}','employer'), ('${otherOrg}','employer_demo','${otherEmployer}','employer');
    insert into public.hercircle_employer_programs(workspace_id,enrollment_code,minimum_cohort,term_start,term_end)
      values ('${otherOrg}','OTHER-DEMO',15,'2026-01-01','2026-12-31');
    insert into public.hercircle_employer_month_fixtures values ('${otherOrg}','2026-07-01',100,40,26);
    insert into public.hercircle_employer_survey_fixtures values ('${otherOrg}','2026-07-01','fatigue',59,47);
    insert into public.hercircle_profiles(id,preferred_name) values ('${patient}','Fictional private name');
    insert into public.hercircle_health_entries(patient_id,kind,observed_on,label,details)
      values ('${patient}','symptom','2026-08-01','Fictional private symptom','{"severity":7}');
    set role anon;
  `);
  await assert.rejects(index(), { code: "42501" });
  await assert.rejects(report(org, "2026-07-01"), { code: "42501" });
  await db.exec("set role authenticated");
  await as(employer);
  assert.deepEqual((await index()).map(({ id }) => id), [org]);
  await assert.rejects(report(otherOrg, "2026-07-01"), { code: "PT404" });
  await assert.rejects(report(org, "2026-07-02"), { code: "PT422" });
  await assert.rejects(report(org, "2026-10-01"), { code: "PT404" });
  for (const table of ["programs", "month_fixtures", "survey_fixtures"]) {
    await assert.rejects(db.query("select * from public.hercircle_employer_" + table), { code: "42501" });
  }
  assert.deepEqual((await db.query("select * from public.hercircle_health_entries")).rows, []);
  assert.deepEqual((await db.query("select * from public.hercircle_profiles")).rows, []);
  assert.deepEqual((await db.query("select * from public.hercircle_confirmed_checkins")).rows, []);
  await assert.rejects(db.query("select public.hercircle_clinical_read($1, 30, false)", [org]), { code: "PT404" });

  const latest = await report(org, "2026-07-01");
  assert.deepEqual(latest.months.at(-1), { month_start: "2026-09-01", eligible: 240, enrolled: 120, engaged: 91 });
  assert.deepEqual(latest.survey.find((row) => row.metric === "fatigue"), { metric: "fatigue", percent: 59.6, respondents: 94 });
  assert(!JSON.stringify(latest).includes("Fictional private"));
  assert(latest.survey.every((item) => Object.keys(item).length === 3 && !("selected" in item)));
  const early = await report(org, "2026-01-01");
  assert(early.survey.every((row) => row.percent === null && row.respondents === null));
  assert.deepEqual(early.months[0], { month_start: "2026-01-01", eligible: 240, enrolled: null, engaged: null });

  await as(otherEmployer);
  assert.deepEqual((await index()).map(({ id }) => id), [otherOrg]);
  await assert.rejects(report(org, "2026-07-01"), { code: "PT404" });
  const other = await report(otherOrg, "2026-07-01");
  assert.equal(other.minimum_cohort, 15);
  assert.equal(other.months[0].engaged, null);
  assert.deepEqual(other.survey[0], { metric: "fatigue", percent: null, respondents: null });
  await as(patient);
  await assert.rejects(report(org, "2026-07-01"), { code: "PT404" });
  assert.deepEqual(await index(), []);
  await db.exec("reset role");
  await db.query("update public.hercircle_workspace_memberships set active=false where user_id=$1", [employer]);
  await db.exec("set role authenticated");
  await as(employer);
  await assert.rejects(report(org, "2026-07-01"), { code: "PT404" });
  assert.deepEqual(await index(), []);
  console.log("PASS employer PostgreSQL membership isolation, revoked access, fixed periods, configurable suppression and denied individual data");
} finally {
  await db.close();
}
