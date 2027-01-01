-- SEC-01: guests and signed-in users read tables; they write through functions.
--
-- Supabase gives both API roles every right on each new table and view in
-- `public`. Tables were safe anyway, because row level security had no policy
-- to let a write through. Views weren't: the directory views run as their
-- owner, which skips row level security, and Postgres passes a write on a
-- simple view to the table behind it. Migrations that only said `grant select`
-- left the rest in place, so anyone holding the public key could change or
-- delete approved doctors and labs through `doctor_directory` and
-- `lab_directory`.
--
-- 1. Takes every right to write away from both roles. The one direct write the
--    app makes stays: a doctor editing the unverified fields of their own
--    profile (column grants in `*_appointments.sql`).
-- 2. Stops giving new tables, views and sequences to these roles, so forgetting
--    a `revoke` now exposes nothing. A new table or view needs its own
--    `grant select`.
--
-- Safe to run more than once.

do $$
declare
  relation record;
begin
  for relation in
    select c.relname as name, c.relkind in ('v', 'm') as is_view
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
  loop
    execute format(
      'revoke insert, delete, truncate, references, trigger, maintain on public.%I from public, anon, authenticated',
      relation.name
    );
    -- Taking UPDATE from the table takes it from its columns too.
    if relation.name <> 'doctor_profiles' then
      execute format(
        'revoke update on public.%I from public, anon, authenticated',
        relation.name
      );
    end if;
  end loop;
end;
$$;

-- Labs edit their details through save_lab_details since LAB-14.
drop policy if exists "Update own profile" on public.lab_profiles;
drop policy if exists "Update own profile" on public.patient_profiles;

alter default privileges in schema public
  revoke all on tables from anon, authenticated;
alter default privileges in schema public
  revoke all on sequences from anon, authenticated;
