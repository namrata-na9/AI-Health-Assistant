begin;

create table public.hercircle_circle_invites (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  patient_name text not null,
  supporter_name text not null,
  relationship_type text not null check (relationship_type in ('partner','spouse','child','sibling','relative','friend','other')),
  state text not null default 'pending' check (state in ('pending','accepted','declined','revoked')),
  relationship_id uuid references public.hercircle_relationships on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  responded_at timestamptz,
  check (patient_id <> recipient_id)
);
create unique index hc_circle_pending on public.hercircle_circle_invites(patient_id,recipient_id) where state='pending';
create index hc_circle_recipient on public.hercircle_circle_invites(recipient_id,created_at desc);

alter table public.hercircle_sharing_grants drop constraint hercircle_sharing_grants_check;
alter table public.hercircle_sharing_grants add constraint hc_sharing_scope check (
  (recipient_role='family' and scope in ('circle.preferences.read','circle.requests.receive',
    'circle.mood','circle.symptom','circle.appointment','circle.education'))
  or (recipient_role='clinician' and scope in ('clinic.symptoms.read','clinic.treatments.read','clinic.reports.export'))
);

create table public.hercircle_support_actions (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references auth.users(id) on delete cascade,
  relationship_id uuid references public.hercircle_relationships on delete cascade,
  kind text not null check (kind in ('request','mood','symptom','appointment','education','feedback')),
  action_key text not null check (action_key in ('meal','errand','listen','company','ride','space','check_in','other')),
  message text not null check (char_length(message) between 1 and 240),
  state text not null default 'draft' check (state in ('draft','approved','shared','accepted','completed','declined','cancelled')),
  due_on date,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  shared_at timestamptz,
  check (state in ('draft','cancelled') or relationship_id is not null)
);
create index hc_actions_owner on public.hercircle_support_actions(patient_id,created_at desc);
create index hc_actions_relationship on public.hercircle_support_actions(relationship_id,created_at desc);
create table public.hercircle_support_events (
  action_id uuid not null references public.hercircle_support_actions on delete cascade,
  state text not null,
  actor_id uuid not null references auth.users(id) on delete cascade,
  occurred_at timestamptz not null default now(),
  primary key(action_id,state)
);
create table public.hercircle_support_feedback (
  action_id uuid primary key references public.hercircle_support_actions on delete cascade,
  patient_id uuid not null references auth.users(id) on delete cascade,
  rating text not null check (rating in ('very_helpful','somewhat_helpful','not_helpful','uncomfortable')),
  comment text check (char_length(comment)<=500),
  updated_at timestamptz not null default now()
);
create table public.hercircle_support_preferences (
  patient_id uuid primary key references auth.users(id) on delete cascade,
  preferred text[] not null default '{}',
  blocked text[] not null default '{}',
  check (cardinality(preferred)<=7 and cardinality(blocked)<=7),
  check (preferred <@ array['meal','errand','listen','company','ride','space','check_in']
    and blocked <@ array['meal','errand','listen','company','ride','space','check_in'])
);

alter table public.hercircle_circle_invites enable row level security;
alter table public.hercircle_support_actions enable row level security;
alter table public.hercircle_support_events enable row level security;
alter table public.hercircle_support_feedback enable row level security;
alter table public.hercircle_support_preferences enable row level security;
revoke all on public.hercircle_circle_invites, public.hercircle_support_actions, public.hercircle_support_events,
  public.hercircle_support_feedback, public.hercircle_support_preferences from public, anon, authenticated;
grant select on public.hercircle_circle_invites, public.hercircle_support_actions, public.hercircle_support_events,
  public.hercircle_support_feedback, public.hercircle_support_preferences to authenticated;
create policy hc_circle_invite_read on public.hercircle_circle_invites for select to authenticated using (
  patient_id=auth.uid() or (recipient_id=auth.uid() and
    ((state='pending' and expires_at>now()) or state='accepted'))
);
create policy hc_support_action_read on public.hercircle_support_actions for select to authenticated using (
  patient_id=auth.uid() or (
    state in ('shared','accepted','completed','declined') and
    (state in ('completed','declined') or expires_at is null or expires_at>now()) and exists (
      select 1 from public.hercircle_relationships r join public.hercircle_sharing_grants g on g.relationship_id=r.id
      where r.id=hercircle_support_actions.relationship_id and r.patient_id=hercircle_support_actions.patient_id
        and r.recipient_id=auth.uid() and r.active and r.recipient_role='family'
        and exists (select 1 from public.hercircle_circle_invites i
          where i.relationship_id=r.id and i.state='accepted' and i.responded_at<=hercircle_support_actions.shared_at)
        and g.revoked_at is null and (g.expires_at is null or g.expires_at>now())
        and g.scope=case kind when 'request' then 'circle.requests.receive'
          when 'feedback' then 'circle.preferences.read' else 'circle.' || kind end
    )
  )
);
create policy hc_support_event_read on public.hercircle_support_events for select to authenticated
  using (exists (select 1 from public.hercircle_support_actions a where a.id=action_id and a.patient_id=auth.uid()));
create policy hc_support_feedback_read on public.hercircle_support_feedback for select to authenticated using (patient_id=auth.uid());
create policy hc_support_preferences_read on public.hercircle_support_preferences for select to authenticated using (patient_id=auth.uid());

create function public.hercircle_support_command(p_op text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  target uuid := (p_data->>'id')::uuid;
  contact uuid;
  inv public.hercircle_circle_invites;
  rel public.hercircle_relationships;
  action public.hercircle_support_actions;
  selected_scope text;
  next_state text;
  note text;
  selected_kind text;
  due date;
begin
  if actor is null or not exists(select 1 from public.hercircle_roles where user_id=actor and role in ('patient','family'))
    then raise sqlstate 'PT403'; end if;

  if p_op in ('accept_invite','decline_invite') then
    select * into inv from public.hercircle_circle_invites where id=target and recipient_id=actor
      and state='pending' and expires_at>now() for update;
    if not found then raise sqlstate 'PT404'; end if;
    if p_op='accept_invite' then
      if not exists(select 1 from public.hercircle_roles where user_id=actor and role='family') then raise sqlstate 'PT403'; end if;
      insert into public.hercircle_relationships(patient_id,recipient_id,recipient_role)
        values(inv.patient_id,actor,'family')
        on conflict(patient_id,recipient_id,recipient_role,workspace_id) do update set active=true
        returning * into rel;
      -- A new acceptance never restores earlier sharing grants.
      update public.hercircle_sharing_grants set revoked_at=now() where relationship_id=rel.id and revoked_at is null;
      update public.hercircle_circle_invites set state='accepted',relationship_id=rel.id,responded_at=now() where id=target;
    else
      update public.hercircle_circle_invites set state='declined',responded_at=now() where id=target;
    end if;
    return jsonb_build_object('id',target);
  end if;

  if p_op not in ('accept_action','complete','decline_action')
    and not exists(select 1 from public.hercircle_roles where user_id=actor and role='patient')
    then raise sqlstate 'PT403'; end if;

  if p_op='invite' then
    select u.id into contact from auth.users u join public.hercircle_roles r on r.user_id=u.id and r.role='family'
      where lower(u.email)=lower(trim(p_data->>'email')) and u.id<>actor limit 1;
    if contact is null then raise sqlstate 'PT404'; end if;
    if exists(select 1 from public.hercircle_circle_invites where patient_id=actor and recipient_id=contact
      and state='accepted') then raise sqlstate 'PT409'; end if;
    update public.hercircle_circle_invites set state='revoked',responded_at=now()
      where patient_id=actor and recipient_id=contact and state='pending' and expires_at<=now();
    insert into public.hercircle_circle_invites(patient_id,recipient_id,patient_name,supporter_name,relationship_type)
      values(actor,contact,coalesce((select preferred_name from public.hercircle_profiles where id=actor),'HerCircle member'),
        coalesce((select preferred_name from public.hercircle_profiles where id=contact),'Support person'),p_data->>'relationship_type')
      on conflict(patient_id,recipient_id) where state='pending' do nothing returning id into target;
    if target is null then raise sqlstate 'PT409'; end if;
  elsif p_op in ('revoke','permission') then
    select * into inv from public.hercircle_circle_invites where id=target and patient_id=actor for update;
    if not found then raise sqlstate 'PT404'; end if;
    if inv.relationship_id is not null then
      select * into rel from public.hercircle_relationships where id=inv.relationship_id and active for update;
    end if;
    if p_op='revoke' then
      if inv.state not in ('pending','accepted') then raise sqlstate 'PT409'; end if;
      update public.hercircle_circle_invites set state='revoked',responded_at=now() where id=target;
      update public.hercircle_relationships set active=false where id=rel.id;
      update public.hercircle_sharing_grants set revoked_at=now() where relationship_id=rel.id and revoked_at is null;
      with cancelled as (
        update public.hercircle_support_actions set state='cancelled'
          where relationship_id=rel.id and state in ('shared','accepted','approved') returning id
      )
      insert into public.hercircle_support_events select id,'cancelled',actor,now() from cancelled;
    else
      if rel.id is null or inv.state<>'accepted' then raise sqlstate 'PT409'; end if;
      selected_scope := p_data->>'scope';
      if selected_scope not in ('circle.requests.receive','circle.mood','circle.symptom','circle.appointment','circle.education','circle.preferences.read')
        or selected_scope is null then raise sqlstate 'PT422'; end if;
      if (p_data->>'allowed')::boolean then
        insert into public.hercircle_sharing_grants(relationship_id,recipient_role,scope) values(rel.id,'family',selected_scope)
          on conflict(relationship_id,scope) do update set granted_at=now(),revoked_at=null,expires_at=null;
      else
        update public.hercircle_sharing_grants set revoked_at=now() where relationship_id=rel.id and scope=selected_scope and revoked_at is null;
      end if;
    end if;
  elsif p_op='preferences' then
    insert into public.hercircle_support_preferences(patient_id,preferred,blocked)
      values(actor,array(select jsonb_array_elements_text(p_data->'preferred')),array(select jsonb_array_elements_text(p_data->'blocked')))
      on conflict(patient_id) do update set preferred=excluded.preferred,blocked=excluded.blocked;
  elsif p_op='draft' then
    insert into public.hercircle_support_actions(patient_id,kind,action_key,message)
      values(actor,'request',p_data->>'action_key',p_data->>'message') returning id into target;
    insert into public.hercircle_support_events values(target,'draft',actor,now());
  elsif p_op in ('share','cancel','accept_action','complete','decline_action','feedback') then
    if p_op='share' then
      select * into rel from public.hercircle_relationships where id=(p_data->>'relationship_id')::uuid
        and patient_id=actor and recipient_role='family' and active for update;
      if not found or not exists(select 1 from public.hercircle_circle_invites where relationship_id=rel.id and state='accepted')
        then raise sqlstate 'PT404'; end if;
    elsif p_op in ('accept_action','complete','decline_action') then
      select r.* into rel from public.hercircle_relationships r join public.hercircle_support_actions a on a.relationship_id=r.id
        where a.id=target and r.recipient_id=actor and r.active and r.recipient_role='family' for update of r;
      if not found then raise sqlstate 'PT404'; end if;
    end if;
    if target is not null then
      select * into action from public.hercircle_support_actions where id=target
        and (patient_id=actor or relationship_id=rel.id and p_op in ('accept_action','complete','decline_action')) for update;
      if not found then raise sqlstate 'PT404'; end if;
    elsif p_op<>'share' then raise sqlstate 'PT404'; end if;
    if p_op='share' then
      selected_kind := coalesce(action.kind,p_data->>'kind');
      selected_scope := case selected_kind when 'request' then 'circle.requests.receive'
        when 'feedback' then 'circle.preferences.read' else 'circle.'||selected_kind end;
      if not exists(select 1 from public.hercircle_sharing_grants g where g.relationship_id=rel.id and g.scope=selected_scope
        and g.revoked_at is null and (g.expires_at is null or g.expires_at>now())) then raise sqlstate 'PT403'; end if;
      if action.id is not null and action.state<>'draft' then raise sqlstate 'PT409'; end if;
      note := trim(regexp_replace(p_data->>'message','[[:space:]]+',' ','g'));
      -- Reject sensitive patterns in practical messages and strip no text silently.
      if note is null or char_length(note) not between 1 and 240 or note ~ '[<>[:cntrl:]]'
        or (selected_kind<>'education' and note ~* '(https?://|www[.]|[[:alnum:]_.-]+@[[:alnum:]_.-]+|transcript|lab result|medication|dosage|prescription|vaginal|sexual|urinary|estradiol|testosterone|progesterone)')
        or (selected_kind='request' and note ~* '(symptom|hot flash|night sweat|fatigue|insomnia|depress|anxiet|pain|bleeding|diagnos|menopaus|poor sleep)')
        then raise sqlstate 'PT422'; end if;
      due := (p_data->>'due_on')::date;
      if action.id is null then
        insert into public.hercircle_support_actions(patient_id,kind,action_key,message)
          values(actor,selected_kind,'other',note) returning id into target;
        insert into public.hercircle_support_events values(target,'draft',actor,now());
      end if;
      update public.hercircle_support_actions set relationship_id=rel.id,message=note,due_on=due,
        expires_at=case when due is not null then (due+1)::timestamp at time zone 'UTC' end,
        state='shared',approved_at=now(),shared_at=now() where id=target;
      insert into public.hercircle_support_events values(target,'approved',actor,now()),(target,'shared',actor,now());
    elsif p_op='feedback' then
      if action.state<>'completed' or action.patient_id<>actor then raise sqlstate 'PT409'; end if;
      insert into public.hercircle_support_feedback(action_id,patient_id,rating,comment)
        values(target,actor,p_data->>'rating',p_data->>'comment')
        on conflict(action_id) do update set rating=excluded.rating,comment=excluded.comment,updated_at=now();
    else
      if p_op='cancel' then
        if action.state not in ('draft','shared','accepted') then raise sqlstate 'PT409'; end if;
        next_state := 'cancelled';
      else
        if action.kind<>'request' or not exists(select 1 from public.hercircle_circle_invites
            where relationship_id=rel.id and state='accepted' and responded_at<=action.shared_at) or (action.expires_at is not null and action.expires_at<=now())
          or not exists(select 1 from public.hercircle_sharing_grants where relationship_id=rel.id and scope='circle.requests.receive'
            and revoked_at is null and (expires_at is null or expires_at>now())) then raise sqlstate 'PT403'; end if;
        if p_op='accept_action' and action.state='shared' then next_state:='accepted';
        elsif p_op='complete' and action.state='accepted' then next_state:='completed';
        elsif p_op='decline_action' and action.state in ('shared','accepted') then next_state:='declined';
        else raise sqlstate 'PT409';
        end if;
      end if;
      update public.hercircle_support_actions set state=next_state where id=target;
      insert into public.hercircle_support_events values(target,next_state,actor,now());
    end if;
  else raise sqlstate 'PT422';
  end if;
  return jsonb_build_object('id',target);
end;
$$;
revoke all on function public.hercircle_support_command(text,jsonb) from public,anon;
grant execute on function public.hercircle_support_command(text,jsonb) to authenticated;
commit;
