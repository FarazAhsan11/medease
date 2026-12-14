-- PRO-03: the doctor's patients list and chart per person treated, not per
-- account. A parent who books for two children is three people to the doctor,
-- each with their own chart; the account holder stays the contact.
--
-- get_doctor_patients now groups by care recipient and can be narrowed to one
-- account (the messages page links there, since a conversation is with the
-- account holder). Its result changes shape, so the old one is dropped.

create index if not exists appointments_doctor_care_recipient_idx
  on public.appointments (doctor_id, care_recipient_id, starts_at desc);

drop function if exists public.get_doctor_patients(text, integer, integer);

create or replace function public.get_doctor_patients(
  p_query text default null,
  p_page integer default 1,
  p_page_size integer default 24,
  p_account_id uuid default null
)
returns table (
  care_recipient_id uuid,
  patient_id uuid,
  name text,
  relation text,
  holder_name text,
  email text,
  phone text,
  completed_visits integer,
  seen boolean,
  last_visit_at timestamptz,
  last_visit_timezone text,
  next_visit_at timestamptz,
  next_visit_timezone text,
  total_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := private.doctor_caller();
  v_size integer := least(greatest(coalesce(p_page_size, 24), 1), 48);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_query text := nullif(btrim(p_query), '');
  v_like text;
  v_digits text;
begin
  if length(v_query) > 80 then
    raise exception 'query_too_long';
  end if;
  if v_query is not null then
    v_like := '%' || replace(replace(replace(lower(v_query), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_digits := regexp_replace(regexp_replace(v_query, '\D', '', 'g'), '^(00|0)', '');
    if length(v_digits) < 3 then
      v_digits := null;
    end if;
  end if;

  return query
    with grouped as (
      select a.care_recipient_id, a.patient_id,
        (array_agg(coalesce(a.care_recipient_name, a.patient_name)
          order by a.starts_at desc))[1] as name,
        (array_agg(coalesce(a.care_recipient_relation, 'self')
          order by a.starts_at desc))[1] as relation,
        (array_agg(a.patient_name order by a.starts_at desc))[1] as holder_name,
        (array_agg(a.patient_email order by a.starts_at desc))[1] as email,
        (array_agg(a.patient_phone order by a.starts_at desc)
          filter (where a.patient_phone is not null))[1] as phone,
        (count(*) filter (where a.status = 'completed'))::integer as completed_visits,
        bool_or(a.status in ('completed', 'booked') and a.starts_at <= now()) as seen,
        max(a.starts_at) filter (where a.status = 'completed') as last_visit_at,
        (array_agg(a.timezone order by a.starts_at desc)
          filter (where a.status = 'completed'))[1] as last_visit_timezone,
        min(a.starts_at) filter (
          where a.status = 'booked' and a.starts_at > now()) as next_visit_at,
        (array_agg(a.timezone order by a.starts_at)
          filter (where a.status = 'booked' and a.starts_at > now()))[1] as next_visit_timezone
      from public.appointments a
      where a.doctor_id = v_uid
        and (p_account_id is null or a.patient_id = p_account_id)
      group by a.care_recipient_id, a.patient_id
    ),
    matched as (
      select g.* from grouped g
      where v_query is null
        or lower(g.name) like v_like
        or lower(g.holder_name) like v_like
        or lower(g.email) like v_like
        or (v_digits is not null
          and regexp_replace(coalesce(g.phone, ''), '\D', '', 'g') like '%' || v_digits || '%')
    )
    select m.care_recipient_id, m.patient_id, m.name, m.relation, m.holder_name,
      m.email, m.phone, m.completed_visits, m.seen, m.last_visit_at,
      m.last_visit_timezone, m.next_visit_at, m.next_visit_timezone,
      (count(*) over ())::integer
    from matched m
    order by lower(m.name), m.care_recipient_id
    offset (v_page - 1) * v_size
    limit v_size;
end;
$$;

revoke execute on function public.get_doctor_patients(text, integer, integer, uuid) from public, anon;
grant execute on function public.get_doctor_patients(text, integer, integer, uuid) to authenticated;
