-- One booking horizon (FIX-10) -----------------------------------------------------
-- Patients were shown 14 days of slots while book_appointment accepted 30. Each
-- doctor now has one horizon, stored here and read by both, so the app never
-- carries its own number. It becomes the doctor's setting in APT-15; until then
-- doctors can't change it (doctor_profiles has column-level update grants).

alter table public.doctor_profiles
  add column if not exists booking_horizon_days smallint not null default 14
  constraint doctor_profiles_booking_horizon_days_check
    check (booking_horizon_days between 1 and 60);

-- Same view, with the horizon added at the end for the booking page's wording.
create or replace view public.doctor_directory
with (security_invoker = false) as
select
  d.id,
  d.first_name,
  d.last_name,
  'Dr. ' || d.first_name || ' ' || d.last_name as full_name,
  d.gender,
  d.specialization,
  d.city,
  d.clinic_address,
  d.bio,
  d.experience_years,
  d.consultation_fee,
  d.slot_minutes,
  d.timezone,
  d.accepting_appointments,
  exists (
    select 1 from public.doctor_availability a where a.doctor_id = d.id
  ) as has_schedule,
  d.created_at,
  d.license_number,
  d.booking_horizon_days
from public.doctor_profiles d
where d.verification_status = 'approved'
  and private.has_confirmed_email(d.id);

grant select on public.doctor_directory to anon, authenticated;

-- Slots from today through the doctor's horizon. p_days can ask for fewer days,
-- never more; null means the whole horizon.
create or replace function public.get_doctor_slots(
  p_doctor_id uuid,
  p_days integer default null
)
returns table (starts_at timestamptz, ends_at timestamptz, is_booked boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with doctor as (
    select
      d.id,
      d.timezone,
      make_interval(mins => d.slot_minutes) as step,
      greatest(least(coalesce(p_days, d.booking_horizon_days), d.booking_horizon_days), 1) as day_count
    from public.doctor_directory d
    where d.id = p_doctor_id and d.accepting_appointments
  ),
  all_days as (
    select doctor.*, (now() at time zone doctor.timezone)::date + n as day
    from doctor, generate_series(0, doctor.day_count - 1) as n
  ),
  days as (
    select * from all_days d
    where not exists (
      select 1 from public.doctor_time_off t
      where t.doctor_id = d.id and d.day between t.starts_on and t.ends_on
    )
  ),
  slots as (
    select distinct (s.local_start at time zone days.timezone) as starts_at, days.step
    from days
    join public.doctor_availability a
      on a.doctor_id = days.id and a.weekday = extract(dow from days.day)
    cross join lateral generate_series(
      days.day + a.start_time,
      days.day + a.end_time - days.step,
      days.step
    ) as s(local_start)
  )
  select
    s.starts_at,
    s.starts_at + s.step,
    exists (
      select 1 from public.appointments ap
      where ap.doctor_id = p_doctor_id
        and ap.status <> 'cancelled'
        and ap.starts_at < s.starts_at + s.step
        and ap.ends_at > s.starts_at
    )
  from slots s
  where s.starts_at > now() + interval '30 minutes'
  order by s.starts_at;
$$;

revoke execute on function public.get_doctor_slots(uuid, integer) from public;
grant execute on function public.get_doctor_slots(uuid, integer) to anon, authenticated;

-- Unchanged except that it checks the slot against the doctor's horizon.
create or replace function public.book_appointment(
  p_doctor_id uuid,
  p_starts_at timestamptz,
  p_reason text default null,
  p_care_recipient_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid := auth.uid();
  v_recipient uuid;
  v_doctor public.doctor_profiles;
  v_slot record;
  v_patient_name text;
  v_patient_phone text;
  v_patient_email text;
  v_doctor_email text;
  v_constraint text;
  v_row public.appointments;
begin
  if v_patient_id is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'patient' then
    raise exception 'not_patient';
  end if;

  if p_care_recipient_id is null then
    v_recipient := private.self_care_recipient(v_patient_id);
  else
    select id into v_recipient from public.care_recipients
    where id = p_care_recipient_id and account_id = v_patient_id;
    if not found then
      raise exception 'invalid_care_recipient';
    end if;
  end if;

  -- Doctors who aren't listed can't be booked.
  if not exists (select 1 from public.doctor_directory where id = p_doctor_id) then
    raise exception 'doctor_not_found';
  end if;

  select * into v_doctor from public.doctor_profiles where id = p_doctor_id;
  if not v_doctor.accepting_appointments then
    raise exception 'not_accepting';
  end if;

  select * into v_slot
  -- The doctor's own booking horizon, the same days the patient was shown.
  from public.get_doctor_slots(p_doctor_id) s
  where s.starts_at = p_starts_at;
  if not found then
    raise exception 'slot_unavailable';
  end if;
  if v_slot.is_booked then
    raise exception 'slot_taken';
  end if;

  if exists (
    select 1 from public.appointments
    where care_recipient_id = v_recipient and doctor_id = p_doctor_id
      and status = 'booked' and starts_at > now()
  ) then
    raise exception 'already_booked_with_doctor';
  end if;

  if exists (
    select 1 from public.appointments
    where patient_id = v_patient_id and status <> 'cancelled'
      and starts_at < v_slot.ends_at and ends_at > p_starts_at
  ) then
    raise exception 'patient_time_conflict';
  end if;

  select trim(p.first_name || ' ' || p.last_name), p.phone
    into v_patient_name, v_patient_phone
  from public.patient_profiles p where p.id = v_patient_id;

  select u.email, coalesce(v_patient_name, u.raw_user_meta_data ->> 'full_name', u.email)
    into v_patient_email, v_patient_name
  from auth.users u where u.id = v_patient_id;

  select u.email into v_doctor_email from auth.users u where u.id = p_doctor_id;

  begin
    insert into public.appointments (
      doctor_id, patient_id, care_recipient_id, starts_at, ends_at, reason,
      doctor_name, doctor_specialization, consultation_fee, timezone,
      patient_name, patient_email, patient_phone
    ) values (
      p_doctor_id, v_patient_id, v_recipient, p_starts_at, v_slot.ends_at,
      nullif(left(trim(coalesce(p_reason, '')), 500), ''),
      'Dr. ' || v_doctor.first_name || ' ' || v_doctor.last_name,
      v_doctor.specialization, v_doctor.consultation_fee, v_doctor.timezone,
      v_patient_name, v_patient_email, v_patient_phone
    )
    returning * into v_row;
  exception when exclusion_violation then
    -- Someone else got there first between the checks above and the insert.
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'appointments_patient_no_overlap' then
      raise exception 'patient_time_conflict';
    end if;
    raise exception 'slot_taken';
  end;

  return to_jsonb(v_row) || jsonb_build_object('doctor_email', v_doctor_email);
end;
$$;

revoke execute on function public.book_appointment(uuid, timestamptz, text, uuid) from public, anon;
grant execute on function public.book_appointment(uuid, timestamptz, text, uuid) to authenticated;
