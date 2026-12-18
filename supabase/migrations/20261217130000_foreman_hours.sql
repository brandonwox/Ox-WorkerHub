-- Pass 78 — Schedulers see foremen's logged hours (never their pay).
--
-- Schedulers can't read public.timesheets (its SELECT policy is the worker's
-- own rows, the Operator and the Finance Manager), and opening that policy to
-- them would hand over earned_amount too — RLS filters rows, not columns.
-- Instead this function returns the hours columns only, for a date range,
-- and only to schedulers (plus the two roles that can already read every
-- timesheet). Anyone else gets no rows.
--
-- Additive only: one new function, no table or policy changes.

create or replace function public.foreman_hours(p_from date, p_to date)
returns table (
  id                  uuid,
  worker_id           uuid,
  date                date,
  work_request_id     uuid,
  custom_project_name text,
  start_time          timestamptz,
  end_time            timestamptz,
  total_hours         numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    t.id,
    t.worker_id,
    t.date,
    t.work_request_id,
    t.custom_project_name,
    t.start_time,
    t.end_time,
    t.total_hours
  from public.timesheets t
  where t.date between p_from and p_to
    and (select private.current_app_role())
      in ('scheduler', 'operator', 'finance_manager')
  order by t.start_time;
$$;

revoke all on function public.foreman_hours(date, date) from public, anon;
grant execute on function public.foreman_hours(date, date) to authenticated;
