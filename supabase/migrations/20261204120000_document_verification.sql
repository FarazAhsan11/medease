-- MedEase: verification codes on prescriptions (RX-03) and medical certificates
-- (RX-05). Safe to run more than once. Design: docs/prescriptions.md.
--
-- Every prescription version and certificate carries a random code, printed with
-- a QR code that links to /verify/<code>. Anyone holding the paper (a pharmacy,
-- an employer) can check it there: the page shows whether it's still valid and
-- the least that proves it, never the full name, a diagnosis or a remark. The QR
-- holds only the link; the answer always comes from the database.

-- Codes ----------------------------------------------------------------------------
-- 12 characters of Crockford base32 (no I, L, O or U), 60 random bits, shown as
-- XXXX-XXXX-XXXX. Bytes 0-5 and 8-13 of a v4 UUID are random apart from the top
-- two bits of byte 8, and the low five bits of each are what we use.

create or replace function private.new_verification_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea := uuid_send(gen_random_uuid());
  v_code text := '';
  v_index int;
begin
  foreach v_index in array array[0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13] loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, v_index) & 31) + 1, 1);
  end loop;
  return v_code;
end;
$$;

revoke execute on function private.new_verification_code() from public;
-- Column defaults run as whoever inserts; seeds insert with the secret key.
grant execute on function private.new_verification_code() to service_role;

-- What someone typed or scanned, as stored: dashes and spaces dropped, and the
-- letters people mistake for digits read as those digits. Null if it can't be a
-- code. Keep in step with normalizeVerificationCode in the app.
create or replace function private.normalize_verification_code(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when v.code ~ '^[0-9A-HJKMNP-TV-Z]{12}$' then v.code end
  from (
    select translate(upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g')), 'ILO', '110') as code
  ) v;
$$;

revoke execute on function private.normalize_verification_code(text) from public;

-- "Ayesha Khan" -> "A. K.": up to three initials, enough to match the paper.
create or replace function private.initials(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(string_agg(upper(left(w.word, 1)) || '.', ' ' order by w.n), '')
  from regexp_split_to_table(btrim(coalesce(p_name, '')), '\s+') with ordinality as w(word, n)
  where w.word <> '' and w.n <= 3;
$$;

revoke execute on function private.initials(text) from public;

-- Prescriptions get one per version ------------------------------------------------

alter table public.prescriptions add column if not exists verification_code text;

-- A backfill isn't an edit, so updated_at keeps its real value.
alter table public.prescriptions disable trigger set_updated_at;
update public.prescriptions
set verification_code = private.new_verification_code()
where verification_code is null;
alter table public.prescriptions enable trigger set_updated_at;

alter table public.prescriptions
  alter column verification_code set default private.new_verification_code(),
  alter column verification_code set not null;
alter table public.prescriptions
  drop constraint if exists prescriptions_verification_code_check;
alter table public.prescriptions
  add constraint prescriptions_verification_code_check
    check (verification_code ~ '^[0-9A-HJKMNP-TV-Z]{12}$');
create unique index if not exists prescriptions_verification_code_key
  on public.prescriptions (verification_code);

-- Medical certificates (RX-05) -----------------------------------------------------
-- Sick leave: unfit for work or school from starts_on to ends_on. Fitness: fit
-- to resume from starts_on. Issued only for a visit that happened (the visit is
-- the assessment), in the same window as a prescription. Never edited: a
-- mistake is cancelled with a reason and a new one issued.

create table if not exists public.medical_certificates (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  doctor_id uuid not null references public.doctor_profiles (id) on delete cascade,
  patient_id uuid not null references auth.users (id) on delete cascade,
  care_recipient_id uuid not null,
  kind text not null check (kind in ('sick_leave', 'fitness')),
  assessed_on date not null,
  starts_on date not null,
  ends_on date,
  remark text check (char_length(remark) between 1 and 300),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  -- Snapshots taken when issued, so the certificate reads the same later.
  doctor_name text not null,
  doctor_specialization text not null,
  doctor_license text not null,
  clinic_address text not null,
  patient_name text not null,
  care_recipient_name text not null,
  care_recipient_relation text not null
    check (care_recipient_relation in ('self', 'child', 'parent', 'spouse', 'sibling', 'other')),
  timezone text not null,
  verification_code text not null default private.new_verification_code()
    check (verification_code ~ '^[0-9A-HJKMNP-TV-Z]{12}$'),
  issued_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancellation_reason text check (char_length(cancellation_reason) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint medical_certificates_dates check (
    case kind
      when 'sick_leave' then ends_on between starts_on and starts_on + 13
      else ends_on is null
    end
  ),
  constraint medical_certificates_cancelled check (
    (status = 'cancelled') = (cancelled_at is not null and cancellation_reason is not null)
  ),
  constraint medical_certificates_care_recipient_fkey
    foreign key (care_recipient_id, patient_id)
    references public.care_recipients (id, account_id)
    deferrable initially deferred
);

create unique index if not exists medical_certificates_one_active_per_appointment
  on public.medical_certificates (appointment_id) where status = 'active';
create unique index if not exists medical_certificates_verification_code_key
  on public.medical_certificates (verification_code);
create index if not exists medical_certificates_appointment_idx
  on public.medical_certificates (appointment_id, issued_at desc);
create index if not exists medical_certificates_patient_idx
  on public.medical_certificates (patient_id, issued_at desc);
create index if not exists medical_certificates_doctor_idx
  on public.medical_certificates (doctor_id, issued_at desc);
create index if not exists medical_certificates_care_recipient_idx
  on public.medical_certificates (care_recipient_id, issued_at desc);

drop trigger if exists set_updated_at on public.medical_certificates;
create trigger set_updated_at before update on public.medical_certificates
  for each row execute function public.set_updated_at();

-- Read only: every write goes through the functions below.
alter table public.medical_certificates enable row level security;
revoke all on public.medical_certificates from anon, authenticated;
grant select on public.medical_certificates to authenticated;
grant all on public.medical_certificates to service_role;

drop policy if exists "Patients and doctors read their certificates" on public.medical_certificates;
create policy "Patients and doctors read their certificates" on public.medical_certificates
  for select to authenticated
  using ((select auth.uid()) in (patient_id, doctor_id));

drop policy if exists "Clinical data needs a second factor" on public.medical_certificates;
create policy "Clinical data needs a second factor" on public.medical_certificates
  as restrictive
  for all to authenticated
  using ((select private.second_factor_ok()))
  with check ((select private.second_factor_ok()));

drop trigger if exists require_second_factor on public.medical_certificates;
create trigger require_second_factor
  before insert or update or delete on public.medical_certificates
  for each statement execute function private.require_second_factor();

-- Issuing ----------------------------------------------------------------------------
-- Dates are days in the clinic's timezone. Sick leave starts at most 3 days
-- before the visit (backdating only as far as the assessment supports) and
-- lasts at most 14 days; a longer illness needs a review and a new
-- certificate. Fitness to resume starts between the visit and 14 days after.
-- Keep in step with src/features/certificates/lib/certificates.ts.

create or replace function public.issue_medical_certificate(
  p_appointment_id uuid,
  p_kind text,
  p_starts_on date,
  p_ends_on date default null,
  p_remark text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_appointment public.appointments;
  v_doctor public.doctor_profiles;
  v_visit_day date;
  v_remark text := nullif(btrim(p_remark), '');
  v_id uuid;
begin
  if v_uid is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'doctor' then
    raise exception 'not_doctor';
  end if;

  -- Locking the appointment makes concurrent issues for it take turns.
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
    raise exception 'certificate_not_started';
  end if;
  if now() > v_appointment.starts_at + interval '14 days' then
    raise exception 'certificate_window_closed';
  end if;

  v_visit_day := (v_appointment.starts_at at time zone v_appointment.timezone)::date;
  if p_kind is null or p_starts_on is null
    or char_length(v_remark) > 300
    or p_kind not in ('sick_leave', 'fitness')
    or (p_kind = 'sick_leave' and not coalesce(
      p_starts_on between v_visit_day - 3 and v_visit_day
      and p_ends_on between p_starts_on and p_starts_on + 13, false
    ))
    or (p_kind = 'fitness' and not (
      p_starts_on between v_visit_day and v_visit_day + 14
      and p_ends_on is null
    )) then
    raise exception 'invalid_certificate';
  end if;

  if exists (
    select 1 from public.medical_certificates
    where appointment_id = v_appointment.id and status = 'active'
  ) then
    raise exception 'certificate_exists';
  end if;

  select * into v_doctor from public.doctor_profiles where id = v_uid;

  insert into public.medical_certificates (
    appointment_id, doctor_id, patient_id, care_recipient_id, kind,
    assessed_on, starts_on, ends_on, remark,
    doctor_name, doctor_specialization, doctor_license, clinic_address,
    patient_name, care_recipient_name, care_recipient_relation, timezone
  ) values (
    v_appointment.id, v_uid, v_appointment.patient_id, v_appointment.care_recipient_id,
    p_kind, v_visit_day, p_starts_on, p_ends_on, v_remark,
    'Dr. ' || v_doctor.first_name || ' ' || v_doctor.last_name,
    v_doctor.specialization, v_doctor.license_number, v_doctor.clinic_address,
    v_appointment.patient_name, v_appointment.care_recipient_name,
    v_appointment.care_recipient_relation, v_appointment.timezone
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.issue_medical_certificate(uuid, text, date, date, text) from public, anon;
grant execute on function public.issue_medical_certificate(uuid, text, date, date, text) to authenticated;

-- Cancelling (the issuing doctor, any time, with a reason for the patient) -----------

create or replace function public.cancel_medical_certificate(
  p_certificate_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.medical_certificates;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 500), '');
begin
  select * into v_row from public.medical_certificates
  where id = p_certificate_id and doctor_id = auth.uid()
  for update;

  if not found then
    raise exception 'certificate_not_found';
  end if;
  if v_row.status <> 'active' then
    raise exception 'certificate_not_active';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;

  update public.medical_certificates
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = v_reason
  where id = v_row.id;
end;
$$;

revoke execute on function public.cancel_medical_certificate(uuid, text) from public, anon;
grant execute on function public.cancel_medical_certificate(uuid, text) to authenticated;

-- Telling the patient, and the audit trail -------------------------------------------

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
    'medical_certificate_issued', 'medical_certificate_cancelled'
  ));

create or replace function private.after_medical_certificate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.notify(
      new.patient_id, 'medical_certificate_issued', '/patient/certificates/' || new.id
    );
    perform private.write_audit('medical_certificate.issued', 'medical_certificate', new.id);
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    perform private.notify(
      new.patient_id, 'medical_certificate_cancelled', '/patient/certificates/' || new.id
    );
    perform private.write_audit('medical_certificate.cancelled', 'medical_certificate', new.id);
  end if;
  return null;
end;
$$;

revoke execute on function private.after_medical_certificate() from public;

drop trigger if exists after_medical_certificate on public.medical_certificates;
create trigger after_medical_certificate
  after insert or update of status on public.medical_certificates
  for each row execute function private.after_medical_certificate();

-- Checking a code (the public /verify page) ------------------------------------------
-- Only the server calls this, with the secret key, after its per-address rate
-- limit, so the limit can't be skipped by calling the API directly. A code has
-- 60 random bits, so guessing one isn't practical even without it. The answer
-- holds no full name, diagnosis, advice, dosing, remark or cancellation reason.

create or replace function public.verify_document(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := private.normalize_verification_code(p_code);
  v_result jsonb;
begin
  if v_code is null then
    return null;
  end if;

  select jsonb_build_object(
    'kind', 'prescription',
    'status', p.status,
    'issued_at', p.issued_at,
    'cancelled_at', p.cancelled_at,
    'timezone', p.timezone,
    'doctor_name', p.doctor_name,
    'doctor_specialization', p.doctor_specialization,
    'doctor_license', p.doctor_license,
    'patient_initials', private.initials(p.care_recipient_name),
    'medicines', coalesce((
      select jsonb_agg(
        jsonb_build_object('medicine', i.medicine, 'strength', i.strength, 'form', i.form)
        order by i.sort_order
      )
      from public.prescription_items i where i.prescription_id = p.id
    ), '[]'::jsonb)
  ) into v_result
  from public.prescriptions p
  where p.verification_code = v_code;

  if v_result is not null then
    return v_result;
  end if;

  select jsonb_build_object(
    'kind', 'certificate',
    'status', c.status,
    'issued_at', c.issued_at,
    'cancelled_at', c.cancelled_at,
    'timezone', c.timezone,
    'doctor_name', c.doctor_name,
    'doctor_specialization', c.doctor_specialization,
    'doctor_license', c.doctor_license,
    'patient_initials', private.initials(c.care_recipient_name),
    'certificate_kind', c.kind,
    'assessed_on', c.assessed_on,
    'starts_on', c.starts_on,
    'ends_on', c.ends_on
  ) into v_result
  from public.medical_certificates c
  where c.verification_code = v_code;

  return v_result;
end;
$$;

revoke execute on function public.verify_document(text) from public, anon, authenticated;
grant execute on function public.verify_document(text) to service_role;

-- A visit with a certificate happened ------------------------------------------------
-- Replaces set_appointment_outcome from the lab orders migration: no-show is
-- refused while an active certificate exists, as for a prescription.

create or replace function public.set_appointment_outcome(
  p_appointment_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.appointments;
begin
  if p_status not in ('completed', 'no_show') then
    raise exception 'invalid_status';
  end if;

  select * into v_row from public.appointments
  where id = p_appointment_id and doctor_id = auth.uid()
  for update;

  if not found then
    raise exception 'appointment_not_found';
  end if;
  if v_row.status <> 'booked' then
    raise exception 'not_open';
  end if;
  if v_row.starts_at > now() then
    raise exception 'not_started';
  end if;
  if p_status = 'no_show' and exists (
    select 1 from public.prescriptions
    where appointment_id = v_row.id and status = 'active'
  ) then
    raise exception 'has_prescription';
  end if;
  if p_status = 'no_show' and exists (
    select 1 from public.lab_orders
    where appointment_id = v_row.id and status = 'active'
  ) then
    raise exception 'has_lab_order';
  end if;
  if p_status = 'no_show' and exists (
    select 1 from public.medical_certificates
    where appointment_id = v_row.id and status = 'active'
  ) then
    raise exception 'has_certificate';
  end if;

  update public.appointments set status = p_status where id = v_row.id;
end;
$$;

revoke execute on function public.set_appointment_outcome(uuid, text) from public, anon;
grant execute on function public.set_appointment_outcome(uuid, text) to authenticated;

-- A family member with a certificate stays, like one with visits ----------------------
-- Replaces delete_family_member from the lab bookings migration.

create or replace function public.delete_family_member(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'patient' then
    raise exception 'not_patient';
  end if;

  if not exists (
    select 1 from public.care_recipients
    where id = p_id and account_id = v_uid and relation <> 'self'
  ) then
    raise exception 'family_member_not_found';
  end if;

  if exists (select 1 from public.appointments where care_recipient_id = p_id)
    or exists (select 1 from public.prescriptions where care_recipient_id = p_id)
    or exists (select 1 from public.visit_summaries where care_recipient_id = p_id)
    or exists (select 1 from public.medical_certificates where care_recipient_id = p_id)
    or exists (select 1 from public.patient_documents where care_recipient_id = p_id)
    or exists (select 1 from public.lab_bookings where care_recipient_id = p_id) then
    raise exception 'family_member_has_records';
  end if;

  delete from public.care_recipients where id = p_id and account_id = v_uid;
end;
$$;

revoke execute on function public.delete_family_member(uuid) from public, anon;
grant execute on function public.delete_family_member(uuid) to authenticated;
