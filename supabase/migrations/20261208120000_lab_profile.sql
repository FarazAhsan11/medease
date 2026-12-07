-- MedEase: lab profile, branches, accreditations and going live (LAB-14). Safe
-- to run more than once.
--
-- A lab keeps its branches and collection centres with weekly opening hours,
-- and its accreditations, which show publicly once an admin has checked them.
-- A lab is listed once it has a listed branch with hours, and a lab visit is
-- booked at one branch on a day it opens. Design: docs/lab-profile.md.

-- Lab details ---------------------------------------------------------------------

alter table public.lab_profiles
  add column if not exists about text check (char_length(about) between 1 and 600);

-- Details change only through save_lab_details, which keeps the name the admin
-- checked against the licence.
revoke update on public.lab_profiles from authenticated;

-- Branches and collection centres --------------------------------------------------

create table if not exists public.lab_branches (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.lab_profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  kind text not null default 'branch' check (kind in ('branch', 'collection_centre')),
  street_address text not null check (char_length(street_address) between 1 and 160),
  area text not null check (char_length(area) between 1 and 80),
  city text not null check (city = any (private.cities())),
  phone text check (char_length(phone) between 7 and 20),
  -- Inside Pakistan, which also catches swapped values.
  latitude numeric(8, 6) check (latitude between 23 and 38),
  longitude numeric(9, 6) check (longitude between 60 and 78),
  listed boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((latitude is null) = (longitude is null)),
  -- Also serves the lab's list and every lookup by lab.
  unique (lab_id, name)
);

create table if not exists public.lab_branch_hours (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.lab_branches (id) on delete cascade,
  lab_id uuid not null references public.lab_profiles (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);

create index if not exists lab_branch_hours_branch_weekday_idx
  on public.lab_branch_hours (branch_id, weekday);
create index if not exists lab_branch_hours_lab_idx
  on public.lab_branch_hours (lab_id);

-- Accreditations ------------------------------------------------------------------------

create table if not exists public.lab_accreditations (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.lab_profiles (id) on delete cascade,
  body text not null check (body in ('pnac', 'cap', 'jci', 'other')),
  standard text not null check (char_length(standard) between 1 and 60),
  certificate_number text not null check (char_length(certificate_number) between 1 and 40),
  valid_until date not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text check (char_length(review_note) between 1 and 500),
  reviewed_at timestamptz,
  reviewed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lab_id, body, certificate_number)
);

-- The admin's queue: what's waiting, longest first (an edit sends it back).
create index if not exists lab_accreditations_pending_idx
  on public.lab_accreditations (updated_at)
  where status = 'pending';

-- Privileges: the lab reads its own rows; admins read accreditations; every
-- write goes through a function.

do $$
declare
  t text;
begin
  foreach t in array array['lab_branches', 'lab_accreditations'] loop
    execute format('drop trigger if exists set_updated_at on public.%I', t);
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function public.set_updated_at()',
      t
    );
  end loop;

  foreach t in array array['lab_branches', 'lab_branch_hours', 'lab_accreditations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "Labs read their profile" on public.%I', t);
    execute format(
      'create policy "Labs read their profile" on public.%I
         for select to authenticated
         using (lab_id = (select private.current_lab_id()))',
      t
    );
  end loop;
end;
$$;

drop policy if exists "Admins read accreditations" on public.lab_accreditations;
create policy "Admins read accreditations" on public.lab_accreditations
  for select to authenticated
  using ((select private.is_admin()));

-- Bookings at a branch --------------------------------------------------------------------

alter table public.lab_bookings
  add column if not exists branch_id uuid references public.lab_branches (id) on delete set null,
  add column if not exists branch_name text;

create index if not exists lab_bookings_branch_idx
  on public.lab_bookings (branch_id, visit_date)
  where branch_id is not null;

-- Every new lab visit and every new day: the branch is the lab's, listed, and
-- open that day (for today, open later). A lab with one listed branch needn't
-- be asked which. The booking keeps the branch's name, address and phone.
-- Bookings made before branches keep a null branch and the lab's address.
create or replace function private.check_lab_visit_branch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch public.lab_branches;
  v_branch_ids uuid[];
  v_now timestamp := now() at time zone new.timezone;
begin
  if new.collection <> 'lab' then
    if new.branch_id is not null then
      raise exception 'invalid_branch';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE'
    and new.branch_id is not distinct from old.branch_id
    and new.visit_date is not distinct from old.visit_date then
    return new;
  end if;

  if new.branch_id is null then
    if tg_op = 'UPDATE' then
      return new;
    end if;
    select array_agg(id) into v_branch_ids
    from public.lab_branches
    where lab_id = new.lab_id and listed;
    if cardinality(v_branch_ids) > 1 then
      raise exception 'branch_required';
    end if;
    if v_branch_ids is null then
      -- Only a lab outside the directory has none, and book_lab_test refuses those.
      return new;
    end if;
    new.branch_id := v_branch_ids[1];
  end if;

  select * into v_branch from public.lab_branches
  where id = new.branch_id and lab_id = new.lab_id;
  if not found or not v_branch.listed then
    raise exception 'invalid_branch';
  end if;

  if not exists (
    select 1 from public.lab_branch_hours h
    where h.branch_id = new.branch_id
      and h.weekday = extract(dow from new.visit_date)
      and (new.visit_date <> v_now::date or h.end_time > v_now::time)
  ) then
    raise exception 'branch_closed';
  end if;

  if tg_op = 'INSERT' or new.branch_id is distinct from old.branch_id then
    new.branch_name := v_branch.name;
    new.lab_address := v_branch.street_address || ', ' || v_branch.area || ', ' || v_branch.city;
    new.lab_phone := coalesce(v_branch.phone, new.lab_phone);
  end if;

  return new;
end;
$$;

revoke execute on function private.check_lab_visit_branch() from public;

drop trigger if exists check_lab_visit_branch on public.lab_bookings;
create trigger check_lab_visit_branch
  before insert or update of visit_date, branch_id on public.lab_bookings
  for each row execute function private.check_lab_visit_branch();

-- Going live -------------------------------------------------------------------------------
-- As before, plus a listed branch with opening hours, so a patient never books
-- a visit with nowhere to go. New columns go last, as views that read this one
-- need.

create or replace view public.lab_directory
with (security_invoker = false) as
select
  l.id,
  l.lab_name,
  l.address,
  l.phone,
  l.services,
  l.registration_number,
  l.licensing_authority,
  l.created_at,
  l.about
from public.lab_profiles l
where l.verification_status = 'approved'
  and private.has_confirmed_email(l.id)
  and exists (
    select 1
    from public.lab_branches b
    where b.lab_id = l.id
      and b.listed
      and exists (select 1 from public.lab_branch_hours h where h.branch_id = b.id)
  );

grant select on public.lab_directory to anon, authenticated;

-- What the public lab page shows, for listed labs only.

create or replace view public.lab_directory_branches
with (security_invoker = false) as
select
  b.id, b.lab_id, b.name, b.kind, b.street_address, b.area, b.city, b.phone,
  b.latitude, b.longitude
from public.lab_branches b
join public.lab_directory d on d.id = b.lab_id
where b.listed;

create or replace view public.lab_directory_branch_hours
with (security_invoker = false) as
select h.branch_id, h.lab_id, h.weekday, h.start_time, h.end_time
from public.lab_branch_hours h
join public.lab_directory_branches b on b.id = h.branch_id;

create or replace view public.lab_directory_accreditations
with (security_invoker = false) as
select a.id, a.lab_id, a.body, a.standard, a.certificate_number, a.valid_until
from public.lab_accreditations a
join public.lab_directory d on d.id = a.lab_id
where a.status = 'approved'
  and a.valid_until >= (now() at time zone 'Asia/Karachi')::date;

grant select on public.lab_directory_branches to anon, authenticated;
grant select on public.lab_directory_branch_hours to anon, authenticated;
grant select on public.lab_directory_accreditations to anon, authenticated;

-- The lab admin's writes ----------------------------------------------------------------------
-- Each starts with the caller's lab, a second factor and a lock on the lab's
-- profile, so one lab's profile writes run one at a time.

create or replace function private.lock_profile_lab()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lab_id uuid := private.lab_caller('profile');
begin
  if not private.second_factor_ok() then
    raise exception 'second_factor_required';
  end if;
  perform 1 from public.lab_profiles where id = v_lab_id for update;
  return v_lab_id;
end;
$$;

revoke execute on function private.lock_profile_lab() from public;

-- The name an admin checked against the licence changes only while the lab is
-- under review.
create or replace function public.save_lab_details(
  p_lab_name text,
  p_contact_person text,
  p_phone text,
  p_about text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lab_id uuid := private.lock_profile_lab();
  v_lab public.lab_profiles;
  v_name text := btrim(coalesce(p_lab_name, ''));
begin
  select * into v_lab from public.lab_profiles where id = v_lab_id;

  if v_name <> v_lab.lab_name
    and v_lab.verification_status not in ('pending', 'needs_info') then
    raise exception 'name_locked';
  end if;

  begin
    update public.lab_profiles
    set lab_name = v_name,
        contact_person = btrim(coalesce(p_contact_person, '')),
        phone = btrim(coalesce(p_phone, '')),
        about = nullif(btrim(coalesce(p_about, '')), '')
    where id = v_lab_id;
  exception when check_violation or not_null_violation then
    raise exception 'invalid_lab_details';
  end;

  perform private.write_audit('lab.details_saved', 'lab', v_lab_id);
end;
$$;

revoke execute on function public.save_lab_details(text, text, text, text) from public, anon;
grant execute on function public.save_lab_details(text, text, text, text) to authenticated;

-- A branch and its week in one call. p_branch_id null adds one. p_ranges is
-- [{ "weekday": 1, "start": "08:00", "end": "20:00" }, ...], replacing the
-- week. Booked visits stay as they are.
create or replace function public.save_lab_branch(
  p_branch_id uuid,
  p_name text,
  p_kind text,
  p_street_address text,
  p_area text,
  p_city text,
  p_phone text,
  p_latitude numeric,
  p_longitude numeric,
  p_listed boolean,
  p_ranges jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lab_id uuid := private.lock_profile_lab();
  v_branch_id uuid := p_branch_id;
begin
  if p_ranges is null
    or jsonb_typeof(p_ranges) <> 'array'
    or jsonb_array_length(p_ranges) > 21
    or exists (
      select 1 from jsonb_array_elements(p_ranges) as r
      where not coalesce(
        r ->> 'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and r ->> 'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$',
        false
      )
    ) then
    raise exception 'invalid_schedule';
  end if;
  if coalesce(p_listed, false) and jsonb_array_length(p_ranges) = 0 then
    raise exception 'no_branch_hours';
  end if;

  if v_branch_id is null then
    if (select count(*) from public.lab_branches where lab_id = v_lab_id) >= 50 then
      raise exception 'too_many_branches';
    end if;
  elsif not exists (
    select 1 from public.lab_branches where id = v_branch_id and lab_id = v_lab_id
  ) then
    raise exception 'branch_not_found';
  end if;

  begin
    if v_branch_id is null then
      insert into public.lab_branches (
        lab_id, name, kind, street_address, area, city, phone, latitude, longitude, listed
      ) values (
        v_lab_id, btrim(p_name), p_kind, btrim(p_street_address), btrim(p_area), p_city,
        nullif(btrim(coalesce(p_phone, '')), ''), p_latitude, p_longitude,
        coalesce(p_listed, false)
      )
      returning id into v_branch_id;
    else
      update public.lab_branches
      set name = btrim(p_name),
          kind = p_kind,
          street_address = btrim(p_street_address),
          area = btrim(p_area),
          city = p_city,
          phone = nullif(btrim(coalesce(p_phone, '')), ''),
          latitude = p_latitude,
          longitude = p_longitude,
          listed = coalesce(p_listed, false)
      where id = v_branch_id;
    end if;
  exception
    when unique_violation then
      raise exception 'branch_name_taken';
    when check_violation or not_null_violation then
      raise exception 'invalid_branch_details';
  end;

  delete from public.lab_branch_hours where branch_id = v_branch_id;

  begin
    insert into public.lab_branch_hours (branch_id, lab_id, weekday, start_time, end_time)
    select v_branch_id, v_lab_id, (r ->> 'weekday')::smallint,
           (r ->> 'start')::time, (r ->> 'end')::time
    from jsonb_array_elements(p_ranges) as r;
  exception when others then
    -- A missing field, a weekday out of range, or an end before its start.
    raise exception 'invalid_schedule';
  end;

  if exists (
    select 1 from public.lab_branch_hours
    where branch_id = v_branch_id
    group by weekday
    having count(*) > 3
  ) then
    raise exception 'invalid_schedule';
  end if;

  if exists (
    select 1
    from public.lab_branch_hours a
    join public.lab_branch_hours b
      on b.branch_id = a.branch_id and b.weekday = a.weekday and b.id <> a.id
     and a.start_time < b.end_time and b.start_time < a.end_time
    where a.branch_id = v_branch_id
  ) then
    raise exception 'overlapping_hours';
  end if;

  perform private.write_audit('lab.branch_saved', 'lab_branch', v_branch_id);
  return v_branch_id;
end;
$$;

revoke execute on function public.save_lab_branch(uuid, text, text, text, text, text, text, numeric, numeric, boolean, jsonb) from public, anon;
grant execute on function public.save_lab_branch(uuid, text, text, text, text, text, text, numeric, numeric, boolean, jsonb) to authenticated;

-- A branch with visits still to come stays; the lab unlists it instead.
create or replace function public.delete_lab_branch(p_branch_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lab_id uuid := private.lock_profile_lab();
begin
  if not exists (
    select 1 from public.lab_branches where id = p_branch_id and lab_id = v_lab_id
  ) then
    raise exception 'branch_not_found';
  end if;

  if exists (
    select 1 from public.lab_bookings
    where branch_id = p_branch_id
      and visit_date >= (now() at time zone timezone)::date
      and status in ('awaiting_payment', 'booked', 'recollection_needed')
  ) then
    raise exception 'branch_has_bookings';
  end if;

  delete from public.lab_branches where id = p_branch_id;
  perform private.write_audit('lab.branch_deleted', 'lab_branch', p_branch_id);
end;
$$;

revoke execute on function public.delete_lab_branch(uuid) from public, anon;
grant execute on function public.delete_lab_branch(uuid) to authenticated;

-- Adding or changing one sends it to an admin. p_id null adds one.
create or replace function public.save_lab_accreditation(
  p_id uuid,
  p_body text,
  p_standard text,
  p_certificate_number text,
  p_valid_until date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lab_id uuid := private.lock_profile_lab();
  v_id uuid := p_id;
begin
  if p_valid_until is null
    or p_valid_until < (now() at time zone 'Asia/Karachi')::date then
    raise exception 'accreditation_expired';
  end if;

  if v_id is null then
    if (select count(*) from public.lab_accreditations where lab_id = v_lab_id) >= 10 then
      raise exception 'too_many_accreditations';
    end if;
  elsif not exists (
    select 1 from public.lab_accreditations where id = v_id and lab_id = v_lab_id
  ) then
    raise exception 'accreditation_not_found';
  end if;

  begin
    if v_id is null then
      insert into public.lab_accreditations (
        lab_id, body, standard, certificate_number, valid_until
      ) values (
        v_lab_id, p_body, btrim(p_standard), upper(btrim(p_certificate_number)), p_valid_until
      )
      returning id into v_id;
    else
      update public.lab_accreditations
      set body = p_body,
          standard = btrim(p_standard),
          certificate_number = upper(btrim(p_certificate_number)),
          valid_until = p_valid_until,
          status = 'pending',
          review_note = null,
          reviewed_at = null,
          reviewed_by = null
      where id = v_id;
    end if;
  exception
    when unique_violation then
      raise exception 'accreditation_exists';
    when check_violation or not_null_violation then
      raise exception 'invalid_accreditation';
  end;

  perform private.write_audit('lab.accreditation_saved', 'lab_accreditation', v_id);
  return v_id;
end;
$$;

revoke execute on function public.save_lab_accreditation(uuid, text, text, text, date) from public, anon;
grant execute on function public.save_lab_accreditation(uuid, text, text, text, date) to authenticated;

create or replace function public.delete_lab_accreditation(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lab_id uuid := private.lock_profile_lab();
begin
  delete from public.lab_accreditations where id = p_id and lab_id = v_lab_id;
  if not found then
    raise exception 'accreditation_not_found';
  end if;
  perform private.write_audit('lab.accreditation_deleted', 'lab_accreditation', p_id);
end;
$$;

revoke execute on function public.delete_lab_accreditation(uuid) from public, anon;
grant execute on function public.delete_lab_accreditation(uuid) to authenticated;

-- An admin checks the number with the accrediting body. p_updated_at is the
-- version the admin's page showed, so a change made meanwhile isn't approved
-- unseen.
create or replace function public.admin_review_lab_accreditation(
  p_id uuid,
  p_decision text,
  p_updated_at timestamptz,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.lab_accreditations;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision';
  end if;
  if p_decision = 'rejected' and v_note is null then
    raise exception 'note_required';
  end if;

  select * into v_row from public.lab_accreditations where id = p_id for update;
  if not found then
    raise exception 'accreditation_not_found';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'already_reviewed';
  end if;
  if v_row.updated_at is distinct from p_updated_at then
    raise exception 'details_changed';
  end if;

  update public.lab_accreditations
  set status = p_decision,
      review_note = case when p_decision = 'rejected' then v_note end,
      reviewed_at = now(),
      reviewed_by = auth.uid()
  where id = p_id;

  perform private.write_audit('lab.accreditation_' || p_decision, 'lab_accreditation', p_id);

  -- Whoever may edit the profile: today the lab's admin.
  perform private.notify_lab(v_row.lab_id, 'lab_accreditation_' || p_decision, '/lab/profile', 'profile');
end;
$$;

revoke execute on function public.admin_review_lab_accreditation(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.admin_review_lab_accreditation(uuid, text, timestamptz, text) to authenticated;

-- The setup checklist, in one call --------------------------------------------------------------

create or replace function public.get_lab_setup()
returns table (
  verification_status text,
  email_confirmed boolean,
  branches integer,
  branches_with_hours integer,
  listed_tests integer,
  home_collection boolean,
  accreditations integer,
  live boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lab_id uuid := private.lab_caller('profile');
begin
  return query
  select
    l.verification_status,
    private.has_confirmed_email(l.id),
    (select count(*)::integer from public.lab_branches b where b.lab_id = l.id),
    (
      select count(*)::integer from public.lab_branches b
      where b.lab_id = l.id and b.listed
        and exists (select 1 from public.lab_branch_hours h where h.branch_id = b.id)
    ),
    (select count(*)::integer from public.lab_tests t where t.lab_id = l.id and t.listed),
    coalesce((select s.accepting from public.lab_collection_settings s where s.lab_id = l.id), false),
    (
      select count(*)::integer from public.lab_accreditations a
      where a.lab_id = l.id and a.status = 'approved'
        and a.valid_until >= (now() at time zone 'Asia/Karachi')::date
    ),
    exists (select 1 from public.lab_directory d where d.id = l.id)
  from public.lab_profiles l
  where l.id = v_lab_id;
end;
$$;

revoke execute on function public.get_lab_setup() from public, anon;
grant execute on function public.get_lab_setup() to authenticated;

-- Notices ------------------------------------------------------------------------------------------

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
    'lab_accreditation_approved', 'lab_accreditation_rejected'
  ));

-- Booking at a branch ----------------------------------------------------------------------------
-- As in 20261112150000_lab_order_results.sql, plus p_branch_id for a lab
-- visit. check_lab_visit_branch checks it and copies the branch's address.

drop function if exists public.book_lab_test(uuid, uuid, uuid[], uuid[], text, date, timestamptz, uuid, uuid, text, uuid);

create or replace function public.book_lab_test(
  p_request_id uuid,
  p_lab_id uuid,
  p_lab_test_ids uuid[],
  p_package_ids uuid[],
  p_collection text,
  p_visit_date date default null,
  p_slot_starts_at timestamptz default null,
  p_address_id uuid default null,
  p_care_recipient_id uuid default null,
  p_payment_method text default 'cash',
  p_lab_order_id uuid default null,
  p_branch_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient_id uuid := auth.uid();
  v_timezone constant text := 'Asia/Karachi';
  v_hold constant interval := interval '15 minutes';
  v_test_ids uuid[] := coalesce(p_lab_test_ids, '{}');
  v_package_ids uuid[] := coalesce(p_package_ids, '{}');
  v_today date := (now() at time zone v_timezone)::date;
  v_online boolean := p_payment_method = 'online';
  v_existing uuid;
  v_recipient public.care_recipients;
  v_lab record;
  v_items jsonb;
  v_subtotal integer;
  v_all_home boolean;
  v_address public.patient_addresses;
  v_settings public.lab_collection_settings;
  v_area_fee integer;
  v_slot record;
  v_slot_starts_at timestamptz;
  v_slot_ends_at timestamptz;
  v_visit_date date;
  v_fee integer := 0;
  v_patient_name text;
  v_patient_phone text;
  v_booking_id uuid;
  v_order public.lab_orders;
  v_ordered text[];
begin
  if v_patient_id is null
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'patient' then
    raise exception 'not_patient';
  end if;

  if p_request_id is null or p_collection is null or p_collection not in ('lab', 'home')
    or p_payment_method is null or p_payment_method not in ('cash', 'online') then
    raise exception 'invalid_booking';
  end if;

  -- The same request again: hand back what it booked.
  select id into v_existing from public.lab_bookings
  where patient_id = v_patient_id and request_id = p_request_id;
  if found then
    return v_existing;
  end if;

  if cardinality(v_test_ids) + cardinality(v_package_ids) not between 1 and 20
    or array_position(v_test_ids, null) is not null
    or array_position(v_package_ids, null) is not null
    or (select count(distinct x) from unnest(v_test_ids) x) <> cardinality(v_test_ids)
    or (select count(distinct x) from unnest(v_package_ids) x) <> cardinality(v_package_ids) then
    raise exception 'invalid_items';
  end if;

  if p_care_recipient_id is null then
    select * into v_recipient from public.care_recipients
    where id = private.self_care_recipient(v_patient_id);
  else
    select * into v_recipient from public.care_recipients
    where id = p_care_recipient_id and account_id = v_patient_id;
  end if;
  if v_recipient.id is null then
    raise exception 'invalid_care_recipient';
  end if;

  select id, lab_name, address, phone into v_lab
  from public.lab_directory where id = p_lab_id;
  if not found then
    raise exception 'lab_not_found';
  end if;

  -- Every item listed at this lab. Packages read through the patient view, which
  -- also hides a package with an unlisted test.
  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_items
  from (
    select
      t.id as lab_test_id,
      null::uuid as package_id,
      t.test_type_id,
      tt.name,
      t.price,
      array[tt.name] as test_names,
      array[t.test_type_id] as type_ids,
      t.home_collection as home
    from public.lab_tests t
    join public.lab_test_types tt on tt.id = t.test_type_id
    where t.id = any (v_test_ids) and t.lab_id = p_lab_id and t.listed
    union all
    select
      null::uuid,
      p.id,
      null::text,
      p.name,
      p.price,
      p.test_names,
      (
        select array_agg(t.test_type_id)
        from public.lab_package_items i
        join public.lab_tests t on t.id = i.lab_test_id
        where i.package_id = p.id
      ),
      p.home_collection
    from public.lab_package_offers p
    where p.id = any (v_package_ids) and p.lab_id = p_lab_id
  ) as item;

  if jsonb_array_length(v_items) <> cardinality(v_test_ids) + cardinality(v_package_ids) then
    raise exception 'item_unavailable';
  end if;

  -- One draw per test, whether ordered alone or inside a package.
  if exists (
    select 1
    from jsonb_array_elements(v_items) as e,
         jsonb_array_elements_text(e -> 'type_ids') as type_id
    group by type_id
    having count(*) > 1
  ) then
    raise exception 'duplicate_test';
  end if;

  -- The doctor's order this books, if any. Locked until commit, so the doctor
  -- can't drop these tests or cancel the order meanwhile, and two bookings
  -- from the same order take turns.
  if p_lab_order_id is not null then
    select * into v_order from public.lab_orders
    where id = p_lab_order_id and patient_id = v_patient_id
    for no key update;

    if found and v_order.status = 'active'
      and v_order.care_recipient_id = v_recipient.id then
      select array_agg(i.test_type_id order by i.test_type_id) into v_ordered
      from public.lab_order_items i
      where i.order_id = v_order.id
        and i.test_type_id in (
          select jsonb_array_elements_text(e -> 'type_ids')
          from jsonb_array_elements(v_items) as e
        )
        and not exists (
          select 1 from public.lab_bookings b
          where b.lab_order_id = v_order.id
            and b.status <> 'cancelled'
            and i.test_type_id = any (b.ordered_test_ids)
        );
    end if;
  end if;

  select sum((e ->> 'price')::integer), bool_and((e ->> 'home')::boolean)
    into v_subtotal, v_all_home
  from jsonb_array_elements(v_items) as e;

  -- A stop for a runaway script, well above any family's needs. Counts
  -- visits still to come, held ones included, so bookings left behind on
  -- past days free up.
  if (
    select count(*) from public.lab_bookings
    where patient_id = v_patient_id
      and status in ('booked', 'awaiting_payment')
      and visit_date >= v_today
  ) >= 20 then
    raise exception 'too_many_bookings';
  end if;

  if p_collection = 'lab' then
    if p_visit_date is null or p_visit_date not between v_today and v_today + 13 then
      raise exception 'invalid_visit_date';
    end if;
    v_visit_date := p_visit_date;
  else
    select * into v_settings from public.lab_collection_settings
    where lab_id = p_lab_id and accepting;
    if not found then
      raise exception 'not_collecting';
    end if;
    if not v_all_home then
      raise exception 'no_home_collection';
    end if;

    select * into v_address from public.patient_addresses
    where id = p_address_id and account_id = v_patient_id;
    if not found then
      raise exception 'invalid_address';
    end if;

    select fee into v_area_fee from public.lab_service_areas
    where lab_id = p_lab_id and city = v_address.city;
    if not found then
      raise exception 'area_not_served';
    end if;
    v_fee := case
      when v_settings.free_above is not null and v_subtotal >= v_settings.free_above then 0
      else v_area_fee
    end;

    -- One booking at a time per window, so two patients can't both take the
    -- last visit. Released at commit or rollback.
    perform pg_advisory_xact_lock(
      -- Epoch seconds, not the timestamp's text, which follows the session's
      -- time zone and would give the same window different keys.
      hashtextextended(
        'lab_slot:' || p_lab_id::text || ':'
          || extract(epoch from p_slot_starts_at)::bigint::text,
        0
      )
    );

    -- Held bookings count, so nobody takes the spot while the patient pays.
    select * into v_slot
    from public.get_lab_collection_slots(p_lab_id, 14) s
    where s.starts_at = p_slot_starts_at;
    if not found then
      raise exception 'slot_unavailable';
    end if;
    if v_slot.spots_left < 1 then
      raise exception 'slot_full';
    end if;
    v_slot_starts_at := v_slot.starts_at;
    v_slot_ends_at := v_slot.ends_at;
    v_visit_date := (v_slot_starts_at at time zone v_settings.timezone)::date;
  end if;

  select trim(p.first_name || ' ' || p.last_name), p.phone
    into v_patient_name, v_patient_phone
  from public.patient_profiles p where p.id = v_patient_id;

  select coalesce(v_patient_name, u.raw_user_meta_data ->> 'full_name', u.email)
    into v_patient_name
  from auth.users u where u.id = v_patient_id;

  begin
    insert into public.lab_bookings (
      request_id, patient_id, care_recipient_id, lab_id, collection, visit_date,
      slot_starts_at, slot_ends_at, timezone, lab_name, lab_address, lab_phone,
      patient_name, patient_phone, care_recipient_name, care_recipient_relation,
      care_recipient_date_of_birth, care_recipient_gender, street_address, area,
      city, landmark, contact_name, contact_phone, subtotal, collection_fee, total,
      status, payment_method, payment_due_at, confirmed_at, lab_order_id,
      ordered_test_ids, branch_id
    ) values (
      p_request_id, v_patient_id, v_recipient.id, p_lab_id, p_collection, v_visit_date,
      v_slot_starts_at, v_slot_ends_at, coalesce(v_settings.timezone, v_timezone),
      v_lab.lab_name, v_lab.address, v_lab.phone,
      v_patient_name, v_patient_phone,
      case
        when v_recipient.relation = 'self' then v_patient_name
        else trim(v_recipient.first_name || ' ' || v_recipient.last_name)
      end,
      v_recipient.relation, v_recipient.date_of_birth, v_recipient.gender,
      v_address.street_address, v_address.area, v_address.city, v_address.landmark,
      v_address.contact_name, v_address.contact_phone,
      v_subtotal, v_fee, v_subtotal + v_fee,
      case when v_online then 'awaiting_payment' else 'booked' end,
      p_payment_method,
      case when v_online then now() + v_hold end,
      case when v_online then null else now() end,
      case when v_ordered is not null then v_order.id end,
      v_ordered,
      case when p_collection = 'lab' then p_branch_id end
    )
    returning id into v_booking_id;
  exception when unique_violation then
    -- The same request, sent twice at once: the other one booked it.
    select id into v_booking_id from public.lab_bookings
    where patient_id = v_patient_id and request_id = p_request_id;
    return v_booking_id;
  end;

  insert into public.lab_booking_items (
    booking_id, lab_id, patient_id, lab_test_id, package_id, test_type_id, name,
    price, test_names
  )
  select
    v_booking_id, p_lab_id, v_patient_id,
    (e ->> 'lab_test_id')::uuid,
    (e ->> 'package_id')::uuid,
    e ->> 'test_type_id',
    e ->> 'name',
    (e ->> 'price')::integer,
    array(select jsonb_array_elements_text(e -> 'test_names'))
  from jsonb_array_elements(v_items) as e;

  return v_booking_id;
end;
$$;

revoke execute on function public.book_lab_test(uuid, uuid, uuid[], uuid[], text, date, timestamptz, uuid, uuid, text, uuid, uuid) from public, anon;
grant execute on function public.book_lab_test(uuid, uuid, uuid[], uuid[], text, date, timestamptz, uuid, uuid, text, uuid, uuid) to authenticated;
