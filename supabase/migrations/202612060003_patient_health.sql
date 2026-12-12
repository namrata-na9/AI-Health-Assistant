begin;

create table public.hercircle_health_entries (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null default auth.uid(),
  patient_role text generated always as ('patient'::text) stored,
  kind text not null check (kind in ('mood','period','sleep','symptom','treatment','lab','quality_of_life')),
  observed_on date not null,
  label text not null check (char_length(btrim(label)) between 1 and 100),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192),
  private boolean not null default false,
  source text not null default 'manual' check (source in ('manual','csv','xml')),
  source_key text check (source_key ~ '^[a-f0-9]{64}$'),
  source_ref text check (char_length(source_ref) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0),
  foreign key (patient_id, patient_role) references public.hercircle_roles(user_id, role) on delete cascade,
  check ((source = 'manual' and source_key is null and source_ref is null) or
         (source <> 'manual' and source_key is not null))
);
create index hercircle_health_entries_owner_date
  on public.hercircle_health_entries (patient_id, observed_on desc, id);
create unique index hercircle_health_entries_import_identity
  on public.hercircle_health_entries (patient_id, source_key);

alter table public.hercircle_health_entries enable row level security;
revoke all on public.hercircle_health_entries from public, anon, authenticated;
grant select, delete on public.hercircle_health_entries to authenticated;
grant insert (id, kind, observed_on, label, details, private, source, source_key, source_ref),
  update (observed_on, label, details, private) on public.hercircle_health_entries to authenticated;

create policy hc_health_owner_read on public.hercircle_health_entries for select to authenticated
  using (patient_id = (select auth.uid()));
create policy hc_health_owner_insert on public.hercircle_health_entries for insert to authenticated
  with check (patient_id = (select auth.uid()));
create policy hc_health_owner_update on public.hercircle_health_entries for update to authenticated
  using (patient_id = (select auth.uid())) with check (patient_id = (select auth.uid()));
create policy hc_health_owner_delete on public.hercircle_health_entries for delete to authenticated
  using (patient_id = (select auth.uid()));

create function hercircle_private.stamp_health_entry() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end;
$$;
revoke all on function hercircle_private.stamp_health_entry() from public, anon, authenticated;
create trigger hc_health_stamp before update on public.hercircle_health_entries
  for each row execute function hercircle_private.stamp_health_entry();

commit;
