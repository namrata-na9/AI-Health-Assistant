begin;

create table public.hercircle_employer_programs (
  workspace_id uuid primary key,
  workspace_kind text generated always as ('employer_demo'::text) stored,
  enrollment_code text not null check (enrollment_code ~ '^[A-Z0-9-]{6,30}$'),
  minimum_cohort smallint not null default 10 check (minimum_cohort between 10 and 100),
  term_start date not null,
  term_end date not null check (term_end >= term_start),
  foreign key (workspace_id, workspace_kind) references public.hercircle_workspaces(id, kind) on delete cascade
);

create table public.hercircle_employer_month_fixtures (
  workspace_id uuid not null references public.hercircle_employer_programs on delete cascade,
  month_start date not null check (extract(day from month_start) = 1),
  eligible integer not null check (eligible > 0),
  enrolled integer not null check (enrolled between 0 and eligible),
  engaged integer not null check (engaged between 0 and enrolled),
  primary key (workspace_id, month_start)
);

create table public.hercircle_employer_survey_fixtures (
  workspace_id uuid not null references public.hercircle_employer_programs on delete cascade,
  quarter_start date not null check (extract(day from quarter_start) = 1 and extract(month from quarter_start) in (1,4,7,10)),
  metric text not null check (metric in (
    'satisfied','fatigue','sleep','concentration','temperature','stress','activities',
    'flexible_hours','cool_spaces','rest_breaks','care_navigation','awareness_guides','manager_workshops','peer_sessions'
  )),
  respondents integer not null check (respondents > 0),
  selected integer not null check (selected between 0 and respondents),
  primary key (workspace_id, quarter_start, metric)
);

alter table public.hercircle_employer_programs enable row level security;
alter table public.hercircle_employer_month_fixtures enable row level security;
alter table public.hercircle_employer_survey_fixtures enable row level security;
revoke all on public.hercircle_employer_programs, public.hercircle_employer_month_fixtures,
  public.hercircle_employer_survey_fixtures from public, anon, authenticated;

-- These RPCs are the only authenticated projection of the aggregate fixtures.
create function public.hercircle_employer_index() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'quarters', (
    select coalesce(jsonb_agg(q.quarter order by q.quarter desc), '[]'::jsonb)
    from (select distinct date_trunc('quarter', f.month_start::timestamp)::date as quarter
      from public.hercircle_employer_month_fixtures f where f.workspace_id = w.id) q
  )) order by w.name), '[]'::jsonb)
  from public.hercircle_employer_programs p join public.hercircle_workspaces w on w.id = p.workspace_id
  where exists (select 1 from public.hercircle_workspace_memberships m
    where m.workspace_id = w.id and m.workspace_kind = 'employer_demo' and m.user_id = auth.uid()
      and m.role = 'employer' and m.active);
$$;

create function public.hercircle_employer_report(p_workspace uuid, p_quarter date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  program public.hercircle_employer_programs;
  org_name text;
  months jsonb;
  survey jsonb;
begin
  if not exists (select 1 from public.hercircle_workspace_memberships m
    where m.workspace_id = p_workspace and m.workspace_kind = 'employer_demo' and m.user_id = auth.uid()
      and m.role = 'employer' and m.active) then raise sqlstate 'PT404'; end if;
  if p_quarter is null or extract(day from p_quarter) <> 1 or extract(month from p_quarter) not in (1,4,7,10)
    then raise sqlstate 'PT422'; end if;
  select * into program from public.hercircle_employer_programs where workspace_id = p_workspace;
  if not found then raise sqlstate 'PT404'; end if;
  select name into org_name from public.hercircle_workspaces where id = p_workspace;

  select jsonb_agg(jsonb_build_object('month_start', month_start, 'eligible', eligible,
      'enrolled', case when can_show_enrollment then enrolled end,
      'engaged', case when can_show_enrollment and least(engaged, enrolled - engaged) >= program.minimum_cohort then engaged end)
      order by month_start) into months
  from (select f.*, least(f.enrolled, f.eligible - f.enrolled) >= program.minimum_cohort as can_show_enrollment
    from public.hercircle_employer_month_fixtures f where f.workspace_id = p_workspace
      and f.month_start >= p_quarter and f.month_start < p_quarter + interval '3 months') m;
  if months is null then raise sqlstate 'PT404'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('metric', metric,
    'respondents', case when can_show then respondents end,
    'percent', case when can_show then round(100.0 * selected / respondents, 1) end) order by metric), '[]'::jsonb)
    into survey
  from (select s.*, least(s.selected, s.respondents - s.selected) >= program.minimum_cohort as can_show
    from public.hercircle_employer_survey_fixtures s
    where s.workspace_id = p_workspace and s.quarter_start = p_quarter) r;

  return jsonb_build_object('organization', org_name, 'quarter_start', p_quarter,
    'minimum_cohort', program.minimum_cohort, 'enrollment_code', program.enrollment_code,
    'term_start', program.term_start, 'term_end', program.term_end, 'months', months, 'survey', survey);
end;
$$;
revoke all on function public.hercircle_employer_index(), public.hercircle_employer_report(uuid,date) from public, anon, authenticated;
grant execute on function public.hercircle_employer_index(), public.hercircle_employer_report(uuid,date) to authenticated;

-- Fictional fixture for the existing Phase 1 employer organization. No patient inputs.
insert into public.hercircle_workspaces(id, name, kind)
values ('c4bd9f4c-fdce-467e-be40-aab15f9d0402', 'Cream & Plum Demo Employer', 'employer_demo')
on conflict (id) do nothing;
insert into public.hercircle_employer_programs(workspace_id, enrollment_code, term_start, term_end)
values ('c4bd9f4c-fdce-467e-be40-aab15f9d0402', 'WORKWELL-DEMO', '2026-01-01', '2026-12-31');

insert into public.hercircle_employer_month_fixtures(workspace_id, month_start, eligible, enrolled, engaged)
select 'c4bd9f4c-fdce-467e-be40-aab15f9d0402'::uuid, month_start::date, 240, enrolled, engaged from (values
  ('2026-01-01', 8, 5), ('2026-02-01', 18, 11), ('2026-03-01', 39, 25),
  ('2026-04-01', 54, 38), ('2026-05-01', 67, 46), ('2026-06-01', 82, 59),
  ('2026-07-01', 94, 68), ('2026-08-01', 106, 80), ('2026-09-01', 120, 91)
) fixture(month_start, enrolled, engaged);

insert into public.hercircle_employer_survey_fixtures(workspace_id, quarter_start, metric, respondents, selected)
select 'c4bd9f4c-fdce-467e-be40-aab15f9d0402'::uuid, q.start_on::date, metric, q.respondents, q.selected
from (values
  ('satisfied',6,57,78), ('fatigue',5,42,56), ('sleep',4,36,47), ('concentration',4,32,40),
  ('temperature',3,28,38), ('stress',3,25,34), ('activities',3,26,35),
  ('flexible_hours',5,39,52), ('cool_spaces',4,31,43), ('rest_breaks',3,22,35), ('care_navigation',3,25,38),
  ('awareness_guides',4,37,51), ('manager_workshops',3,28,41), ('peer_sessions',2,15,23)
) m(metric, q1, q2, q3)
cross join lateral (values ('2026-01-01',8,q1), ('2026-04-01',72,q2), ('2026-07-01',94,q3)) q(start_on,respondents,selected);

commit;
