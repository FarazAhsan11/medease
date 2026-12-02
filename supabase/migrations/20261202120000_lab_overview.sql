-- Lab overview from real data (LAB-09). Design: docs/lab-samples.md,
-- "Overview (LAB-09)".
--
-- One call returns every count the overview shows, scoped like the lab's
-- booking policy: collectors count lab visits and only the home visits given
-- to them. Overdue samples are counted as get_lab_turnaround (LAB-19) counts
-- them and, like it, need bookings.view_all.

-- The open lists, counted across all days without reading the lab's history.
create index if not exists lab_bookings_open_idx
  on public.lab_bookings (lab_id, status)
  where status in ('booked', 'recollection_needed', 'sample_collected', 'processing');

-- Re-runnable: the returned columns changed during review.
drop function if exists public.get_lab_overview(date);

create or replace function public.get_lab_overview(p_day date)
returns table (
  -- The day's visits: [{ collection, status, count }].
  day_counts jsonb,
  to_collect integer,
  recollection_needed integer,
  in_lab integer,
  -- Samples in the lab past their promised time; null without
  -- bookings.view_all.
  overdue integer,
  -- Home visits that day still to collect with nobody sent; null without
  -- bookings.assign.
  unassigned integer,
  -- Reports waiting for sign-off, and since when; null without reports.view.
  to_sign integer,
  oldest_to_sign_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_lab_id uuid := private.lab_caller('bookings.view');
  v_all boolean := private.lab_can('bookings.view_all');
  v_assigns boolean := private.lab_can('bookings.assign');
  v_reports boolean := private.lab_can('reports.view');
  v_user_id uuid := auth.uid();
begin
  if not private.second_factor_ok() then
    raise exception 'second_factor_required';
  end if;
  if p_day is null then
    raise exception 'invalid_day';
  end if;

  return query
  -- Not materialized, so each use below keeps its own filters and index:
  -- the day on lab_bookings_lab_day_idx, the open lists on
  -- lab_bookings_open_idx.
  with visible as not materialized (
    select b.id, b.status, b.collection, b.visit_date
    from public.lab_bookings b
    where b.lab_id = v_lab_id
      and b.confirmed_at is not null
      and (
        b.collection = 'lab'
        or v_all
        or exists (
          select 1 from public.lab_booking_assignments a
          where a.booking_id = b.id and a.collector_id = v_user_id
        )
      )
  ),
  open_counts as (
    select
      (count(*) filter (where v.status in ('booked', 'recollection_needed')))::integer
        as to_collect,
      (count(*) filter (where v.status = 'recollection_needed'))::integer
        as recollection_needed,
      (count(*) filter (where v.status in ('sample_collected', 'processing')))::integer
        as in_lab
    from visible v
    where v.status in ('booked', 'recollection_needed', 'sample_collected', 'processing')
  ),
  day as (
    select v.collection, v.status, count(*)::integer as n
    from visible v
    where v.visit_date = p_day
    group by v.collection, v.status
  ),
  pending as (
    select count(*)::integer as n, min(r.created_at) as oldest
    from public.lab_reports r
    where v_reports
      and r.lab_id = v_lab_id
      and r.replaced_at is null
      and r.released_at is null
  )
  select
    coalesce(
      (select jsonb_agg(
         jsonb_build_object('collection', d.collection, 'status', d.status, 'count', d.n)
         order by d.collection, d.status
       ) from day d),
      '[]'::jsonb
    ),
    (select o.to_collect from open_counts o),
    (select o.recollection_needed from open_counts o),
    (select o.in_lab from open_counts o),
    case when v_all then (
      select count(*)::integer
      from public.lab_bookings b
      where b.lab_id = v_lab_id
        and b.status in ('sample_collected', 'processing')
        and b.report_due_at < now()
    ) end,
    case when v_assigns then (
      select count(*)::integer
      from public.lab_bookings b
      where b.lab_id = v_lab_id
        and b.confirmed_at is not null
        and b.collection = 'home'
        and b.visit_date = p_day
        and b.status in ('booked', 'recollection_needed')
        and not exists (
          select 1 from public.lab_booking_assignments a where a.booking_id = b.id
        )
    ) end,
    case when v_reports then (select p.n from pending p) end,
    case when v_reports then (select p.oldest from pending p) end;
end;
$$;

revoke execute on function public.get_lab_overview(date) from public, anon;
grant execute on function public.get_lab_overview(date) to authenticated;
