-- ADM-11: the admin support inbox.
--
-- Admins read, take, answer and close the tickets the contact form creates
-- (SUP-02). Everything goes through functions that check `private.is_admin()`
-- (an admin session that passed the second factor), so the tables stay closed
-- to the API. A reply is saved first and emailed after; `emailed_at` says
-- whether the email went out, so a failed send can be retried and never lost.
--
-- Replies are append-only (nothing updates or deletes them but the one-year
-- purge, which deletes the ticket and its replies together) and the audit log
-- gets ids only, never what anyone wrote.

alter table public.support_tickets
  add column if not exists assigned_to uuid references auth.users (id) on delete set null,
  add column if not exists assigned_at timestamptz,
  add column if not exists closed_at timestamptz;

-- "Mine" and "unassigned" over open tickets.
create index if not exists support_tickets_assigned_idx
  on public.support_tickets (assigned_to, created_at desc)
  where status = 'open';

create table if not exists public.support_ticket_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  body text not null check (char_length(body) between 1 and 4000),
  -- Null until the email to the sender has gone out.
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists support_ticket_replies_ticket_idx
  on public.support_ticket_replies (ticket_id, created_at);

alter table public.support_ticket_replies enable row level security;
revoke all on table public.support_ticket_replies from anon, authenticated;

-- Counts for the tabs ------------------------------------------------------------

create or replace function public.admin_support_counts()
returns table (
  open_count bigint,
  mine_count bigint,
  unassigned_count bigint,
  closed_count bigint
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
    count(*) filter (where t.status = 'open'),
    count(*) filter (where t.status = 'open' and t.assigned_to = auth.uid()),
    count(*) filter (where t.status = 'open' and t.assigned_to is null),
    count(*) filter (where t.status = 'closed')
  from public.support_tickets t;
end;
$$;

revoke execute on function public.admin_support_counts() from public, anon;
grant execute on function public.admin_support_counts() to authenticated;

-- One page of the inbox ------------------------------------------------------------
-- p_view: 'open' (all open), 'mine', 'unassigned' or 'closed'. Oldest open
-- tickets first, because the longest wait comes first; closed ones newest first.

create or replace function public.admin_support_tickets(
  p_view text default 'open',
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  id uuid,
  reference text,
  source text,
  name text,
  subject text,
  status text,
  assigned_to uuid,
  assignee_email text,
  created_at timestamptz,
  reply_count bigint,
  total bigint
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
  if p_view is null or p_view not in ('open', 'mine', 'unassigned', 'closed') then
    raise exception 'invalid_view';
  end if;

  return query
  select
    t.id,
    t.reference,
    t.source,
    t.name,
    t.subject,
    t.status,
    t.assigned_to,
    assignee.email::text,
    t.created_at,
    (
      select count(*) from public.support_ticket_replies r where r.ticket_id = t.id
    ),
    count(*) over ()
  from public.support_tickets t
  left join auth.users assignee on assignee.id = t.assigned_to
  where case p_view
    when 'open' then t.status = 'open'
    when 'mine' then t.status = 'open' and t.assigned_to = auth.uid()
    when 'unassigned' then t.status = 'open' and t.assigned_to is null
    else t.status = 'closed'
  end
  order by
    case when p_view = 'closed' then null else t.created_at end asc,
    case when p_view = 'closed' then t.created_at end desc,
    t.id
  limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
end;
$$;

revoke execute on function public.admin_support_tickets(text, integer, integer) from public, anon;
grant execute on function public.admin_support_tickets(text, integer, integer) to authenticated;

-- One ticket and its replies ---------------------------------------------------------

create or replace function public.admin_get_support_ticket(p_id uuid)
returns table (
  id uuid,
  reference text,
  source text,
  name text,
  email text,
  subject text,
  message text,
  status text,
  assigned_to uuid,
  assignee_email text,
  assigned_at timestamptz,
  created_at timestamptz,
  closed_at timestamptz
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
    t.id,
    t.reference,
    t.source,
    t.name,
    t.email,
    t.subject,
    t.message,
    t.status,
    t.assigned_to,
    assignee.email::text,
    t.assigned_at,
    t.created_at,
    t.closed_at
  from public.support_tickets t
  left join auth.users assignee on assignee.id = t.assigned_to
  where t.id = p_id;
end;
$$;

revoke execute on function public.admin_get_support_ticket(uuid) from public, anon;
grant execute on function public.admin_get_support_ticket(uuid) to authenticated;

create or replace function public.admin_support_ticket_replies(p_id uuid)
returns table (
  id uuid,
  author_id uuid,
  author_email text,
  body text,
  emailed_at timestamptz,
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
  select r.id, r.author_id, author.email::text, r.body, r.emailed_at, r.created_at
  from public.support_ticket_replies r
  left join auth.users author on author.id = r.author_id
  where r.ticket_id = p_id
  order by r.created_at, r.id;
end;
$$;

revoke execute on function public.admin_support_ticket_replies(uuid) from public, anon;
grant execute on function public.admin_support_ticket_replies(uuid) to authenticated;

-- Take a ticket or give it back -----------------------------------------------------
-- A ticket held by one admin can't be taken by another, so two people never
-- answer the same message; anyone can release it, so a colleague who is away
-- never blocks it.

create or replace function public.admin_assign_support_ticket(
  p_id uuid,
  p_assign boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.support_tickets;
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;

  select * into v_ticket from public.support_tickets where id = p_id for update;
  if not found then
    raise exception 'ticket_not_found';
  end if;

  if p_assign then
    if v_ticket.status <> 'open' then
      raise exception 'ticket_closed';
    end if;
    if v_ticket.assigned_to is not null and v_ticket.assigned_to <> auth.uid() then
      raise exception 'assigned_to_other';
    end if;
    if v_ticket.assigned_to is not null then
      return;
    end if;

    update public.support_tickets
    set assigned_to = auth.uid(), assigned_at = now()
    where id = p_id;

    perform private.write_audit('support.ticket_assigned', 'support_ticket', p_id);
  else
    if v_ticket.assigned_to is null then
      return;
    end if;

    update public.support_tickets
    set assigned_to = null, assigned_at = null
    where id = p_id;

    perform private.write_audit('support.ticket_released', 'support_ticket', p_id);
  end if;
end;
$$;

revoke execute on function public.admin_assign_support_ticket(uuid, boolean) from public, anon;
grant execute on function public.admin_assign_support_ticket(uuid, boolean) to authenticated;

-- Answer ---------------------------------------------------------------------------
-- Saves the reply, takes the ticket if nobody has, and hands back the address
-- and reference the app emails. The email goes out after, and
-- `admin_mark_support_reply_emailed` records that it did.

create or replace function public.admin_reply_support_ticket(
  p_id uuid,
  p_body text
)
returns table (reply_id uuid, email text, reference text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.support_tickets;
  v_body text := btrim(coalesce(p_body, ''));
  v_reply uuid;
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;
  if char_length(v_body) not between 1 and 4000 then
    raise exception 'invalid_reply';
  end if;

  select * into v_ticket from public.support_tickets where id = p_id for update;
  if not found then
    raise exception 'ticket_not_found';
  end if;
  if v_ticket.status <> 'open' then
    raise exception 'ticket_closed';
  end if;
  if v_ticket.assigned_to is not null and v_ticket.assigned_to <> auth.uid() then
    raise exception 'assigned_to_other';
  end if;

  if v_ticket.assigned_to is null then
    update public.support_tickets
    set assigned_to = auth.uid(), assigned_at = now()
    where id = p_id;
  end if;

  insert into public.support_ticket_replies (ticket_id, author_id, body)
  values (p_id, auth.uid(), v_body)
  returning id into v_reply;

  perform private.write_audit('support.ticket_replied', 'support_ticket', p_id);

  return query select v_reply, v_ticket.email, v_ticket.reference;
end;
$$;

revoke execute on function public.admin_reply_support_ticket(uuid, text) from public, anon;
grant execute on function public.admin_reply_support_ticket(uuid, text) to authenticated;

create or replace function public.admin_mark_support_reply_emailed(p_reply_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;

  update public.support_ticket_replies
  set emailed_at = now()
  where id = p_reply_id and emailed_at is null;

  if not found and not exists (
    select 1 from public.support_ticket_replies where id = p_reply_id
  ) then
    raise exception 'reply_not_found';
  end if;
end;
$$;

revoke execute on function public.admin_mark_support_reply_emailed(uuid) from public, anon;
grant execute on function public.admin_mark_support_reply_emailed(uuid) to authenticated;

-- Close and reopen --------------------------------------------------------------------

create or replace function public.admin_close_support_ticket(
  p_id uuid,
  p_close boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.support_tickets;
begin
  if not private.is_admin() then
    raise exception 'not_admin';
  end if;

  select * into v_ticket from public.support_tickets where id = p_id for update;
  if not found then
    raise exception 'ticket_not_found';
  end if;

  if p_close then
    if v_ticket.status = 'closed' then
      return;
    end if;
    -- Someone else is working on it: they close it, or release it first.
    if v_ticket.assigned_to is not null and v_ticket.assigned_to <> auth.uid() then
      raise exception 'assigned_to_other';
    end if;

    update public.support_tickets
    set status = 'closed', closed_at = now()
    where id = p_id;

    perform private.write_audit('support.ticket_closed', 'support_ticket', p_id);
  else
    if v_ticket.status = 'open' then
      return;
    end if;

    update public.support_tickets
    set status = 'open', closed_at = null
    where id = p_id;

    perform private.write_audit('support.ticket_reopened', 'support_ticket', p_id);
  end if;
end;
$$;

revoke execute on function public.admin_close_support_ticket(uuid, boolean) from public, anon;
grant execute on function public.admin_close_support_ticket(uuid, boolean) to authenticated;
