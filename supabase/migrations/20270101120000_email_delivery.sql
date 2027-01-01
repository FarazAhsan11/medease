-- NTF-04: addresses our email must stop going to.
--
-- The email provider tells us when an address doesn't exist (a permanent
-- bounce) or when someone marks our email as spam (a complaint). Every send
-- asks `claim_email_send` first:
--   * 'update' emails (bookings, reminders, prescriptions, invitations) stop
--     after either one;
--   * 'account' emails (confirm an address, reset a password, and anything else
--     the person has just asked for) ignore a complaint, and still get one try a
--     day after a bounce. Otherwise a mailbox that was full for an hour, or one
--     press of "spam", would lock someone out of their account for good.
-- Opening a link from one of our emails proves the address works and clears the
-- bounce. Someone signed in sees the problem and can turn emails back on.
--
-- Only a SHA-256 of the address is kept, so the list is no use as a mailing
-- list, and events keep no address at all. Design: docs/email-delivery.md.

create table if not exists public.email_suppressions (
  address_hash text primary key check (address_hash ~ '^[0-9a-f]{64}$'),
  bounced_at timestamptz,
  complained_at timestamptz,
  -- The last account email let through after the bounce.
  retried_at timestamptz,
  -- When the address last worked or its owner turned emails back on. Events
  -- from before then are out of date.
  cleared_at timestamptz,
  -- When its owner last turned emails back on, which they can do once a day.
  resumed_at timestamptz
);

-- One row per provider event, so an event delivered twice counts once.
create table if not exists public.email_events (
  provider text not null check (char_length(provider) between 1 and 40),
  event_id text not null check (char_length(event_id) between 1 and 200),
  kind text not null check (kind in ('bounce', 'complaint')),
  created_at timestamptz not null default now(),
  primary key (provider, event_id)
);

create index if not exists email_events_created_idx
  on public.email_events (created_at);

alter table public.email_suppressions enable row level security;
alter table public.email_events enable row level security;
revoke all on table public.email_suppressions, public.email_events
  from anon, authenticated, service_role;

create or replace function private.email_hash(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(
    sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex'
  );
$$;

revoke execute on function private.email_hash(text) from public, anon, authenticated;

-- Provider events ---------------------------------------------------------------

-- True the first time an event is seen, false for a repeat.
create or replace function public.record_email_event(
  p_provider text,
  p_event_id text,
  p_kind text,
  p_addresses text[],
  p_occurred_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz := least(coalesce(p_occurred_at, now()), now());
begin
  if coalesce(p_kind, '') not in ('bounce', 'complaint')
     or char_length(coalesce(p_provider, '')) not between 1 and 40
     or char_length(coalesce(p_event_id, '')) not between 1 and 200
     or coalesce(cardinality(p_addresses), 0) not between 1 and 50 then
    raise exception 'invalid_event';
  end if;

  insert into public.email_events (provider, event_id, kind)
  values (p_provider, p_event_id, p_kind)
  on conflict do nothing;
  if not found then
    return false;
  end if;

  -- In a fixed order, so two events naming the same people can't deadlock.
  insert into public.email_suppressions as s (address_hash, bounced_at, complained_at)
  select
    h.address_hash,
    case when p_kind = 'bounce' then v_at end,
    case when p_kind = 'complaint' then v_at end
  from (
    select distinct private.email_hash(a) as address_hash
    from unnest(p_addresses) a
    where btrim(coalesce(a, '')) <> ''
  ) h
  order by h.address_hash
  on conflict (address_hash) do update
  set bounced_at = coalesce(excluded.bounced_at, s.bounced_at),
      complained_at = coalesce(excluded.complained_at, s.complained_at)
  where s.cleared_at is null or s.cleared_at < v_at;

  return true;
end;
$$;

revoke execute on function public.record_email_event(text, text, text, text[], timestamptz)
  from public, anon, authenticated;
grant execute on function public.record_email_event(text, text, text, text[], timestamptz)
  to service_role;

-- Before each send --------------------------------------------------------------

-- Whether an email may go to this address now. It changes the row when it lets
-- an account email through after a bounce, so two requests at once send one.
create or replace function public.claim_email_send(p_email text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.email_suppressions;
begin
  if coalesce(p_kind, '') not in ('account', 'update') then
    raise exception 'invalid_email_kind';
  end if;

  select * into v_row from public.email_suppressions
  where address_hash = private.email_hash(p_email);

  if not found or (v_row.bounced_at is null and v_row.complained_at is null) then
    return true;
  end if;
  if p_kind = 'update' then
    return false;
  end if;
  if v_row.bounced_at is null then
    return true;
  end if;

  update public.email_suppressions
  set retried_at = now()
  where address_hash = v_row.address_hash
    and (retried_at is null or retried_at <= now() - interval '1 day');
  return found;
end;
$$;

revoke execute on function public.claim_email_send(text, text)
  from public, anon, authenticated;
grant execute on function public.claim_email_send(text, text) to service_role;

-- The email it let through never left, for example because the mail server was
-- down, so the day's try is given back.
create or replace function public.release_email_send(p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.email_suppressions
  set retried_at = null
  where address_hash = private.email_hash(p_email)
    and retried_at is not null;
$$;

revoke execute on function public.release_email_send(text)
  from public, anon, authenticated;
grant execute on function public.release_email_send(text) to service_role;

-- Clearing ----------------------------------------------------------------------

-- Someone opened a link we emailed to this address, so it works. A complaint
-- stays: it was a choice, not a fault.
create or replace function public.mark_email_working(p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.email_suppressions
  set bounced_at = null, retried_at = null, cleared_at = now()
  where address_hash = private.email_hash(p_email)
    and bounced_at is not null;
$$;

revoke execute on function public.mark_email_working(text)
  from public, anon, authenticated;
grant execute on function public.mark_email_working(text) to service_role;

-- What's wrong with the caller's own address: 'bounced', 'complained' or null.
create or replace function public.get_my_email_problem()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.bounced_at is not null then 'bounced'
    when s.complained_at is not null then 'complained'
  end
  from public.email_suppressions s
  where s.address_hash = private.email_hash(private.account_email(auth.uid()));
$$;

revoke execute on function public.get_my_email_problem() from public, anon;
grant execute on function public.get_my_email_problem() to authenticated;

-- The caller turns their own emails back on, once a day: an address that
-- bounces again must not be retried over and over.
create or replace function public.resume_my_emails()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.email_suppressions;
begin
  select * into v_row from public.email_suppressions
  where address_hash = private.email_hash(private.account_email(auth.uid()))
  for update;

  if not found or (v_row.bounced_at is null and v_row.complained_at is null) then
    return;
  end if;
  if v_row.resumed_at > now() - interval '1 day' then
    raise exception 'resumed_recently';
  end if;

  update public.email_suppressions
  set bounced_at = null,
    complained_at = null,
    retried_at = null,
    cleared_at = now(),
    resumed_at = now()
  where address_hash = v_row.address_hash;
end;
$$;

revoke execute on function public.resume_my_emails() from public, anon;
grant execute on function public.resume_my_emails() to authenticated;

-- Retention ---------------------------------------------------------------------

-- Providers retry an event for days, not months. A problem stays listed while it
-- lasts; once cleared, the row goes too.
create or replace function private.purge_email_events()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.email_events where created_at < now() - interval '90 days';
  delete from public.email_suppressions
  where bounced_at is null and complained_at is null
    and cleared_at < now() - interval '90 days';
$$;

revoke execute on function private.purge_email_events() from public, anon, authenticated;

select cron.schedule(
  'email-event-purge',
  '45 3 * * *',
  'select private.purge_email_events()'
);

-- Account deletion (AUTH-05) forgets the address here too. Otherwise unchanged.
create or replace function public.purge_account(p_user_id uuid)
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

  -- Whether their address bounces or complained, unless an earlier run already
  -- removed the address from the login.
  delete from public.email_suppressions
  where address_hash = private.email_hash(private.account_email(p_user_id));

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
