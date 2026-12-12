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
    create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''test.actor'', true), '''')::uuid';
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${patient}','patient@example.com'), ('${stranger}','stranger@example.com'), ('${family}','family@example.com'), ('${clinician}','clinician@example.com');
  `);
  for (const name of ["foundation", "voice_checkins", "patient_health", "support_circle"].entries()) {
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
  const visible = async (table) => (await db.query(`select * from public.${table}`)).rows;
  const { id: invite } = await command("invite", { email: "family@example.com", relationship_type: "friend" });
  await as(stranger);
  await assert.rejects(command("accept_invite", { id: invite }), { code: "PT404" });
  await as(family);
  await command("accept_invite", { id: invite });
  const [relationship] = await visible("hercircle_relationships");
  assert(relationship.active);
  assert.deepEqual(await visible("hercircle_confirmed_checkins"), []);
  await as(patient);
  const { id: draft } = await command("draft", { action_key: "meal", message: "Could you take care of dinner?" });
  const share = { id: draft, relationship_id: relationship.id, message: "Please take care of dinner tonight." };
  await assert.rejects(command("share", share), { code: "PT403" });
  await command("permission", { id: invite, scope: "circle.requests.receive", allowed: true });
  await assert.rejects(command("share", { ...share, message: "My hot flashes are bad" }), { code: "PT422" });
  await as(family);
  assert.deepEqual(await visible("hercircle_support_actions"), []);
  await as(patient);
  await command("share", share);
  const alternative = await command("invite", { email: "clinician@example.com", relationship_type: "sibling" });
  await as(clinician);
  await command("accept_invite", { id: alternative.id });
  assert.deepEqual(await visible("hercircle_support_actions"), []);
  await as(family);
  assert.equal((await visible("hercircle_support_actions"))[0].message, share.message);
  await command("accept_action", { id: draft });
  await command("complete", { id: draft });
  await assert.rejects(command("complete", { id: draft }), { code: "PT409" });
  await as(patient);
  await command("feedback", { id: draft, rating: "very_helpful", comment: "Private" });
  await assert.rejects(command("share", { relationship_id: relationship.id, kind: "mood", message: "I am doing well today." }),
    { code: "PT403" });
  await command("permission", { id: invite, scope: "circle.mood", allowed: true });
  await command("share", { relationship_id: relationship.id, kind: "mood", message: "I am doing well today." });
  const expired = await command("share", { relationship_id: relationship.id, kind: "request",
    message: "Could you pick up dinner?", due_on: "2000-01-01" });
  await as(family);
  assert.equal((await visible("hercircle_support_actions")).length, 2);
  await assert.rejects(command("accept_action", { id: expired.id }), { code: "PT403" });
  await as(patient);
  await as(family);
  assert.deepEqual(await visible("hercircle_support_feedback"), []);
  await as(stranger);
  assert.deepEqual(await visible("hercircle_support_actions"), []);
  await as(patient);
  await command("revoke", { id: invite });
  await as(family);
  assert.deepEqual(await visible("hercircle_support_actions"), []);
  assert.deepEqual(await visible("hercircle_circle_invites"), []);
  console.log("PASS support invitations, default denial, sanitization, lifecycle, feedback privacy and revocation");
} finally {
  await db.close();
}
