-- FIX-22: the doctor's appointments, overview and patients pages read one
-- page at a time from the database instead of loading up to 1,000
-- appointments and filtering them in the app. Design: docs/doctor-lists.md.

-- Each tab reads (doctor, status) in start order; counts use the same index.
create index if not exists appointments_doctor_status_starts_idx
  on public.appointments (doctor_id, status, starts_at);

-- Previous visits and the patients list group a doctor's appointments by
-- patient.
create index if not exists appointments_doctor_patient_starts_idx
  on public.appointments (doctor_id, patient_id, starts_at);

-- The caller, checked as a doctor with a second factor.
create or replace function private.doctor_caller()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'doctor' then
    raise exception 'not_doctor';
  end if;
  if not private.second_factor_ok() then
    raise exception 'second_factor_required';
  end if;
  return v_uid;
end;
$$;

revoke execute on function private.doctor_caller() from public;

-- The start and end of today in the doctor's timezone.
create or replace function private.doctor_today(p_doctor_id uuid)
returns tstzrange
language sql
stable
security definer
set search_path = ''
as $$
  select tstzrange(
    (d.day)::timestamp at time zone d.tz,
    (d.day + 1)::timestamp at time zone d.tz
  )
  from (
    select coalesce(p.timezone, 'Asia/Karachi') as tz,
      (now() at time zone coalesce(p.timezone, 'Asia/Karachi'))::date as day
    from (select 1) one
    left join public.doctor_profiles p on p.id = p_doctor_id
  ) d;
$$;

revoke execute on function private.doctor_today(uuid) from public;

-- One page of one tab of the doctor's appointments.
--   upcoming       booked, call window still open; soonest first
--   needs_outcome  booked, call window closed; newest first
--   past           completed or no-show; newest first
--   cancelled      newest first
--   today          every status, today in the doctor's timezone; in order,
--                  up to 500 rows (a day of 10-minute slots is 144)
-- The keyset cursor is the last row's (starts_at, id). Slots are at most an
-- hour, so a call window closes within 75 minutes of the start, and the
-- one-day bound on upcoming only keeps the read on the index.
create or replace function public.get_doctor_appointments(
  p_view text,
  p_cursor_at timestamptz default null,
  p_cursor_id uuid default null,
  p_limit integer default 25
)
returns setof public.appointments
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.doctor_caller();
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_today tstzrange;
begin
  if p_view is null
    or p_view not in ('upcoming', 'needs_outcome', 'past', 'cancelled', 'today') then
    raise exception 'invalid_view';
  end if;
  if (p_cursor_at is null) <> (p_cursor_id is null) then
    raise exception 'invalid_cursor';
  end if;

  if p_view = 'today' then
    v_limit := least(greatest(coalesce(p_limit, 500), 1), 500);
    v_today := private.doctor_today(v_uid);
    return query
      select a.* from public.appointments a
      where a.doctor_id = v_uid
        and a.starts_at >= lower(v_today) and a.starts_at < upper(v_today)
        and (p_cursor_at is null or (a.starts_at, a.id) > (p_cursor_at, p_cursor_id))
      order by a.starts_at, a.id
      limit v_limit;
  elsif p_view = 'upcoming' then
    return query
      select a.* from public.appointments a
      where a.doctor_id = v_uid
        and a.status = 'booked'
        and a.starts_at > now() - interval '1 day'
        and now() < public.call_closes_at(a.starts_at, a.ends_at)
        and (p_cursor_at is null or (a.starts_at, a.id) > (p_cursor_at, p_cursor_id))
      order by a.starts_at, a.id
      limit v_limit;
  else
    return query
      select a.* from public.appointments a
      where a.doctor_id = v_uid
        and case p_view
          when 'needs_outcome' then a.status = 'booked'
            and a.starts_at <= now()
            and now() >= public.call_closes_at(a.starts_at, a.ends_at)
          when 'past' then a.status in ('completed', 'no_show')
          else a.status = 'cancelled'
        end
        and (p_cursor_at is null or (a.starts_at, a.id) < (p_cursor_at, p_cursor_id))
      order by a.starts_at desc, a.id desc
      limit v_limit;
  end if;
end;
$$;

revoke execute on function public.get_doctor_appointments(text, timestamptz, uuid, integer) from public, anon;
grant execute on function public.get_doctor_appointments(text, timestamptz, uuid, integer) to authenticated;

-- The numbers for the tabs and the overview, in one call.
create or replace function public.count_doctor_appointments()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.doctor_caller();
  v_today tstzrange := private.doctor_today(v_uid);
  v_result jsonb;
begin
  select jsonb_build_object(
    'upcoming', count(*) filter (where a.status = 'booked' and a.open),
    'needs_outcome', count(*) filter (
      where a.status = 'booked' and not a.open and a.starts_at <= now()),
    'past', count(*) filter (where a.status in ('completed', 'no_show')),
    'cancelled', count(*) filter (where a.status = 'cancelled'),
    'today', count(*) filter (
      where a.status <> 'cancelled' and a.starts_at <@ v_today),
    'next_week', count(*) filter (
      where a.status = 'booked' and a.open
        and a.starts_at < now() + interval '7 days'),
    'patients', count(distinct a.patient_id)
  )
  into v_result
  from (
    select x.status, x.starts_at, x.patient_id,
      now() < public.call_closes_at(x.starts_at, x.ends_at) as open
    from public.appointments x
    where x.doctor_id = v_uid
  ) a;
  return v_result;
end;
$$;

revoke execute on function public.count_doctor_appointments() from public, anon;
grant execute on function public.count_doctor_appointments() to authenticated;

-- Completed visits the same account holder had with this doctor before each
-- of up to 500 given appointments. Other doctors' appointments are left out.
create or replace function public.count_previous_visits(p_appointment_ids uuid[])
returns table (appointment_id uuid, previous_visits integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.doctor_caller();
begin
  if coalesce(cardinality(p_appointment_ids), 0) > 500 then
    raise exception 'too_many_appointments';
  end if;

  return query
    select a.id, (
      select count(*)::integer from public.appointments b
      where b.doctor_id = v_uid
        and b.patient_id = a.patient_id
        and b.starts_at < a.starts_at
        and b.status = 'completed'
    )
    from public.appointments a
    where a.id = any (p_appointment_ids) and a.doctor_id = v_uid;
end;
$$;

revoke execute on function public.count_previous_visits(uuid[]) from public, anon;
grant execute on function public.count_previous_visits(uuid[]) to authenticated;

-- One page of everyone who has booked this doctor, by name, with an optional
-- search on name, email or phone. Contact details come from the newest
-- booking. Numbered pages: the sort key is a name, which stays out of URLs.
create or replace function public.get_doctor_patients(
  p_query text default null,
  p_page integer default 1,
  p_page_size integer default 24
)
returns table (
  patient_id uuid,
  name text,
  email text,
  phone text,
  completed_visits integer,
  seen boolean,
  last_visit_at timestamptz,
  last_visit_timezone text,
  next_visit_at timestamptz,
  next_visit_timezone text,
  total_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := private.doctor_caller();
  v_size integer := least(greatest(coalesce(p_page_size, 24), 1), 48);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_query text := nullif(btrim(p_query), '');
  v_like text;
  v_digits text;
begin
  if length(v_query) > 80 then
    raise exception 'query_too_long';
  end if;
  if v_query is not null then
    v_like := '%' || replace(replace(replace(lower(v_query), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_digits := regexp_replace(regexp_replace(v_query, '\D', '', 'g'), '^(00|0)', '');
    if length(v_digits) < 3 then
      v_digits := null;
    end if;
  end if;

  return query
    with grouped as (
      select a.patient_id,
        (array_agg(a.patient_name order by a.starts_at desc))[1] as name,
        (array_agg(a.patient_email order by a.starts_at desc))[1] as email,
        (array_agg(a.patient_phone order by a.starts_at desc)
          filter (where a.patient_phone is not null))[1] as phone,
        (count(*) filter (where a.status = 'completed'))::integer as completed_visits,
        bool_or(a.status in ('completed', 'booked') and a.starts_at <= now()) as seen,
        max(a.starts_at) filter (where a.status = 'completed') as last_visit_at,
        (array_agg(a.timezone order by a.starts_at desc)
          filter (where a.status = 'completed'))[1] as last_visit_timezone,
        min(a.starts_at) filter (
          where a.status = 'booked' and a.starts_at > now()) as next_visit_at,
        (array_agg(a.timezone order by a.starts_at)
          filter (where a.status = 'booked' and a.starts_at > now()))[1] as next_visit_timezone
      from public.appointments a
      where a.doctor_id = v_uid
      group by a.patient_id
    ),
    matched as (
      select g.* from grouped g
      where v_query is null
        or lower(g.name) like v_like
        or lower(g.email) like v_like
        or (v_digits is not null
          and regexp_replace(coalesce(g.phone, ''), '\D', '', 'g') like '%' || v_digits || '%')
    )
    select m.patient_id, m.name, m.email, m.phone, m.completed_visits, m.seen,
      m.last_visit_at, m.last_visit_timezone, m.next_visit_at,
      m.next_visit_timezone, (count(*) over ())::integer
    from matched m
    order by lower(m.name), m.patient_id
    offset (v_page - 1) * v_size
    limit v_size;
end;
$$;

revoke execute on function public.get_doctor_patients(text, integer, integer) from public, anon;
grant execute on function public.get_doctor_patients(text, integer, integer) to authenticated;
