-- Account deletion (AUTH-05). A patient asks from settings, after confirming
-- their password; the account stays usable for 14 days, during which they can
-- undo it. After that the hourly job `account-deletions` calls
-- /api/cron/account-deletions, which removes their uploaded files, runs
-- purge_account, soft-deletes the login through the Auth admin API and marks the
-- request complete.
--
-- What happens to each kind of data follows section 6.2 of docs/srs.md: clinical
-- records stay (they carry their own name snapshots and are kept for the
-- retention period), personal data and the patient's own uploads go. The auth
-- user is soft-deleted, never hard-deleted: every clinical table cascades from
-- auth.users, so a hard delete would erase the records we must keep.
-- Design: docs/account-deletion.md.

create table if not exists public.account_deletions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  requested_at timestamptz not null default now(),
  delete_after timestamptz not null,
  attempts integer not null default 0,
  last_attempt_at timestamptz,
  completed_at timestamptz,
  check (delete_after > requested_at)
);

create index if not exists account_deletions_due_idx
  on public.account_deletions (delete_after)
  where completed_at is null;

alter table public.account_deletions enable row level security;

revoke all on table public.account_deletions from anon, authenticated;
grant select on table public.account_deletions to authenticated;

drop policy if exists "Users read their own deletion request" on public.account_deletions;
create policy "Users read their own deletion request"
  on public.account_deletions
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Requesting and booking take the same lock, so a booking can't slip in while a
-- request checks there are none.
create or replace function private.lock_account(p_user_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('account:' || p_user_id::text, 0));
$$;

revoke execute on function private.lock_account(uuid) from public;

-- Request ------------------------------------------------------------------------

create or replace function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.patient_caller();
  v_delete_after timestamptz := now() + interval '14 days';
begin
  perform private.lock_account(v_uid);

  if exists (
    select 1 from public.account_deletions d
    where d.user_id = v_uid and d.completed_at is null
  ) then
    raise exception 'deletion_already_requested';
  end if;

  -- Visits still to come are cancelled by the patient first, so the doctor is
  -- told and any refund follows the usual rules.
  if exists (
    select 1 from public.appointments a
    where a.patient_id = v_uid and a.status = 'booked' and a.ends_at > now()
  ) then
    raise exception 'upcoming_visits';
  end if;

  if exists (
    select 1 from public.lab_bookings b
    where b.patient_id = v_uid and b.status in ('booked', 'recollection_needed')
  ) then
    raise exception 'open_lab_bookings';
  end if;

  insert into public.account_deletions (user_id, delete_after)
  values (v_uid, v_delete_after)
  on conflict (user_id) do update
    set requested_at = now(),
      delete_after = excluded.delete_after,
      attempts = 0,
      last_attempt_at = null,
      completed_at = null;

  perform private.write_audit('account.deletion_requested', 'user', v_uid);

  return v_delete_after;
end;
$$;

revoke execute on function public.request_account_deletion() from public, anon;
grant execute on function public.request_account_deletion() to authenticated;

-- Undo ---------------------------------------------------------------------------

create or replace function public.cancel_account_deletion()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.patient_caller();
begin
  delete from public.account_deletions d
  where d.user_id = v_uid
    and d.completed_at is null
    and d.delete_after > now();

  if not found then
    -- Once it's due the job may already be removing files, so it can't stop.
    if exists (
      select 1 from public.account_deletions d
      where d.user_id = v_uid and d.completed_at is null
    ) then
      raise exception 'deletion_in_progress';
    end if;
    raise exception 'no_deletion_requested';
  end if;

  perform private.write_audit('account.deletion_cancelled', 'user', v_uid);
end;
$$;

revoke execute on function public.cancel_account_deletion() from public, anon;
grant execute on function public.cancel_account_deletion() to authenticated;

-- No new bookings while a deletion is scheduled ---------------------------------

create or replace function private.refuse_booking_during_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_account(new.patient_id);

  -- Scheduled or done: a deleted account's access token stays valid until it
  -- expires, so this covers both.
  if exists (
    select 1 from public.account_deletions d
    where d.user_id = new.patient_id
  ) then
    raise exception 'account_deletion_pending';
  end if;

  return new;
end;
$$;

revoke execute on function private.refuse_booking_during_deletion() from public;

drop trigger if exists refuse_booking_during_deletion on public.appointments;
create trigger refuse_booking_during_deletion
  before insert on public.appointments
  for each row execute function private.refuse_booking_during_deletion();

drop trigger if exists refuse_booking_during_deletion on public.lab_bookings;
create trigger refuse_booking_during_deletion
  before insert on public.lab_bookings
  for each row execute function private.refuse_booking_during_deletion();

-- Nothing new for a deleted account ---------------------------------------------
-- A deleted person's access token works until it expires (up to an hour), and the
-- purge has already run, so anything they wrote then would never be removed.
-- Withdrawn consents send their pages to /consent; this stops the writes, the
-- consent among them. The first argument names the column holding the account.

create or replace function private.refuse_write_after_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.account_deletions d
    where d.user_id = (to_jsonb(new) ->> tg_argv[0])::uuid
      and d.completed_at is not null
  ) then
    raise exception 'account_deleted';
  end if;

  return new;
end;
$$;

revoke execute on function private.refuse_write_after_deletion() from public;

do $$
declare
  v_target record;
begin
  for v_target in
    select * from (values
      ('user_consents', 'user_id'),
      ('patient_profiles', 'id'),
      ('patient_addresses', 'account_id'),
      ('care_recipients', 'account_id'),
      ('patient_documents', 'patient_id'),
      ('conversations', 'patient_id'),
      ('messages', 'sender_id'),
      ('notification_preferences', 'user_id'),
      ('medicine_reminder_settings', 'patient_id')
    ) as t (table_name, column_name)
  loop
    execute format(
      'drop trigger if exists refuse_write_after_deletion on public.%I',
      v_target.table_name
    );
    execute format(
      'create trigger refuse_write_after_deletion
         before insert on public.%I
         for each row execute function private.refuse_write_after_deletion(%L)',
      v_target.table_name,
      v_target.column_name
    );
  end loop;
end;
$$;

-- The job ------------------------------------------------------------------------

-- Takes due requests, at most one try an hour and five in all; a request that
-- keeps failing stays in the table for someone to look at. Returns the storage
-- paths of everything the patient uploaded, which the route removes before
-- purge_account forgets them.
create or replace function public.claim_account_deletions(p_limit integer default 10)
returns table (user_id uuid, document_paths text[])
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with due as (
    select d.user_id
    from public.account_deletions d
    where d.completed_at is null
      and d.delete_after <= now()
      and d.attempts < 5
      and (d.last_attempt_at is null or d.last_attempt_at < now() - interval '1 hour')
    order by d.delete_after
    limit least(greatest(p_limit, 1), 50)
    for update skip locked
  ),
  claimed as (
    update public.account_deletions d
    set attempts = d.attempts + 1, last_attempt_at = now()
    from due
    where d.user_id = due.user_id
    returning d.user_id
  )
  select c.user_id,
    coalesce(
      array(
        select p.storage_path from public.patient_documents p
        where p.patient_id = c.user_id
        union
        select u.path from private.checked_uploads u
        where u.owner_id = c.user_id and u.bucket = 'patient-documents'
      ),
      '{}'
    )
  from claimed c;
end;
$$;

revoke execute on function public.claim_account_deletions(integer) from public, anon, authenticated;
grant execute on function public.claim_account_deletions(integer) to service_role;

-- Removes what section 6.2 says goes on deletion and keeps the rest. Safe to run
-- again after a failed try. Answers whether the login is already soft-deleted,
-- so a retry after that step skips it (and the last email, whose address is gone).
drop function if exists public.purge_account(uuid);
create function public.purge_account(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient uuid;
begin
  if not exists (
    select 1 from public.account_deletions d
    where d.user_id = p_user_id
      and d.completed_at is null
      and d.delete_after <= now()
  ) then
    raise exception 'deletion_not_due';
  end if;

  -- The patient's own uploads (the files are already gone) and messages.
  delete from public.patient_documents where patient_id = p_user_id;
  delete from private.checked_uploads
  where owner_id = p_user_id and bucket = 'patient-documents';
  delete from public.conversations where patient_id = p_user_id;

  -- Reminders, notices, settings and sign-in leftovers.
  delete from public.notifications where user_id = p_user_id;
  delete from public.notification_preferences where user_id = p_user_id;
  delete from public.medicine_reminders where patient_id = p_user_id;
  delete from public.medicine_reminder_settings where patient_id = p_user_id;
  delete from public.auth_tokens where user_id = p_user_id;
  delete from public.mfa_recovery_codes where user_id = p_user_id;

  -- The Terms and Privacy Policy end with the account (PRV-02). The rows stay as
  -- the record of what was agreed; withdrawn, they also send any session still
  -- open to /consent.
  update public.user_consents
  set withdrawn_at = now()
  where user_id = p_user_id and withdrawn_at is null;

  -- Contact details. Addresses go with the profile.
  delete from public.patient_profiles where id = p_user_id;

  -- The medical profile the patient typed in. The person's name, relation, birth
  -- date and gender stay while kept records name them.
  update public.care_recipients
  set blood_group = null,
    allergies = '{}',
    chronic_conditions = '{}',
    current_medicines = '{}',
    height_cm = null,
    weight_kg = null
  where account_id = p_user_id;

  -- People with no kept records go entirely. Any clinical table pointing at a
  -- person stops the delete, so a table added later is covered too. Those keys
  -- are deferred, so check them now, where the error can be caught.
  set constraints all immediate;
  for v_recipient in
    select c.id from public.care_recipients c where c.account_id = p_user_id
  loop
    begin
      delete from public.care_recipients where id = v_recipient;
    exception when foreign_key_violation then
      null;
    end;
  end loop;

  perform private.write_audit('account.purged', 'user', p_user_id);

  return exists (
    select 1 from auth.users u
    where u.id = p_user_id and u.deleted_at is not null
  );
end;
$$;

revoke execute on function public.purge_account(uuid) from public, anon, authenticated;
grant execute on function public.purge_account(uuid) to service_role;

-- Called once the login is soft-deleted.
create or replace function public.complete_account_deletion(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.account_deletions
  set completed_at = now()
  where user_id = p_user_id
    and completed_at is null
    and delete_after <= now();

  if not found then
    raise exception 'deletion_not_due';
  end if;

  perform private.write_audit('account.deleted', 'user', p_user_id);
end;
$$;

revoke execute on function public.complete_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.complete_account_deletion(uuid) to service_role;

-- Starting it from the database, as the reminder jobs do -------------------------

create or replace function private.request_account_deletions()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_site_url text;
  v_secret text;
begin
  select decrypted_secret into v_site_url
  from vault.decrypted_secrets where name = 'reminders_site_url';

  select decrypted_secret into v_secret
  from vault.decrypted_secrets where name = 'reminders_cron_secret';

  if v_site_url is null or v_secret is null then
    return;
  end if;

  -- Nothing to do most hours: skip the request entirely.
  if not exists (
    select 1 from public.account_deletions d
    where d.completed_at is null and d.delete_after <= now() and d.attempts < 5
  ) then
    return;
  end if;

  perform net.http_get(
    url := rtrim(v_site_url, '/') || '/api/cron/account-deletions',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 120000
  );
end;
$$;

revoke execute on function private.request_account_deletions() from public;

select cron.schedule(
  'account-deletions',
  '17 * * * *',
  'select private.request_account_deletions()'
);
