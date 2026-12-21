-- CALL-06 and DASH-02: who is waiting in a call, and "running late".
--
-- Whether a patient is in the call right now comes from Realtime Presence on
-- the call's own channel, which ends by itself when their tab closes or drops,
-- so the database never holds a "waiting" flag that could go stale. What the
-- database keeps is what has to outlast a page: that the doctor was told a
-- patient is waiting (once per appointment), and the doctor's "running late"
-- message, which the patient's call page shows when it opens.
-- Design: docs/call-waiting.md.

alter table public.appointments
  add column if not exists patient_waiting_at timestamptz,
  add column if not exists running_late_minutes smallint,
  add column if not exists running_late_at timestamptz;

alter table public.appointments drop constraint if exists appointments_running_late_check;
alter table public.appointments add constraint appointments_running_late_check
  check (
    (running_late_minutes is null and running_late_at is null)
    or (running_late_minutes in (5, 10, 15, 20, 30) and running_late_at is not null)
  );

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in (
    'appointment_booked', 'appointment_new', 'appointment_cancelled',
    'appointment_reminder', 'prescription_issued', 'prescription_updated',
    'prescription_cancelled', 'verification_approved',
    'verification_needs_info', 'verification_rejected',
    'visit_summary_ready', 'visit_summary_updated',
    'lab_booking_booked', 'lab_booking_new',
    'lab_booking_sample_collected', 'lab_booking_processing',
    'lab_booking_report_ready', 'lab_booking_recollection_needed',
    'lab_booking_cancelled', 'lab_booking_rescheduled',
    'lab_booking_refunded', 'lab_booking_payment_expired',
    'lab_order_issued', 'lab_order_updated', 'lab_order_cancelled',
    'lab_result_ready', 'lab_result_comment',
    'lab_booking_assigned', 'lab_booking_unassigned',
    'lab_report_to_sign', 'lab_report_returned',
    'lab_booking_report_corrected', 'lab_result_corrected',
    'medical_certificate_issued', 'medical_certificate_cancelled',
    'lab_accreditation_approved', 'lab_accreditation_rejected',
    'patient_waiting', 'doctor_running_late'
  ));

-- The patient has joined the call and the doctor isn't there yet. The first
-- time, the doctor gets a notice; later calls change nothing, so leaving and
-- rejoining can't flood the doctor. Returns when the doctor was told.
create or replace function public.notify_patient_waiting(p_appointment_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.patient_caller();
  v_appointment public.appointments%rowtype;
begin
  select * into v_appointment
  from public.appointments
  where id = p_appointment_id and patient_id = v_uid
  for update;

  if not found then
    raise exception 'not_found';
  end if;
  if not public.can_join_call('call:' || p_appointment_id::text) then
    raise exception 'call_not_open';
  end if;

  if v_appointment.patient_waiting_at is not null then
    return v_appointment.patient_waiting_at;
  end if;

  update public.appointments
  set patient_waiting_at = now()
  where id = p_appointment_id;

  insert into public.notifications (user_id, kind, href)
  values (v_appointment.doctor_id, 'patient_waiting', '/doctor');

  return now();
end;
$$;

revoke execute on function public.notify_patient_waiting(uuid) from public, anon;
grant execute on function public.notify_patient_waiting(uuid) to authenticated;

-- The doctor tells the patient they're running late, from half an hour before
-- the start until the call closes. Sending again replaces the message; the
-- patient's bell gets a notice at most once every 5 minutes, and an open call
-- page updates at once through the patient's own channel.
create or replace function public.send_running_late(
  p_appointment_id uuid,
  p_minutes integer
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.doctor_caller();
  v_appointment public.appointments%rowtype;
begin
  if p_minutes is null or p_minutes not in (5, 10, 15, 20, 30) then
    raise exception 'invalid_minutes';
  end if;

  select * into v_appointment
  from public.appointments
  where id = p_appointment_id and doctor_id = v_uid
  for update;

  if not found then
    raise exception 'not_found';
  end if;
  if v_appointment.status <> 'booked' then
    raise exception 'not_booked';
  end if;
  if now() < v_appointment.starts_at - interval '30 minutes'
    or now() >= public.call_closes_at(v_appointment.starts_at, v_appointment.ends_at) then
    raise exception 'not_now';
  end if;

  update public.appointments
  set running_late_minutes = p_minutes,
    running_late_at = now()
  where id = p_appointment_id;

  if v_appointment.running_late_at is null
    or v_appointment.running_late_at < now() - interval '5 minutes' then
    insert into public.notifications (user_id, kind, href)
    values (v_appointment.patient_id, 'doctor_running_late', '/patient/appointments');
  end if;

  perform private.announce(
    array[v_appointment.patient_id],
    'running_late',
    jsonb_build_object(
      'appointment_id', p_appointment_id,
      'minutes', p_minutes,
      'sent_at', now()
    )
  );

  return now();
end;
$$;

revoke execute on function public.send_running_late(uuid, integer) from public, anon;
grant execute on function public.send_running_late(uuid, integer) to authenticated;
