begin;

create schema if not exists hercircle_private;
revoke all on schema hercircle_private from public;
grant usage on schema hercircle_private to authenticated;

create table public.hercircle_checkins (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null default auth.uid(),
  patient_role text generated always as ('patient'::text) stored,
  version integer not null default 1 check (version > 0),
  state text not null default 'active' check (state in ('active','review','confirmed')),
  turns jsonb not null default '[]' check (jsonb_typeof(turns) = 'array' and jsonb_array_length(turns) <= 13 and pg_column_size(turns) <= 65536),
  observations jsonb not null default '[]' check (jsonb_typeof(observations) = 'array' and jsonb_array_length(observations) <= 24 and pg_column_size(observations) <= 65536),
  prompt_versions jsonb not null default '{}' check (jsonb_typeof(prompt_versions) = 'object' and pg_column_size(prompt_versions) <= 4096),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  foreign key (patient_id, patient_role) references public.hercircle_roles(user_id, role) on delete cascade,
  check (expires_at <= created_at + interval '24 hours')
);
create index hercircle_checkins_owner_expiry on public.hercircle_checkins(patient_id, expires_at);

create table public.hercircle_confirmed_checkins (
  id uuid primary key,
  patient_id uuid not null,
  patient_role text generated always as ('patient'::text) stored,
  observations jsonb not null check (jsonb_typeof(observations) = 'array' and jsonb_array_length(observations) between 1 and 24 and pg_column_size(observations) <= 65536),
  confirmed_at timestamptz not null default now(),
  foreign key (patient_id, patient_role) references public.hercircle_roles(user_id, role) on delete cascade
);
create index hercircle_confirmed_checkins_owner_time on public.hercircle_confirmed_checkins(patient_id, confirmed_at desc);

alter table public.hercircle_checkins enable row level security;
alter table public.hercircle_confirmed_checkins enable row level security;
revoke all on public.hercircle_checkins, public.hercircle_confirmed_checkins from public, anon, authenticated;
grant select on public.hercircle_checkins, public.hercircle_confirmed_checkins to authenticated;
grant insert (turns, prompt_versions), update (version, state, turns, observations, prompt_versions), delete
  on public.hercircle_checkins to authenticated;

create policy hc_checkin_read on public.hercircle_checkins for select to authenticated
  using (patient_id = (select auth.uid()) and expires_at > now());
create policy hc_checkin_create on public.hercircle_checkins for insert to authenticated
  with check (patient_id = (select auth.uid()) and exists (
    select 1 from public.hercircle_processing_consents c where c.patient_id = (select auth.uid())
      and c.purpose = 'conversational_ai' and c.granted
  ));
create policy hc_checkin_update on public.hercircle_checkins for update to authenticated
  using (patient_id = (select auth.uid()) and expires_at > now() and state <> 'confirmed')
  with check (patient_id = (select auth.uid()) and expires_at > now() and state in ('active','review') and exists (
    select 1 from public.hercircle_processing_consents c where c.patient_id = (select auth.uid())
      and c.purpose = 'conversational_ai' and c.granted
  ));
create policy hc_checkin_delete on public.hercircle_checkins for delete to authenticated
  using (patient_id = (select auth.uid()));
create policy hc_confirmed_checkin_read on public.hercircle_confirmed_checkins for select to authenticated
  using (patient_id = (select auth.uid()));

create function hercircle_private.confirm_checkin(p_id uuid, p_version integer, p_observations jsonb)
returns public.hercircle_confirmed_checkins
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  draft public.hercircle_checkins;
  receipt public.hercircle_confirmed_checkins;
begin
  if actor is null then raise insufficient_privilege; end if;
  select * into receipt from public.hercircle_confirmed_checkins where id = p_id and patient_id = actor;
  if found then
    if receipt.observations = p_observations then return receipt; end if;
    raise sqlstate 'PT409' using message = 'Check-in was already confirmed with different observations.';
  end if;
  select * into draft from public.hercircle_checkins where id = p_id and patient_id = actor for update;
  if not found then raise sqlstate 'PT404' using message = 'Check-in not found.'; end if;
  if draft.state = 'confirmed' then
    select * into receipt from public.hercircle_confirmed_checkins where id = p_id and patient_id = actor;
    if found and receipt.observations = p_observations then return receipt; end if;
    raise sqlstate 'PT409' using message = 'Check-in was already confirmed.';
  end if;
  if draft.expires_at <= now() then raise sqlstate 'PT410' using message = 'Check-in expired.'; end if;
  if draft.version <> p_version or draft.state <> 'review' then
    raise sqlstate 'PT409' using message = 'Check-in version or state changed.';
  end if;
  if jsonb_typeof(p_observations) is distinct from 'array' then
    raise sqlstate 'PT422' using message = 'Expected an observation array.';
  end if;
  if jsonb_array_length(p_observations) not between 1 and 24 or pg_column_size(p_observations) > 65536 then
    raise sqlstate 'PT422' using message = 'Observation count or size out of bounds.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_observations) o(category text, label text, timing text, presence text)
    where category is null or category not in ('symptom','cycle','sleep','mood','cognition','treatment','daily_activity','work','relationships','support')
       or label is null or char_length(btrim(label)) not between 1 and 100
       or timing is null or timing not in ('current','historical','unknown')
       or presence is null or presence not in ('present','absent','unknown')
  ) then raise sqlstate 'PT422' using message = 'An observation is invalid.'; end if;
  insert into public.hercircle_confirmed_checkins(id, patient_id, observations)
    values (p_id, actor, p_observations) returning * into receipt;
  insert into public.hercircle_confirmed_symptoms(patient_id, symptom_code, severity)
    select actor, trim(both '_' from regexp_replace(lower(label), '[^a-z0-9]+', '_', 'g')), severity
    from jsonb_to_recordset(p_observations) o(category text, label text, timing text, presence text,
                                             severity integer, severity_scale text)
    where category = 'symptom' and timing = 'current' and presence = 'present'
      and trim(both '_' from regexp_replace(lower(label), '[^a-z0-9]+', '_', 'g')) ~ '^[a-z][a-z0-9_]{0,63}$'
      and (severity is null or (severity_scale = '0-10' and severity between 0 and 10));
  update public.hercircle_checkins set state = 'confirmed', version = version + 1,
    turns = '[]', observations = '[]' where id = p_id;
  return receipt;
end;
$$;

create function public.hercircle_confirm_checkin(p_id uuid, p_version integer, p_observations jsonb)
returns public.hercircle_confirmed_checkins
language sql security invoker set search_path = '' as $$
  select hercircle_private.confirm_checkin(p_id, p_version, p_observations);
$$;

create function hercircle_private.purge_my_checkins()
returns void language sql security definer set search_path = '' as $$
  delete from public.hercircle_checkins where patient_id = auth.uid() and expires_at <= now();
$$;

create function public.hercircle_purge_my_checkins()
returns void language sql security invoker set search_path = '' as $$
  select hercircle_private.purge_my_checkins();
$$;

revoke all on function hercircle_private.confirm_checkin(uuid,integer,jsonb),
  public.hercircle_confirm_checkin(uuid,integer,jsonb),
  hercircle_private.purge_my_checkins(), public.hercircle_purge_my_checkins() from public, anon;
grant execute on function hercircle_private.confirm_checkin(uuid,integer,jsonb),
  public.hercircle_confirm_checkin(uuid,integer,jsonb),
  hercircle_private.purge_my_checkins(), public.hercircle_purge_my_checkins() to authenticated;

commit;
