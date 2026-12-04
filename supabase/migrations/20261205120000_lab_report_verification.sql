-- MedEase: verification codes on lab reports (LAB-12). Safe to run more than
-- once. Design: docs/lab-reports.md ("Verification code (LAB-12)").
--
-- Every report version carries a random code from the moment it's uploaded, so
-- the sign-off can stamp it, with a QR code linking to /verify/<code>, on the
-- copy the patient gets. Anyone holding the paper (a doctor, an employer, an
-- embassy) can check there that the lab released it and whether a correction
-- has replaced it. Codes, normalising and initials are shared with RX-03
-- (20261204120000_document_verification.sql).

alter table public.lab_reports add column if not exists verification_code text;

-- Reports from before this get a code too, though their files don't print it:
-- a later correction prints its own.
update public.lab_reports
set verification_code = private.new_verification_code()
where verification_code is null;

alter table public.lab_reports
  alter column verification_code set default private.new_verification_code(),
  alter column verification_code set not null;
alter table public.lab_reports
  drop constraint if exists lab_reports_verification_code_check;
alter table public.lab_reports
  add constraint lab_reports_verification_code_check
    check (verification_code ~ '^[0-9A-HJKMNP-TV-Z]{12}$');
create unique index if not exists lab_reports_verification_code_key
  on public.lab_reports (verification_code);

-- The code joins the column grant: the signer reads it to stamp it, and the
-- patient may read what's printed on their own report. reviewed_at,
-- signed_off_by, returned_by and original_storage_path stay out.
revoke select on public.lab_reports from authenticated;
grant select (
  id, booking_id, lab_id, patient_id, care_recipient_id, version, storage_path,
  uploaded_by, created_at, replaced_at, ordering_doctor_id, released_at,
  signer_name, signer_title, returned_at, return_note, corrects_report_id,
  correction_reason, verification_code
) on public.lab_reports to authenticated;

-- Checking a code (the public /verify page) ------------------------------------------
-- As before, only the server calls this with the secret key after its
-- per-address limit. A lab report answers only once released: a pending or
-- returned upload was never given to anyone. The answer holds the lab, the
-- signer, the patient's initials and the names of the tests booked, never a
-- result, the full name or the correction reason.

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

  if v_result is not null then
    return v_result;
  end if;

  select jsonb_build_object(
    'kind', 'lab_report',
    'status', case when r.replaced_at is null then 'active' else 'replaced' end,
    'issued_at', r.released_at,
    'cancelled_at', null,
    'timezone', b.timezone,
    'lab_name', l.lab_name,
    'signer_name', r.signer_name,
    'signer_title', r.signer_title,
    'is_correction', r.corrects_report_id is not null,
    'patient_initials', private.initials(b.care_recipient_name),
    'tests', coalesce((
      select jsonb_agg(i.name order by i.created_at, i.id)
      from public.lab_booking_items i where i.booking_id = b.id
    ), '[]'::jsonb)
  ) into v_result
  from public.lab_reports r
  join public.lab_bookings b on b.id = r.booking_id
  join public.lab_profiles l on l.id = r.lab_id
  where r.verification_code = v_code
    and r.released_at is not null;

  return v_result;
end;
$$;

revoke execute on function public.verify_document(text) from public, anon, authenticated;
grant execute on function public.verify_document(text) to service_role;
