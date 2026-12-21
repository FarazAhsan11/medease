-- DASH-01: the patient overview's to-do list, from real data, in one call.
--
-- Each row is one thing the patient should do next, for one person on the
-- account: book the tests a doctor ordered, book a follow-up, open a new lab
-- report, pay for a held lab booking, or finish the account holder's profile.
-- The wording and links live in the app; this returns kinds and ids only.
-- Rating a visit waits for REV-01, and paying for a consultation for PAY-01.

-- Follow-ups near today, per account.
create index if not exists visit_summaries_follow_up_idx
  on public.visit_summaries (patient_id, follow_up_on)
  where follow_up_on is not null;

-- Lab bookings held for payment, per account.
create index if not exists lab_bookings_patient_awaiting_payment_idx
  on public.lab_bookings (patient_id)
  where status = 'awaiting_payment';

-- The signed-in patient, past two-factor once they've paired an app.
create or replace function private.patient_caller()
returns uuid
language plpgsql
stable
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
  if not private.second_factor_ok() then
    raise exception 'second_factor_required';
  end if;
  return v_uid;
end;
$$;

revoke execute on function private.patient_caller() from public;

-- kind:
--   book_tests    an active order from the last 90 days with a test no
--                 booking covers yet; ref_id is the order, label the doctor
--   follow_up     a visit summary's follow-up date from 14 days ago to 14 days
--                 ahead, with no later visit booked with that doctor for that
--                 person; ref_id is the doctor, label the doctor
--   report_ready  a lab report released in the last 7 days; ref_id is the
--                 report, label the lab
--   payment_due   a lab booking still held for online payment; ref_id is the
--                 booking, label the lab, amount the total
--   profile       the account holder has no emergency contact, date of birth
--                 or gender; ref_id is their care recipient
-- At most 20 rows: payments first (they expire), then urgent orders,
-- follow-ups (soonest first), other orders, reports and the profile.
create or replace function public.get_patient_todos(
  p_care_recipient_id uuid default null
)
returns table (
  kind text,
  ref_id uuid,
  care_recipient_id uuid,
  label text,
  due_at timestamptz,
  due_on date,
  urgent boolean,
  amount integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := private.patient_caller();
begin
  return query
    with todos as (
      -- Tests the doctor ordered, not all booked yet.
      select 'book_tests'::text as kind, o.id as ref_id,
        o.care_recipient_id, a.doctor_name as label,
        o.created_at as due_at, null::date as due_on,
        (o.priority = 'urgent') as urgent, null::integer as amount
      from public.lab_orders o
      join public.appointments a on a.id = o.appointment_id
      where o.patient_id = v_uid
        and o.status = 'active'
        and o.created_at > now() - interval '90 days'
        and (p_care_recipient_id is null
          or o.care_recipient_id = p_care_recipient_id)
        and exists (
          select 1 from public.lab_order_items i
          where i.order_id = o.id
            and not exists (
              select 1 from public.lab_bookings b
              where b.lab_order_id = o.id
                and b.status <> 'cancelled'
                and i.test_type_id = any (b.ordered_test_ids)
            )
        )

      union all

      -- Follow-ups due, with nothing booked since.
      select 'follow_up', a.doctor_id, s.care_recipient_id, a.doctor_name,
        null, s.follow_up_on, false, null
      from public.visit_summaries s
      join public.appointments a on a.id = s.appointment_id
      where s.patient_id = v_uid
        and s.follow_up_on is not null
        and s.follow_up_on between current_date - 15 and current_date + 15
        and s.follow_up_on between
          (now() at time zone a.timezone)::date - 14
          and (now() at time zone a.timezone)::date + 14
        and (p_care_recipient_id is null
          or s.care_recipient_id = p_care_recipient_id)
        and not exists (
          select 1 from public.appointments later
          where later.patient_id = v_uid
            and later.doctor_id = a.doctor_id
            and later.care_recipient_id = s.care_recipient_id
            and later.starts_at > a.starts_at
            and later.status <> 'cancelled'
        )

      union all

      -- New lab reports.
      select 'report_ready', r.id, r.care_recipient_id, b.lab_name,
        r.released_at, null, false, null
      from public.lab_reports r
      join public.lab_bookings b on b.id = r.booking_id
      where r.patient_id = v_uid
        and r.replaced_at is null
        and r.released_at > now() - interval '7 days'
        and (p_care_recipient_id is null
          or r.care_recipient_id = p_care_recipient_id)

      union all

      -- Lab bookings held until they're paid.
      select 'payment_due', b.id, b.care_recipient_id, b.lab_name,
        b.payment_due_at, null, true, b.total
      from public.lab_bookings b
      where b.patient_id = v_uid
        and b.status = 'awaiting_payment'
        and b.payment_due_at > now()
        and (p_care_recipient_id is null
          or b.care_recipient_id = p_care_recipient_id)

      union all

      -- The account holder's profile, when it's missing what a doctor or an
      -- emergency needs.
      select 'profile', c.id, c.id, null, null, null, false, null
      from public.care_recipients c
      join public.patient_profiles p on p.id = c.account_id
      where c.account_id = v_uid
        and c.relation = 'self'
        and (p_care_recipient_id is null or c.id = p_care_recipient_id)
        and (p.emergency_contact_name is null
          or p.emergency_contact_phone is null
          or c.date_of_birth is null
          or c.gender is null)
    )
    select t.kind, t.ref_id, t.care_recipient_id, t.label, t.due_at, t.due_on,
      t.urgent, t.amount
    from todos t
    order by
      case
        when t.kind = 'payment_due' then 0
        when t.kind = 'book_tests' and t.urgent then 1
        when t.kind = 'follow_up' then 2
        when t.kind = 'book_tests' then 3
        when t.kind = 'report_ready' then 4
        else 5
      end,
      t.due_on,
      t.due_at desc,
      t.ref_id
    limit 20;
end;
$$;

revoke execute on function public.get_patient_todos(uuid) from public, anon;
grant execute on function public.get_patient_todos(uuid) to authenticated;
