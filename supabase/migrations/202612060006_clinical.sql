begin;

create table public.hercircle_clinical_connections (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references auth.users on delete cascade,
  clinician_id uuid not null references auth.users on delete cascade,
  workspace_id uuid not null references public.hercircle_workspaces on delete cascade,
  relationship_id uuid references public.hercircle_relationships on delete cascade,
  state text not null default 'pending' check (state in ('pending','accepted','declined','revoked')),
  scopes text[] not null default '{}',
  appointment_on date,
  revision uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '7 days',
  check (patient_id<>clinician_id),
  check (scopes <@ array['profile','mood','period','sleep','symptom','treatment','lab','quality_of_life','reports','brief_ai'])
);
create unique index hc_clinical_current on public.hercircle_clinical_connections(patient_id,clinician_id,workspace_id)
  where state in ('accepted','pending');
create index hc_clinical_clinician on public.hercircle_clinical_connections(clinician_id,workspace_id);
alter table public.hercircle_clinical_connections enable row level security;
revoke all on public.hercircle_clinical_connections from public,anon,authenticated;
grant select on public.hercircle_clinical_connections to authenticated;
create policy hc_clinical_participants on public.hercircle_clinical_connections for select to authenticated
using (patient_id=auth.uid() or (clinician_id=auth.uid() and state in ('pending','accepted') and exists (
  select 1 from public.hercircle_workspace_memberships m where m.workspace_id=hercircle_clinical_connections.workspace_id
  and m.user_id=auth.uid() and m.role='clinician' and m.active
)));

create function public.hercircle_clinical_command(p_op text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  target uuid := (p_data->>'id')::uuid;
  practice uuid := (p_data->>'workspace_id')::uuid;
  patient uuid;
  connection public.hercircle_clinical_connections;
  rel uuid;
begin
  if p_op in ('practice','invite') then
    if not exists(select 1 from public.hercircle_roles where user_id=actor and role='clinician') then raise sqlstate 'PT403'; end if;
    if p_op='practice' then
      -- One primary practice can be provisioned by a clinician without an affiliation.
      perform 1 from public.hercircle_roles where user_id=actor and role='clinician' for update;
      if exists(select 1 from public.hercircle_workspace_memberships where user_id=actor and role='clinician' and active)
        then raise sqlstate 'PT409'; end if;
      insert into public.hercircle_workspaces(name,kind) values(trim(p_data->>'name'),'clinic') returning id into practice;
      insert into public.hercircle_workspace_memberships(workspace_id,workspace_kind,user_id,role)
        values(practice,'clinic',actor,'clinician');
      return jsonb_build_object('id',practice);
    end if;
    if not exists(select 1 from public.hercircle_workspace_memberships where workspace_id=practice and user_id=actor
      and role='clinician' and active) then raise sqlstate 'PT403'; end if;
    select u.id into patient from auth.users u join public.hercircle_roles r on r.user_id=u.id and r.role='patient'
      where lower(u.email)=lower(trim(p_data->>'email')) and u.id<>actor limit 1;
    if patient is null then raise sqlstate 'PT404'; end if;
    update public.hercircle_clinical_connections set state='revoked'
      where patient_id=patient and clinician_id=actor and workspace_id=practice and state='pending' and expires_at<=now();
    insert into public.hercircle_clinical_connections(patient_id,clinician_id,workspace_id) values(patient,actor,practice)
      on conflict(patient_id,clinician_id,workspace_id) where state in ('accepted','pending') do nothing returning id into target;
    if target is null then raise sqlstate 'PT409'; end if;
    return jsonb_build_object('id',target);
  end if;

  if not exists(select 1 from public.hercircle_roles where user_id=actor and role='patient') then raise sqlstate 'PT403'; end if;
  select * into connection from public.hercircle_clinical_connections where id=target and patient_id=actor for update;
  if not found then raise sqlstate 'PT404'; end if;
  if p_op in ('accept','decline') and connection.state='pending' and connection.expires_at>now() then
    if p_op='accept' then
      if not exists(select 1 from public.hercircle_workspace_memberships where workspace_id=connection.workspace_id
        and user_id=connection.clinician_id and role='clinician' and active) then raise sqlstate 'PT403'; end if;
      insert into public.hercircle_relationships(patient_id,recipient_id,recipient_role,workspace_id)
        values(actor,connection.clinician_id,'clinician',connection.workspace_id)
        on conflict(patient_id,recipient_id,recipient_role,workspace_id) do update set active=true returning id into rel;
      update public.hercircle_clinical_connections set state='accepted',relationship_id=rel where id=target;
    else
      update public.hercircle_clinical_connections set state='declined' where id=target;
    end if;
  elsif p_op='revoke' and connection.state in ('accepted','pending') then
    update public.hercircle_clinical_connections set state='revoked',scopes='{}',appointment_on=null,revision=gen_random_uuid() where id=target;
    update public.hercircle_relationships set active=false where id=connection.relationship_id;
  elsif p_op='consent' and connection.state='accepted' then
    update public.hercircle_clinical_connections set revision=gen_random_uuid(),
      scopes=array(select distinct jsonb_array_elements_text(p_data->'scopes')),
      appointment_on=(p_data->>'appointment_on')::date where id=target;
  else raise sqlstate 'PT409';
  end if;
  return jsonb_build_object('id',target);
end;
$$;

create function public.hercircle_clinical_index(p_patient boolean) returns jsonb
language sql stable security definer set search_path='' as $$
select jsonb_build_object(
 'practices',coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'name',w.name)) from public.hercircle_workspaces w
   join public.hercircle_workspace_memberships m on m.workspace_id=w.id
   where not p_patient and m.role='clinician' and m.active and m.user_id=auth.uid()),'[]'),
 'connections', coalesce((select jsonb_agg(to_jsonb(rows) order by rows.created_at desc) from (
    select c.id,c.state,c.scopes,c.workspace_id,w.name as practice, clinician.preferred_name as clinician,
      case when p_patient or c.state='accepted' and cardinality(c.scopes)>0 then p.preferred_name end as patient,
      case when c.state='accepted' and cardinality(c.scopes)>0 then c.appointment_on end as appointment_on,
      c.created_at
    from public.hercircle_clinical_connections c join public.hercircle_workspaces w on w.id=c.workspace_id
    left join public.hercircle_profiles p on p.id=c.patient_id
    left join public.hercircle_profiles clinician on clinician.id=c.clinician_id
    where (p_patient and c.patient_id=auth.uid() or not p_patient and c.clinician_id=auth.uid()
      and c.state in ('accepted','pending') and exists(select 1 from public.hercircle_workspace_memberships m
        where m.workspace_id=c.workspace_id and m.user_id=auth.uid() and m.role='clinician' and m.active))
    and exists(select 1 from public.hercircle_roles r where r.user_id=auth.uid()
      and r.role=case when p_patient then 'patient' else 'clinician' end)
    order by c.created_at desc limit 100
 ) rows),'[]'));
$$;

create function public.hercircle_clinical_read(p_id uuid,p_days integer,p_preview boolean,p_scopes text[] default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  c public.hercircle_clinical_connections;
  scopes text[];
  start_at date;
  today date;
  patient_zone text;
  patient_name text;
  stage text;
  rows jsonb;
  voiced jsonb;
begin
  if p_days is null or p_days not in (7,30,90) or p_preview is null then raise sqlstate 'PT422'; end if;
  select * into c from public.hercircle_clinical_connections where id=p_id and state='accepted';
  if not found or not exists(select 1 from public.hercircle_relationships where id=c.relationship_id and active)
    or not exists(select 1 from public.hercircle_workspace_memberships where workspace_id=c.workspace_id
      and user_id=c.clinician_id and role='clinician' and active)
    or not (p_preview and c.patient_id=actor or not p_preview and c.clinician_id=actor and cardinality(c.scopes)>0)
    or not exists(select 1 from public.hercircle_roles where user_id=actor and role=case when p_preview then 'patient' else 'clinician' end)
    then raise sqlstate 'PT404'; end if;
  scopes := case when p_preview then coalesce(p_scopes,c.scopes) else c.scopes end;
  select p.preferred_name,p.life_stage,
    coalesce((select z.name from pg_timezone_names z where z.name=p.timezone limit 1),'UTC')
    into patient_name,stage,patient_zone from public.hercircle_profiles p where p.id=c.patient_id;
  patient_zone := coalesce(patient_zone,'UTC');
  today := (now() at time zone patient_zone)::date;
  start_at := today-p_days+1;
  select coalesce(jsonb_agg(x order by x.observed_on desc,x.id),'[]') into rows from (
    select h.id,h.kind,h.label,h.observed_on,h.created_at,h.source,
      (select coalesce(jsonb_object_agg(d.key,d.value),'{}') from jsonb_each(h.details) d
       where d.key=any(case h.kind
         when 'mood' then array['mood','anxiety','irritability','stress','brain_fog','concentration','impact']
         when 'period' then array['start_on','end_on','flow','spotting','irregular']
         when 'sleep' then array['hours','quality','interruptions','insomnia','night_sweats','fatigue','energy','impact']
         when 'symptom' then array['domain','severity','frequency','duration','impact']
         when 'treatment' then array['start_on','end_on','dosage','route','frequency','side_effects','experience']
         when 'lab' then array['category','value','unit','reference_low','reference_high','reference_text','lab_source']
         when 'quality_of_life' then array['work','relationships','daily_activities','support_needs','perceived_support']
       end)) as details
    from public.hercircle_health_entries h where h.patient_id=c.patient_id and not h.private
      and h.kind=any(scopes) and coalesce(h.details->>'domain','') not in ('sexual','urinary')
      and h.label !~* '(sexual|libido|vagin|intercourse|urinar|incontinence|bladder|pelvic)'
      and (h.observed_on between start_at and today or h.kind='treatment'
        and h.details->>'start_on'<=today::text
        and coalesce(h.details->>'end_on',today::text)>=start_at::text)
      order by h.observed_on desc,h.id limit 500
  ) x;
  select coalesce(jsonb_agg(x order by x.confirmed_at desc,x.id),'[]') into voiced from (
    select v.id,v.confirmed_at,jsonb_agg(jsonb_build_object(
      'category',o.item->'category','label',o.item->'label','frequency',o.item->'frequency',
      'duration',o.item->'duration','severity',o.item->'severity','severity_scale',o.item->'severity_scale',
      'presence',o.item->'presence','timing',o.item->'timing'
    ) order by o.num) as observations
    from public.hercircle_confirmed_checkins v cross join lateral jsonb_array_elements(v.observations)
      with ordinality o(item,num)
    where v.patient_id=c.patient_id and v.confirmed_at >= (start_at::timestamp at time zone patient_zone)
      and v.confirmed_at < ((today+1)::timestamp at time zone patient_zone)
      and coalesce(o.item->>'private','false')='false'
      and o.item->>'label' !~* '(sexual|libido|vagin|intercourse|urinar|incontinence|bladder|pelvic)'
      and (case o.item->>'category' when 'mood' then 'mood' when 'cognition' then 'mood'
        when 'sleep' then 'sleep' when 'cycle' then 'period' when 'treatment' then 'treatment'
        when 'symptom' then case when o.item->>'label' ~* '(night sweat|fatigue|insomnia)' then 'sleep'
          when o.item->>'label' ~* '(brain fog|concentration|anxiety)' then 'mood' else 'symptom' end
        when 'daily_activity' then 'quality_of_life' when 'work' then 'quality_of_life'
        when 'relationships' then 'quality_of_life' when 'support' then 'quality_of_life' end)=any(scopes)
    group by v.id,v.confirmed_at order by v.confirmed_at desc,v.id limit 120
  ) x;
  return jsonb_build_object('patient',coalesce(patient_name,'Connected patient'),
    'stage',case when 'profile'=any(scopes) then stage end,
    'appointment_on',c.appointment_on,'scopes',scopes,'revision',c.revision,
    'window_start',start_at,'window_end',today,'entries',rows,'voice',voiced);
end;
$$;
revoke all on function public.hercircle_clinical_command(text,jsonb),public.hercircle_clinical_index(boolean),
  public.hercircle_clinical_read(uuid,integer,boolean,text[]) from public,anon;
grant execute on function public.hercircle_clinical_command(text,jsonb),public.hercircle_clinical_index(boolean),
  public.hercircle_clinical_read(uuid,integer,boolean,text[]) to authenticated;
commit;
