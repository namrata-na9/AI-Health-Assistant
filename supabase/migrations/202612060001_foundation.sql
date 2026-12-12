begin;

create table public.hercircle_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('patient', 'family', 'clinician', 'employer')),
  primary key (user_id, role)
);

create table public.hercircle_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  preferred_name text not null check (char_length(btrim(preferred_name)) between 1 and 80),
  timezone text not null default 'America/Chicago' check (char_length(timezone) between 1 and 80),
  life_stage text check (life_stage in ('perimenopause', 'menopause', 'postmenopause', 'unsure'))
);

create table public.hercircle_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kind text not null check (kind in ('clinic', 'employer_demo')),
  unique (id, kind)
);

create table public.hercircle_workspace_memberships (
  workspace_id uuid not null,
  workspace_kind text not null,
  user_id uuid not null,
  role text not null,
  active boolean not null default true,
  primary key (workspace_id, user_id, role),
  foreign key (workspace_id, workspace_kind) references public.hercircle_workspaces(id, kind) on delete cascade,
  foreign key (user_id, role) references public.hercircle_roles(user_id, role) on delete cascade,
  check ((workspace_kind, role) in (('clinic', 'clinician'), ('employer_demo', 'employer')))
);
create index hercircle_workspace_memberships_actor
  on public.hercircle_workspace_memberships (user_id, workspace_id) where active;

create table public.hercircle_processing_consents (
  patient_id uuid not null,
  patient_role text generated always as ('patient'::text) stored,
  purpose text not null check (purpose in ('voice_processing', 'conversational_ai', 'confirmed_history_context')),
  granted boolean not null,
  policy_version text not null check (char_length(policy_version) between 1 and 40),
  changed_at timestamptz not null default now(),
  primary key (patient_id, purpose),
  foreign key (patient_id, patient_role) references public.hercircle_roles(user_id, role) on delete cascade
);

create table public.hercircle_relationships (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null,
  patient_role text generated always as ('patient'::text) stored,
  recipient_id uuid not null,
  recipient_role text not null check (recipient_role in ('family', 'clinician')),
  workspace_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (patient_id, patient_role) references public.hercircle_roles(user_id, role) on delete cascade,
  foreign key (recipient_id, recipient_role) references public.hercircle_roles(user_id, role) on delete cascade,
  foreign key (workspace_id, recipient_id, recipient_role)
    references public.hercircle_workspace_memberships(workspace_id, user_id, role) on delete cascade,
  check (patient_id <> recipient_id),
  check ((recipient_role = 'clinician') = (workspace_id is not null)),
  unique nulls not distinct (patient_id, recipient_id, recipient_role, workspace_id),
  unique (id, recipient_role)
);
create index hercircle_relationships_recipient on public.hercircle_relationships (recipient_id, id) where active;

create table public.hercircle_sharing_grants (
  relationship_id uuid not null,
  recipient_role text not null,
  scope text not null,
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  primary key (relationship_id, scope),
  foreign key (relationship_id, recipient_role) references public.hercircle_relationships(id, recipient_role) on delete cascade,
  check ((recipient_role = 'family' and scope in ('circle.preferences.read', 'circle.requests.receive'))
      or (recipient_role = 'clinician' and scope in ('clinic.symptoms.read', 'clinic.treatments.read', 'clinic.reports.export'))),
  check (expires_at is null or expires_at > granted_at),
  check (revoked_at is null or revoked_at >= granted_at)
);

create table public.hercircle_confirmed_symptoms (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null,
  patient_role text generated always as ('patient'::text) stored,
  symptom_code text not null check (symptom_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  occurred_on date,
  severity smallint check (severity between 0 and 10),
  confirmed_at timestamptz not null default now(),
  foreign key (patient_id, patient_role) references public.hercircle_roles(user_id, role) on delete cascade
);
create index hercircle_confirmed_symptoms_timeline on public.hercircle_confirmed_symptoms
  (patient_id, occurred_on desc, id);

alter table public.hercircle_roles enable row level security;
alter table public.hercircle_profiles enable row level security;
alter table public.hercircle_workspaces enable row level security;
alter table public.hercircle_workspace_memberships enable row level security;
alter table public.hercircle_processing_consents enable row level security;
alter table public.hercircle_relationships enable row level security;
alter table public.hercircle_sharing_grants enable row level security;
alter table public.hercircle_confirmed_symptoms enable row level security;

revoke all on public.hercircle_roles, public.hercircle_profiles, public.hercircle_workspaces,
  public.hercircle_workspace_memberships, public.hercircle_processing_consents, public.hercircle_relationships,
  public.hercircle_sharing_grants, public.hercircle_confirmed_symptoms from public, anon, authenticated;
grant select on public.hercircle_roles, public.hercircle_profiles, public.hercircle_workspaces,
  public.hercircle_workspace_memberships, public.hercircle_processing_consents, public.hercircle_relationships,
  public.hercircle_sharing_grants, public.hercircle_confirmed_symptoms to authenticated;
grant insert, update on public.hercircle_roles, public.hercircle_profiles, public.hercircle_workspaces,
  public.hercircle_workspace_memberships, public.hercircle_processing_consents, public.hercircle_relationships,
  public.hercircle_sharing_grants, public.hercircle_confirmed_symptoms to service_role;
grant select on public.hercircle_roles, public.hercircle_profiles, public.hercircle_workspaces,
  public.hercircle_workspace_memberships, public.hercircle_processing_consents, public.hercircle_relationships,
  public.hercircle_sharing_grants, public.hercircle_confirmed_symptoms to service_role;
grant update (preferred_name, timezone, life_stage) on public.hercircle_profiles to authenticated;
grant insert (patient_id, purpose, granted, policy_version),
  update (granted, policy_version) on public.hercircle_processing_consents to authenticated;

create policy hc_own_roles on public.hercircle_roles for select to authenticated
  using (user_id = (select auth.uid()));
create policy hc_own_profile_read on public.hercircle_profiles for select to authenticated
  using (id = (select auth.uid()));
create policy hc_own_patient_profile_update on public.hercircle_profiles for update to authenticated
  using (id = (select auth.uid()) and exists (
    select 1 from public.hercircle_roles r where r.user_id = id and r.role = 'patient'
  ))
  with check (id = (select auth.uid()) and exists (
    select 1 from public.hercircle_roles r where r.user_id = id and r.role = 'patient'
  ));
create policy hc_own_active_memberships on public.hercircle_workspace_memberships for select to authenticated
  using (user_id = (select auth.uid()) and active);
create policy hc_member_workspace on public.hercircle_workspaces for select to authenticated
  using (exists (
    select 1 from public.hercircle_workspace_memberships m where m.workspace_id = id
  ));
create policy hc_own_consent_read on public.hercircle_processing_consents for select to authenticated
  using (patient_id = (select auth.uid()));
create policy hc_own_consent_create on public.hercircle_processing_consents for insert to authenticated
  with check (patient_id = (select auth.uid()) and exists (
    select 1 from public.hercircle_roles r where r.user_id = patient_id and r.role = 'patient'
  ));
create policy hc_own_consent_update on public.hercircle_processing_consents for update to authenticated
  using (patient_id = (select auth.uid())) with check (patient_id = (select auth.uid()));

create function public.hercircle_stamp_consent() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.changed_at := now();
  return new;
end;
$$;
revoke all on function public.hercircle_stamp_consent() from public, anon, authenticated;
create trigger hc_stamp_consent before update on public.hercircle_processing_consents
  for each row execute function public.hercircle_stamp_consent();

create policy hc_relationship_participants on public.hercircle_relationships for select to authenticated
  using (patient_id = (select auth.uid()) or (
    recipient_id = (select auth.uid()) and active and
    (recipient_role = 'family' or exists (
      select 1 from public.hercircle_workspace_memberships m
      where m.workspace_id = hercircle_relationships.workspace_id and m.user_id = recipient_id
    ))
  ));
create policy hc_relationship_grants on public.hercircle_sharing_grants for select to authenticated
  using (exists (
    select 1 from public.hercircle_relationships r where r.id = relationship_id and (
      r.patient_id = (select auth.uid()) or (revoked_at is null and (expires_at is null or expires_at > now()))
    )
  ));
create policy hc_own_confirmed_symptoms on public.hercircle_confirmed_symptoms for select to authenticated
  using (patient_id = (select auth.uid()));

commit;
