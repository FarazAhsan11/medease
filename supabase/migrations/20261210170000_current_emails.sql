-- Emails go to the current address (FIX-11) ------------------------------------------
-- appointments.patient_email is copied at booking. After an email change it's
-- the old address, so it stays as history and no email is sent to it: every
-- sender below reads the account's address when it sends.

create or replace function private.account_email(p_user_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select u.email::text from auth.users u where u.id = p_user_id;
$$;

revoke execute on function private.account_email(uuid) from public, anon, authenticated;

comment on column public.appointments.patient_email is
  'The address at booking, kept as history. Emails use private.account_email (FIX-11).';

-- Cancelling: also returns the patient's current address, for the email when the
-- doctor cancels. Otherwise unchanged.
create or replace function public.cancel_appointment(
  p_appointment_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.appointments;
  v_doctor_email text;
  v_patient_email text;
begin
  select * into v_row from public.appointments
  where id = p_appointment_id
  for update;

  if not found or v_uid is null or v_uid not in (v_row.patient_id, v_row.doctor_id) then
    raise exception 'appointment_not_found';
  end if;
  if v_row.status <> 'booked' then
    raise exception 'not_cancellable';
  end if;
  if v_row.starts_at <= now() then
    raise exception 'already_started';
  end if;

  update public.appointments
  set status = 'cancelled',
      cancelled_by = case when v_uid = v_row.doctor_id then 'doctor' else 'patient' end,
      cancellation_reason = nullif(left(trim(coalesce(p_reason, '')), 500), ''),
      cancelled_at = now()
  where id = v_row.id
  returning * into v_row;

  v_doctor_email := private.account_email(v_row.doctor_id);
  v_patient_email := private.account_email(v_row.patient_id);

  return to_jsonb(v_row) || jsonb_build_object(
    'doctor_email', v_doctor_email,
    'patient_account_email', v_patient_email
  );
end;
$$;

revoke execute on function public.cancel_appointment(uuid, text) from public, anon;
grant execute on function public.cancel_appointment(uuid, text) to authenticated;

-- Prescriptions: patient_email is now the current address. Otherwise unchanged.
create or replace function public.issue_prescription(
  p_appointment_id uuid,
  p_items jsonb,
  p_diagnosis text default null,
  p_advice text default null,
  p_replaces_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_appointment public.appointments;
  v_doctor public.doctor_profiles;
  v_current_id uuid;
  v_row public.prescriptions;
  v_constraint text;
begin
  if v_uid is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'doctor' then
    raise exception 'not_doctor';
  end if;

  -- Locking the appointment makes concurrent saves for it take turns.
  select * into v_appointment from public.appointments
  where id = p_appointment_id and doctor_id = v_uid
  for update;

  if not found then
    raise exception 'appointment_not_found';
  end if;
  if v_appointment.status = 'cancelled' then
    raise exception 'appointment_cancelled';
  end if;
  if v_appointment.status = 'no_show' then
    raise exception 'appointment_no_show';
  end if;
  if v_appointment.starts_at > now() then
    raise exception 'prescribe_not_started';
  end if;
  if now() > v_appointment.starts_at + interval '14 days' then
    raise exception 'prescribe_window_closed';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'invalid_prescription';
  end if;

  select id into v_current_id from public.prescriptions
  where appointment_id = v_appointment.id and status = 'active';

  if v_current_id is distinct from p_replaces_id then
    raise exception 'prescription_changed';
  end if;

  select * into v_doctor from public.doctor_profiles where id = v_uid;

  begin
    if v_current_id is not null then
      update public.prescriptions set status = 'replaced' where id = v_current_id;
    end if;

    insert into public.prescriptions (
      appointment_id, doctor_id, patient_id, diagnosis, advice,
      doctor_name, doctor_specialization, doctor_license, clinic_address,
      patient_name, timezone, replaces_id
    ) values (
      v_appointment.id, v_uid, v_appointment.patient_id,
      nullif(trim(coalesce(p_diagnosis, '')), ''),
      nullif(trim(coalesce(p_advice, '')), ''),
      'Dr. ' || v_doctor.first_name || ' ' || v_doctor.last_name,
      v_doctor.specialization, v_doctor.license_number, v_doctor.clinic_address,
      v_appointment.patient_name, v_appointment.timezone, v_current_id
    )
    returning * into v_row;

    insert into public.prescription_items (
      prescription_id, sort_order, medicine, strength, form, dose, frequency,
      dose_times, meal, duration_days, instructions
    )
    select
      v_row.id,
      item.ord::smallint,
      trim(item.value ->> 'medicine'),
      nullif(trim(coalesce(item.value ->> 'strength', '')), ''),
      item.value ->> 'form',
      trim(item.value ->> 'dose'),
      item.value ->> 'frequency',
      -- Keep only known times, once each, in day order.
      case when item.value ->> 'frequency' = 'as_needed' then '{}'::text[]
      else array(
        select t.name
        from unnest(array['morning', 'afternoon', 'night']) with ordinality as t(name, n)
        where jsonb_typeof(item.value -> 'dose_times') = 'array'
          and (item.value -> 'dose_times') ? t.name
        order by t.n
      ) end,
      coalesce(item.value ->> 'meal', 'any'),
      (item.value ->> 'duration_days')::smallint,
      nullif(trim(coalesce(item.value ->> 'instructions', '')), '')
    from jsonb_array_elements(p_items) with ordinality as item(value, ord);
  exception
    when check_violation or not_null_violation or invalid_text_representation
      or numeric_value_out_of_range then
      raise exception 'invalid_prescription';
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'prescriptions_one_active_per_appointment' then
        raise exception 'prescription_changed';
      end if;
      raise;
  end;

  return to_jsonb(v_row) || jsonb_build_object(
    'patient_email', private.account_email(v_appointment.patient_id),
    'replaced', v_current_id is not null
  );
end;
$$;

revoke execute on function public.issue_prescription(uuid, jsonb, text, text, uuid) from public, anon;
grant execute on function public.issue_prescription(uuid, jsonb, text, text, uuid) to authenticated;

create or replace function public.cancel_prescription(
  p_prescription_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.prescriptions;
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
  v_patient_email text;
begin
  select * into v_row from public.prescriptions
  where id = p_prescription_id and doctor_id = auth.uid()
  for update;

  if not found then
    raise exception 'prescription_not_found';
  end if;
  if v_row.status <> 'active' then
    raise exception 'prescription_not_active';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;

  update public.prescriptions
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = v_reason
  where id = v_row.id
  returning * into v_row;

  v_patient_email := private.account_email(v_row.patient_id);

  return to_jsonb(v_row) || jsonb_build_object('patient_email', v_patient_email);
end;
$$;

revoke execute on function public.cancel_prescription(uuid, text) from public, anon;
grant execute on function public.cancel_prescription(uuid, text) to authenticated;

-- Reminders: the current address, read in the same query. Otherwise unchanged.
create or replace function public.claim_appointment_reminders()
returns table (
  appointment_id uuid,
  kind text,
  patient_name text,
  patient_email text,
  starts_at timestamptz,
  timezone text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_due record;
  v_email boolean;
begin
  for v_due in
    select
      a.id, a.patient_id, a.patient_name, private.account_email(a.patient_id) as patient_email,
      a.starts_at, a.timezone,
      case when a.starts_at <= now() + interval '1 hour' then '1h' else '24h' end as due_kind
    from public.appointments a
    where a.status = 'booked'
      and a.starts_at > now()
      and a.starts_at <= now() + interval '24 hours'
      and a.created_at <= a.starts_at - case
        when a.starts_at <= now() + interval '1 hour' then interval '1 hour'
        else interval '24 hours'
      end
  loop
    v_email := private.wants_email(v_due.patient_id, 'appointment_reminders');

    insert into public.appointment_reminders (
      appointment_id, kind, attempts, last_attempt_at, email_skipped
    ) values (
      v_due.id,
      v_due.due_kind,
      1,
      case when v_email then now() end,
      not v_email
    )
    on conflict do nothing;

    if found then
      perform private.notify(v_due.patient_id, 'appointment_reminder', '/patient/appointments');

      if v_email then
        appointment_id := v_due.id;
        kind := v_due.due_kind;
        patient_name := v_due.patient_name;
        patient_email := v_due.patient_email;
        starts_at := v_due.starts_at;
        timezone := v_due.timezone;
        return next;
      end if;
    end if;
  end loop;

  return query
  update public.appointment_reminders r
  set attempts = r.attempts + 1, last_attempt_at = now()
  from public.appointments a
  where a.id = r.appointment_id
    and r.emailed_at is null
    and not r.email_skipped
    and r.attempts < 3
    and r.last_attempt_at <= now() - interval '10 minutes'
    and a.status = 'booked'
    and a.starts_at > now()
    and (r.kind = '1h' or a.starts_at > now() + interval '1 hour')
    and private.wants_email(a.patient_id, 'appointment_reminders')
  returning r.appointment_id, r.kind, a.patient_name,
    private.account_email(a.patient_id), a.starts_at, a.timezone;

  -- Section 6.2: notifications and the send log are kept 90 days.
  delete from public.notifications where created_at < now() - interval '90 days';
  delete from public.appointment_reminders where sent_at < now() - interval '90 days';
end;
$$;

revoke execute on function public.claim_appointment_reminders() from public, anon, authenticated;
grant execute on function public.claim_appointment_reminders() to service_role;
