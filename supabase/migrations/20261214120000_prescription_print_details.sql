-- MedEase: what pharmacies expect on a printed prescription (FIX-19).
-- Safe to run more than once. Run after the current emails migration.
--
-- 1. Each prescription copies the treated person's age and gender, and their
--    weight when they're under 18, from their care_recipients row as it is
--    issued, so the printout reads the same later.
-- 2. Doctors upload a signature, checked by an admin. A new doctor's signature
--    is checked with their documents and approving them approves it; an
--    approved doctor's new signature waits in pending_signature_path for its
--    own check while the approved one keeps printing. Each prescription copies
--    the approved signature's path, so approved signature files are kept.

-- Doctors' signatures ------------------------------------------------------------------

alter table public.doctor_profiles
  add column if not exists signature_path text,
  add column if not exists pending_signature_path text,
  add column if not exists signature_submitted_at timestamptz,
  add column if not exists signature_note text
    check (char_length(signature_note) <= 500);

-- Prescriptions copy them when issued -------------------------------------------------

alter table public.prescriptions
  add column if not exists patient_age_months smallint
    check (patient_age_months between 0 and 1560),
  add column if not exists patient_gender text
    check (patient_gender in ('Male', 'Female', 'Other')),
  add column if not exists patient_weight_kg numeric(4, 1)
    check (patient_weight_kg between 0.5 and 500),
  add column if not exists doctor_signature_path text;

-- Runs after set_care_recipient (triggers fire in name order), which fills in
-- care_recipient_id.
create or replace function private.snapshot_prescription_print_details()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person public.care_recipients;
  v_months integer;
  v_today date := (now() at time zone new.timezone)::date;
begin
  select * into v_person from public.care_recipients
  where id = new.care_recipient_id;

  if v_person.date_of_birth is not null and v_person.date_of_birth <= v_today then
    select (extract(year from a) * 12 + extract(month from a))::integer
    into v_months
    from age(v_today, v_person.date_of_birth) as a;
  end if;

  new.patient_age_months := v_months;
  new.patient_gender := v_person.gender;
  -- Weight is for children's doses; an unknown age leaves it off.
  new.patient_weight_kg := case when v_months < 18 * 12 then v_person.weight_kg end;

  select signature_path into new.doctor_signature_path
  from public.doctor_profiles
  where id = new.doctor_id;

  return new;
end;
$$;

revoke execute on function private.snapshot_prescription_print_details() from public;

drop trigger if exists snapshot_print_details on public.prescriptions;
create trigger snapshot_print_details before insert on public.prescriptions
  for each row execute function private.snapshot_prescription_print_details();

-- Doctors send a signature ---------------------------------------------------------------
-- Returns the pending file it replaces, never checked or printed, for the app
-- to delete. Before approval it counts as a new submission, so an admin
-- looking at the old one has to reload.

create or replace function public.save_doctor_signature(p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doctor_id uuid := auth.uid();
  v_doctor public.doctor_profiles;
begin
  if v_doctor_id is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'doctor' then
    raise exception 'not_doctor';
  end if;

  select * into v_doctor
  from public.doctor_profiles
  where id = v_doctor_id
  for update;

  if not found then
    raise exception 'doctor_not_found';
  end if;
  if v_doctor.verification_status = 'rejected' then
    raise exception 'verification_closed';
  end if;

  -- The extensions are the ones documentRules stores a signature with.
  if p_path is null or p_path !~ (
    '^' || v_doctor_id::text || '/signature-[0-9a-f-]{36}\.(jpg|png|webp)$'
  ) then
    raise exception 'invalid_path';
  end if;

  delete from private.checked_uploads
  where bucket = 'doctor-documents'
    and path = p_path
    and owner_id = v_doctor_id;
  if not found then
    raise exception 'upload_not_checked';
  end if;

  update public.doctor_profiles
  set pending_signature_path = p_path,
      signature_submitted_at = clock_timestamp(),
      signature_note = null,
      verification_status = case
        when verification_status = 'needs_info' then 'pending'
        else verification_status
      end,
      verification_note = case
        when verification_status = 'needs_info' then null
        else verification_note
      end,
      submitted_at = case
        when verification_status in ('pending', 'needs_info') then clock_timestamp()
        else submitted_at
      end
  where id = v_doctor_id;

  perform private.write_audit('doctor.signature_submitted', 'doctor', v_doctor_id);

  return v_doctor.pending_signature_path;
end;
$$;

revoke execute on function public.save_doctor_signature(text) from public, anon;
grant execute on function public.save_doctor_signature(text) to authenticated;

-- Admins check an approved doctor's new signature ------------------------------------------
-- approved: it prints on prescriptions from now on. needs_info: it's dropped,
-- with a note to the doctor. Returns the doctor's email and the file to delete
-- (only ever a pending one: approved files stay for the prescriptions that
-- carry them).

create or replace function public.admin_review_signature(
  p_doctor_id uuid,
  p_decision text,
  p_submitted_at timestamptz,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doctor public.doctor_profiles;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 500), '');
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;

  if p_decision is null or p_decision not in ('approved', 'needs_info') then
    raise exception 'invalid_decision';
  end if;
  if p_decision = 'needs_info' and v_note is null then
    raise exception 'note_required';
  end if;

  select * into v_doctor
  from public.doctor_profiles
  where id = p_doctor_id
  for update;

  if not found then
    raise exception 'doctor_not_found';
  end if;
  -- Before approval the signature is checked with the documents.
  if v_doctor.verification_status <> 'approved' then
    raise exception 'doctor_not_approved';
  end if;
  if v_doctor.pending_signature_path is null then
    raise exception 'no_signature_pending';
  end if;
  if v_doctor.signature_submitted_at is distinct from p_submitted_at then
    raise exception 'details_changed';
  end if;

  update public.doctor_profiles
  set signature_path = case
        when p_decision = 'approved' then pending_signature_path
        else signature_path
      end,
      pending_signature_path = null,
      signature_note = case when p_decision = 'approved' then null else v_note end
  where id = p_doctor_id;

  perform private.write_audit(
    'doctor.signature_' || p_decision, 'doctor', p_doctor_id
  );

  return jsonb_build_object(
    'email', private.account_email(p_doctor_id),
    'discarded_path', case
      when p_decision = 'needs_info' then v_doctor.pending_signature_path
    end
  );
end;
$$;

revoke execute on function public.admin_review_signature(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.admin_review_signature(uuid, text, timestamptz, text) to authenticated;

-- Admins review doctors: approval needs a signature and approves it. ------------------------
-- Otherwise unchanged.

create or replace function public.admin_review_doctor(
  p_doctor_id uuid,
  p_decision text,
  p_submitted_at timestamptz,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doctor public.doctor_profiles;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 500), '');
  v_email text;
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;

  if p_decision is null or p_decision not in ('approved', 'needs_info', 'rejected') then
    raise exception 'invalid_decision';
  end if;
  if p_decision <> 'approved' and v_note is null then
    raise exception 'note_required';
  end if;

  select * into v_doctor
  from public.doctor_profiles
  where id = p_doctor_id
  for update;

  if not found then
    raise exception 'doctor_not_found';
  end if;
  if v_doctor.verification_status not in ('pending', 'needs_info') then
    raise exception 'already_reviewed';
  end if;
  if v_doctor.submitted_at is distinct from p_submitted_at then
    raise exception 'details_changed';
  end if;

  if p_decision = 'approved' then
    if not private.has_confirmed_email(p_doctor_id) then
      raise exception 'email_not_confirmed';
    end if;
    if v_doctor.photo_path is null
      or v_doctor.license_document_path is null
      or v_doctor.degree_path is null
      or coalesce(v_doctor.pending_signature_path, v_doctor.signature_path) is null then
      raise exception 'documents_missing';
    end if;
  end if;

  update public.doctor_profiles
  set verification_status = p_decision,
      verification_note = case when p_decision = 'approved' then null else v_note end,
      verified_at = case when p_decision = 'approved' then now() end,
      verified_by = case when p_decision = 'approved' then auth.uid() end,
      signature_path = case
        when p_decision = 'approved' then coalesce(pending_signature_path, signature_path)
        else signature_path
      end,
      pending_signature_path = case
        when p_decision = 'approved' then null
        else pending_signature_path
      end,
      signature_note = case when p_decision = 'approved' then null else signature_note end
  where id = p_doctor_id;

  perform private.write_audit('doctor.' || p_decision, 'doctor', p_doctor_id);

  select u.email into v_email from auth.users u where u.id = p_doctor_id;
  return v_email;
end;
$$;

revoke execute on function public.admin_review_doctor(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.admin_review_doctor(uuid, text, timestamptz, text) to authenticated;

-- The admin's list and review page show the signature too. ---------------------------------
-- Approved doctors with a signature to check come up with the pending ones.

drop function if exists public.admin_doctor_reviews(uuid);

create function public.admin_doctor_reviews(p_doctor_id uuid default null)
returns table (
  id uuid,
  first_name text,
  last_name text,
  email text,
  email_confirmed boolean,
  phone text,
  age smallint,
  gender text,
  specialization text,
  license_number text,
  clinic_address text,
  city text,
  photo_path text,
  license_document_path text,
  degree_path text,
  signature_path text,
  pending_signature_path text,
  signature_submitted_at timestamptz,
  signature_note text,
  verification_status text,
  verification_note text,
  submitted_at timestamptz,
  verified_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;

  return query
  select
    d.id,
    d.first_name,
    d.last_name,
    u.email::text,
    u.email_confirmed_at is not null,
    d.phone,
    d.age,
    d.gender,
    d.specialization,
    d.license_number,
    d.clinic_address,
    d.city,
    d.photo_path,
    d.license_document_path,
    d.degree_path,
    d.signature_path,
    d.pending_signature_path,
    d.signature_submitted_at,
    d.signature_note,
    d.verification_status,
    d.verification_note,
    d.submitted_at,
    d.verified_at,
    d.created_at
  from public.doctor_profiles d
  join auth.users u on u.id = d.id
  where p_doctor_id is null or d.id = p_doctor_id
  order by
    d.verification_status = 'pending'
      or (d.verification_status = 'approved' and d.pending_signature_path is not null) desc,
    d.created_at;
end;
$$;

revoke execute on function public.admin_doctor_reviews(uuid) from public, anon;
grant execute on function public.admin_doctor_reviews(uuid) to authenticated;
