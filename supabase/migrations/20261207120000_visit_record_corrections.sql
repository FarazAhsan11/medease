-- MedEase: correcting a visit's record (FIX-13, FIX-14)
--
-- FIX-13: a doctor can change a completed or no-show mark for 24 hours after
-- first setting it. A no-show is still refused while the visit has an active
-- prescription, lab order, certificate or a visit summary. Every mark and
-- change goes in the audit log.
--
-- FIX-14: private notes keep every saved version. appointment_notes holds the
-- current text for cheap reads; appointment_note_entries is the append-only
-- history: each saved version, and addenda. The note can be edited until 14 days
-- after the visit starts (the prescription window); after that only addenda,
-- which can't be changed either. Design: docs/visit-records.md.

-- Outcome corrections (FIX-13) -------------------------------------------------------

alter table public.appointments
  add column if not exists outcome_set_at timestamptz;

-- Best guess for marks made before this column existed. The set_updated_at
-- trigger also moves updated_at on these rows; nothing reads it for appointments.
update public.appointments
set outcome_set_at = updated_at
where status in ('completed', 'no_show') and outcome_set_at is null;

-- Stamped when a visit first gets an outcome, and kept through corrections, so
-- the 24 hours run from the first mark. Only these functions write appointments.
create or replace function private.stamp_outcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status not in ('completed', 'no_show') then
    new.outcome_set_at := null;
  elsif tg_op = 'INSERT' or old.status not in ('completed', 'no_show') then
    new.outcome_set_at := now();
  else
    new.outcome_set_at := old.outcome_set_at;
  end if;
  return new;
end;
$$;

revoke execute on function private.stamp_outcome() from public;

drop trigger if exists stamp_outcome on public.appointments;
create trigger stamp_outcome
  before insert or update of status on public.appointments
  for each row execute function private.stamp_outcome();

-- Replaces set_appointment_outcome from the document verification migration.
-- Setting the outcome a visit already has changes nothing and logs nothing.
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
  if v_row.status = p_status then
    return;
  end if;
  if v_row.status = 'cancelled' then
    raise exception 'not_open';
  end if;
  if v_row.status = 'booked' and v_row.starts_at > now() then
    raise exception 'not_started';
  end if;
  if v_row.status <> 'booked'
    and now() > v_row.outcome_set_at + interval '24 hours' then
    raise exception 'outcome_locked';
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
  if p_status = 'no_show' and exists (
    select 1 from public.visit_summaries where appointment_id = v_row.id
  ) then
    raise exception 'has_visit_summary';
  end if;

  update public.appointments set status = p_status where id = v_row.id;

  perform private.write_audit(
    case when v_row.status = 'booked'
      then 'appointment.outcome_set'
      else 'appointment.outcome_changed'
    end,
    'appointment',
    v_row.id,
    jsonb_build_object('from', v_row.status, 'to', p_status)
  );
end;
$$;

revoke execute on function public.set_appointment_outcome(uuid, text) from public, anon;
grant execute on function public.set_appointment_outcome(uuid, text) to authenticated;

-- Note history (FIX-14) --------------------------------------------------------------

alter table public.appointment_notes
  add column if not exists version_count integer not null default 1
    check (version_count >= 1);

create table if not exists public.appointment_note_entries (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  doctor_id uuid not null references public.doctor_profiles (id) on delete cascade,
  kind text not null check (kind in ('version', 'addendum')),
  body text not null,
  created_at timestamptz not null default now(),
  constraint appointment_note_entries_body_check check (
    (kind = 'version' and char_length(body) <= 5000)
    or (kind = 'addendum' and char_length(body) between 1 and 2000)
  )
);

create index if not exists appointment_note_entries_appointment_idx
  on public.appointment_note_entries (appointment_id, created_at);
-- Addenda for a list of visits, without reading every version.
create index if not exists appointment_note_entries_addenda_idx
  on public.appointment_note_entries (appointment_id, created_at)
  where kind = 'addendum';

-- Notes saved before this migration become their first version.
insert into public.appointment_note_entries (appointment_id, doctor_id, kind, body, created_at)
select n.appointment_id, n.doctor_id, 'version', n.notes, n.updated_at
from public.appointment_notes n
where n.notes <> ''
  and not exists (
    select 1 from public.appointment_note_entries e
    where e.appointment_id = n.appointment_id
  );

-- Read only, and append only: every write goes through the functions below.
alter table public.appointment_note_entries enable row level security;
revoke all on public.appointment_note_entries from anon, authenticated, service_role;
grant select on public.appointment_note_entries to authenticated;

drop policy if exists "Doctors read the history of their notes" on public.appointment_note_entries;
create policy "Doctors read the history of their notes" on public.appointment_note_entries
  for select to authenticated
  using ((select auth.uid()) = doctor_id);

drop policy if exists "Clinical data needs a second factor" on public.appointment_note_entries;
create policy "Clinical data needs a second factor" on public.appointment_note_entries
  as restrictive
  for all to authenticated
  using ((select private.second_factor_ok()))
  with check ((select private.second_factor_ok()));

drop trigger if exists require_second_factor on public.appointment_note_entries;
create trigger require_second_factor
  before insert or update or delete on public.appointment_note_entries
  for each statement execute function private.require_second_factor();

-- The current note is read only too now.
revoke insert, update, delete on public.appointment_notes from authenticated;

drop policy if exists "Doctors manage notes on their appointments" on public.appointment_notes;
drop policy if exists "Doctors read notes on their appointments" on public.appointment_notes;
create policy "Doctors read notes on their appointments" on public.appointment_notes
  for select to authenticated
  using ((select auth.uid()) = doctor_id);

-- Saving the note ---------------------------------------------------------------------
-- Allowed before the visit (to prepare) and until 14 days after it starts, as
-- long as it wasn't cancelled. Saving the same text again adds no version.

create or replace function public.save_appointment_notes(
  p_appointment_id uuid,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_appointment public.appointments;
  v_notes text := btrim(coalesce(p_notes, ''), E' \t\r\n');
  v_current text;
begin
  if v_uid is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'doctor' then
    raise exception 'not_doctor';
  end if;
  if char_length(v_notes) > 5000 then
    raise exception 'invalid_notes';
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
  if now() > v_appointment.starts_at + interval '14 days' then
    raise exception 'notes_locked';
  end if;

  select notes into v_current from public.appointment_notes
  where appointment_id = v_appointment.id;
  if coalesce(v_current, '') = v_notes then
    return;
  end if;

  insert into public.appointment_notes (appointment_id, doctor_id, notes)
  values (v_appointment.id, v_uid, v_notes)
  on conflict (appointment_id) do update
    set notes = excluded.notes,
        version_count = public.appointment_notes.version_count + 1;

  insert into public.appointment_note_entries (appointment_id, doctor_id, kind, body)
  values (v_appointment.id, v_uid, 'version', v_notes);

  perform private.write_audit('appointment_note.saved', 'appointment', v_appointment.id);
end;
$$;

revoke execute on function public.save_appointment_notes(uuid, text) from public, anon;
grant execute on function public.save_appointment_notes(uuid, text) to authenticated;

-- Adding an addendum ------------------------------------------------------------------
-- Only once the note is locked: until then the doctor edits the note itself.

create or replace function public.add_appointment_note_addendum(
  p_appointment_id uuid,
  p_body text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_appointment public.appointments;
  v_body text := btrim(coalesce(p_body, ''), E' \t\r\n');
begin
  if v_uid is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'doctor' then
    raise exception 'not_doctor';
  end if;
  if char_length(v_body) not between 1 and 2000 then
    raise exception 'invalid_addendum';
  end if;

  select * into v_appointment from public.appointments
  where id = p_appointment_id and doctor_id = v_uid
  for update;

  if not found then
    raise exception 'appointment_not_found';
  end if;
  if v_appointment.status = 'cancelled' then
    raise exception 'appointment_cancelled';
  end if;
  if now() <= v_appointment.starts_at + interval '14 days' then
    raise exception 'notes_still_open';
  end if;

  insert into public.appointment_note_entries (appointment_id, doctor_id, kind, body)
  values (v_appointment.id, v_uid, 'addendum', v_body);

  perform private.write_audit('appointment_note.addendum', 'appointment', v_appointment.id);
end;
$$;

revoke execute on function public.add_appointment_note_addendum(uuid, text) from public, anon;
grant execute on function public.add_appointment_note_addendum(uuid, text) to authenticated;
