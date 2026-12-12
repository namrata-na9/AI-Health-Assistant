begin;

create table public.hercircle_journey_consent (
  relationship_id uuid primary key references public.hercircle_relationships on delete cascade,
  patient_id uuid not null references auth.users on delete cascade,
  categories text[] not null default '{}',
  observations text[] not null default '{}',
  version uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default clock_timestamp(),
  check (categories <@ array['wellbeing','mood','sleep','physical','menstrual','treatment','sexual']),
  check (cardinality(categories)<=7 and cardinality(observations)<=120)
);
create table public.hercircle_journey_consent_history (
  version uuid primary key,
  relationship_id uuid not null references public.hercircle_relationships on delete cascade,
  patient_id uuid not null references auth.users on delete cascade,
  categories text[] not null,
  observation_count integer not null,
  changed_at timestamptz not null
);
create table public.hercircle_supporter_chat (
  supporter_id uuid primary key default auth.uid() references auth.users on delete cascade,
  revision uuid not null default gen_random_uuid(),
  turns jsonb not null default '[]',
  check (jsonb_typeof(turns)='array' and jsonb_array_length(turns)<=24 and pg_column_size(turns)<=40000)
);
alter table public.hercircle_journey_consent enable row level security;
alter table public.hercircle_journey_consent_history enable row level security;
alter table public.hercircle_supporter_chat enable row level security;
revoke all on public.hercircle_journey_consent, public.hercircle_journey_consent_history, public.hercircle_supporter_chat
  from public, anon, authenticated;
grant select on public.hercircle_journey_consent, public.hercircle_journey_consent_history to authenticated;
grant select, insert, update on public.hercircle_supporter_chat to authenticated;
create policy hc_journey_consent_owner on public.hercircle_journey_consent for select to authenticated using (patient_id=auth.uid());
create policy hc_journey_history_owner on public.hercircle_journey_consent_history for select to authenticated using (patient_id=auth.uid());
create policy hc_supporter_chat_owner on public.hercircle_supporter_chat for all to authenticated
  using (supporter_id=auth.uid() and exists(select 1 from public.hercircle_roles where user_id=auth.uid() and role='family'))
  with check (supporter_id=auth.uid() and exists(select 1 from public.hercircle_roles where user_id=auth.uid() and role='family'));

-- Only project fixed codes and coarse comparison signals. Do not return source text.
create function hercircle_private.journey_candidates(p_patient uuid)
returns table(ref text, category text, code text, day date, signal numeric)
language sql stable set search_path='' as $$
  with manual as (
    select 'manual:'||h.id::text||':'||h.version::text as ref,
      case h.kind when 'quality_of_life' then 'wellbeing' when 'mood' then 'mood'
        when 'sleep' then 'sleep' when 'period' then 'menstrual' when 'treatment' then 'treatment'
        when 'symptom' then case when h.details->>'domain'='sexual' then 'sexual' else 'physical' end end as category,
      case h.kind
        when 'quality_of_life' then 'daily_life'
        when 'mood' then 'mood'
        when 'sleep' then case
          when h.details->'night_sweats'='true'::jsonb then 'night_sweats'
          when jsonb_typeof(h.details->'interruptions')='number' and (h.details->>'interruptions')::numeric>=2 then 'interrupted_sleep'
          when jsonb_typeof(h.details->'fatigue')='number' and (h.details->>'fatigue')::numeric>=5 then 'fatigue'
          else 'sleep_energy' end
        when 'period' then 'cycle_change' when 'treatment' then 'treatment_logged'
        when 'symptom' then case when h.details->>'domain'='sexual' then 'sexual_wellbeing'
          when h.label ~* 'hot (flash|flush)' then 'hot_flashes'
          when h.label ~* 'joint' then 'joint_discomfort' else 'physical_symptom' end end as code,
      h.observed_on as day,
      case when h.kind='sleep' and jsonb_typeof(h.details->'quality')='number'
             and (h.details->>'quality')::numeric between 0 and 10
          then case when (h.details->>'quality')::numeric>=6 then 1 else 0 end
        when h.kind='mood' and jsonb_typeof(h.details->'mood')='number'
             and (h.details->>'mood')::numeric between 0 and 10
          then case when (h.details->>'mood')::numeric>=6 then 1 else 0 end
        when h.kind='symptom' and coalesce(h.details->>'domain','')<>'sexual'
             and jsonb_typeof(h.details->'severity')='number' and (h.details->>'severity')::numeric between 0 and 10
          then case when (h.details->>'severity')::numeric<=4 then 1 else 0 end end as signal
    from public.hercircle_health_entries h where h.patient_id=p_patient and not h.private
      and h.kind<>'lab' and h.observed_on between current_date-89 and current_date
      and coalesce(h.details->>'domain','')<>'urinary'
      and ((h.details->>'domain'='sexual' and h.details->'eligible_sexual_summary'='true'::jsonb) or
        (coalesce(h.details->>'domain','')<>'sexual' and
        h.label !~* '(sexual|libido|vagin|intercourse|urinar|incontinence|bladder|pelvic)'))
  ), voiced as (
    select 'voice:'||c.id::text||':'||o.position::text as ref,
      case o.item->>'category' when 'mood' then 'mood' when 'cognition' then 'mood'
        when 'sleep' then 'sleep' when 'cycle' then 'menstrual' when 'treatment' then 'treatment'
        when 'symptom' then 'physical' else 'wellbeing' end as category,
      case o.item->>'category' when 'mood' then 'mood' when 'cognition' then 'mood'
        when 'sleep' then case when o.item->>'label' ~* 'night sweat' then 'night_sweats'
          when o.item->>'label' ~* 'fatigue|tired' then 'fatigue' else 'sleep_energy' end
        when 'cycle' then 'cycle_change' when 'treatment' then 'treatment_logged'
        when 'symptom' then case when o.item->>'label' ~* 'hot (flash|flush)' then 'hot_flashes'
          when o.item->>'label' ~* 'joint' then 'joint_discomfort' else 'physical_symptom' end else 'daily_life' end as code,
      null::date as day, null::numeric as signal
    from public.hercircle_confirmed_checkins c cross join lateral jsonb_array_elements(c.observations)
      with ordinality o(item,position)
    where c.patient_id=p_patient and c.confirmed_at>=now()-interval '90 days'
      and o.item->>'presence'='present' and o.item->>'timing' in ('current','historical')
      and o.item->>'category' in ('mood','cognition','sleep','cycle','treatment','symptom','daily_activity')
      and coalesce(o.item->>'private','false')='false'
      and o.item->>'label' !~* '(sexual|libido|vagin|intercourse|urinar|incontinence|bladder|pelvic)'
  )
  select * from manual union all select * from voiced;
$$;
revoke all on function hercircle_private.journey_candidates(uuid) from public, anon, authenticated;

create function public.hercircle_journey_read(p_relationship uuid, p_preview boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  rel public.hercircle_relationships;
  consent public.hercircle_journey_consent;
  accepted_at timestamptz;
  candidates jsonb;
  shared jsonb;
begin
  select * into rel from public.hercircle_relationships where id=p_relationship and active and recipient_role='family'
    and (patient_id=auth.uid() or (not p_preview and recipient_id=auth.uid()));
  if not found then raise sqlstate 'PT404'; end if;
  select max(responded_at) into accepted_at from public.hercircle_circle_invites
    where relationship_id=rel.id and state='accepted';
  if accepted_at is null then raise sqlstate 'PT404'; end if;
  select * into consent from public.hercircle_journey_consent where relationship_id=rel.id and updated_at>=accepted_at;
  select coalesce(jsonb_agg(row order by row.day desc nulls last,row.ref),'[]') into shared
    from hercircle_private.journey_candidates(rel.patient_id) row
    where row.ref=any(consent.observations) and row.category=any(consent.categories);
  if p_preview then
    select coalesce(jsonb_agg(row order by row.day desc nulls last,row.ref),'[]') into candidates
      from (select * from hercircle_private.journey_candidates(rel.patient_id)
        order by day desc nulls last,ref limit 120) row;
  end if;
  -- Supporters get no source IDs or patient-facing selection lists.
  if not p_preview then
    select coalesce(jsonb_agg(item-'ref'),'[]') into shared from jsonb_array_elements(shared) item;
  end if;
  return jsonb_build_object('shared',shared,'candidates',candidates,'categories',consent.categories,
    'selected',case when p_preview then consent.observations end,'version',consent.version,'updated_at',consent.updated_at,
    'ai_allowed',exists(select 1 from public.hercircle_processing_consents
      where patient_id=rel.patient_id and purpose='conversational_ai' and granted));
end;
$$;

create function public.hercircle_journey_save(p_relationship uuid,p_categories text[],p_observations text[])
returns void language plpgsql security definer set search_path='' as $$
declare
  consent public.hercircle_journey_consent;
begin
  perform 1 from public.hercircle_relationships where id=p_relationship and patient_id=auth.uid()
    and active and recipient_role='family' for update;
  if not found or not exists(select 1 from public.hercircle_circle_invites
      where relationship_id=p_relationship and state='accepted') then raise sqlstate 'PT404'; end if;
  if p_categories is null or p_observations is null or exists(select 1 from unnest(p_observations) picked(ref)
    where not exists(select 1 from hercircle_private.journey_candidates(auth.uid()) c
      where c.ref=picked.ref and c.category=any(p_categories))) then raise sqlstate 'PT422'; end if;
  insert into public.hercircle_journey_consent(relationship_id,patient_id,categories,observations)
    values(p_relationship,auth.uid(),p_categories,p_observations)
    on conflict(relationship_id) do update set categories=excluded.categories, observations=excluded.observations,
      version=gen_random_uuid(),updated_at=clock_timestamp()
    returning * into consent;
  insert into public.hercircle_journey_consent_history values(consent.version,p_relationship,auth.uid(),
    consent.categories,cardinality(consent.observations),consent.updated_at);
end;
$$;
revoke all on function public.hercircle_journey_read(uuid,boolean), public.hercircle_journey_save(uuid,text[],text[]) from public,anon;
grant execute on function public.hercircle_journey_read(uuid,boolean), public.hercircle_journey_save(uuid,text[],text[]) to authenticated;
commit;
