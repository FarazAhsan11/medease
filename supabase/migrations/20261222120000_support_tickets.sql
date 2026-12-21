-- SUP-02: the contact form creates a support ticket.
--
-- Anyone can send the form, signed in or not, so the app writes through
-- `create_support_ticket` with the secret key after its own bot check and
-- rate limit. The database adds what a script must not get past: lengths, an
-- address that looks like one, and a cap per address per day. Nobody reads the
-- table through the API yet: the admin inbox (ADM-11) adds its policies.
--
-- A message is whatever the person chose to write, so tickets are kept for one
-- year and then deleted (privacy policy, retention table).

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  -- What the sender quotes when they write again, e.g. SUP-7K3M9Q2X.
  reference text not null unique,
  source text not null default 'contact' check (source in ('contact')),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (
    char_length(email) between 6 and 254
    and email = lower(email)
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  subject text not null check (char_length(subject) between 1 and 150),
  message text not null check (char_length(message) between 10 and 4000),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now()
);

-- The inbox lists open tickets newest first; the daily cap counts by address;
-- the purge walks by age.
create index if not exists support_tickets_status_idx
  on public.support_tickets (status, created_at desc);
create index if not exists support_tickets_email_idx
  on public.support_tickets (email, created_at);
create index if not exists support_tickets_created_idx
  on public.support_tickets (created_at);

alter table public.support_tickets enable row level security;
revoke all on table public.support_tickets from anon, authenticated;

-- Create ------------------------------------------------------------------------

create or replace function public.create_support_ticket(
  p_name text,
  p_email text,
  p_subject text,
  p_message text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_reference text;
  v_attempt integer := 0;
begin
  if char_length(v_name) not between 1 and 100 then
    raise exception 'invalid_name';
  end if;

  if char_length(v_email) not between 6 and 254
     or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email';
  end if;

  if char_length(v_subject) not between 1 and 150 then
    raise exception 'invalid_subject';
  end if;

  if char_length(v_message) not between 10 and 4000 then
    raise exception 'invalid_message';
  end if;

  -- One address can't flood the inbox from many networks.
  if (
    select count(*) from public.support_tickets
    where email = v_email and created_at > now() - interval '1 day'
  ) >= 5 then
    raise exception 'too_many_tickets';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_reference := 'SUP-' || substr(private.new_verification_code(), 1, 8);

    begin
      insert into public.support_tickets (reference, name, email, subject, message)
      values (v_reference, v_name, v_email, v_subject, v_message);
      exit;
    exception when unique_violation then
      -- A reference already in use: draw another.
      if v_attempt >= 5 then
        raise;
      end if;
    end;
  end loop;

  return v_reference;
end;
$$;

revoke execute on function public.create_support_ticket(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_support_ticket(text, text, text, text)
  to service_role;

-- Retention ---------------------------------------------------------------------

create or replace function private.purge_support_tickets()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.support_tickets
  where created_at < now() - interval '1 year';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function private.purge_support_tickets() from public;

-- Scheduling the same name again replaces the job.
select cron.schedule(
  'support-ticket-purge',
  '30 3 * * *',
  'select private.purge_support_tickets()'
);
