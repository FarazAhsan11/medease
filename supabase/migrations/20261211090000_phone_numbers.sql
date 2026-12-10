-- Phone numbers in international format (FIX-17) ---------------------------------------
-- Phone numbers were free text of 7 to 20 characters, so they couldn't be used
-- for SMS or WhatsApp. They're now stored in E.164: a plus, the country code and
-- the number, digits only (+923001234567). The app parses what people type
-- (libphonenumber-js, Pakistan by default) and the database refuses anything
-- else. Design: docs/phone-numbers.md.

-- Converts what was typed before: spaces, dashes and brackets go, 00 becomes +,
-- and a number starting with 0 (or a bare 3xx mobile) is taken as Pakistani.
-- Null when the result still isn't E.164.
create or replace function private.to_e164(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  with digits as (select regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g') as s),
  converted as (
    select case
      when s ~ '^\+' then '+' || replace(s, '+', '')
      when s ~ '^00' then '+' || substr(s, 3)
      when s ~ '^0' then '+92' || substr(s, 2)
      when s ~ '^92[0-9]{9,10}$' then '+' || s
      when s ~ '^3[0-9]{9}$' then '+92' || s
    end as e164
    from digits
  )
  select e164 from converted where e164 ~ '^\+[1-9][0-9]{7,14}$';
$$;

revoke execute on function private.to_e164(text) from public, anon, authenticated;

alter table public.patient_profiles
  drop constraint if exists patient_profiles_phone_check,
  drop constraint if exists patient_profiles_emergency_contact_phone_check;
alter table public.doctor_profiles drop constraint if exists doctor_profiles_phone_check;
alter table public.lab_profiles drop constraint if exists lab_profiles_phone_check;
alter table public.lab_branches drop constraint if exists lab_branches_phone_check;
alter table public.patient_addresses
  drop constraint if exists patient_addresses_contact_phone_check;

-- A number that can't be read is left as it was, and the check below then stops
-- the migration, so nothing is silently lost.
update public.patient_profiles
set phone = coalesce(private.to_e164(phone), phone),
    emergency_contact_phone = coalesce(
      private.to_e164(emergency_contact_phone), emergency_contact_phone
    );
update public.doctor_profiles set phone = coalesce(private.to_e164(phone), phone);
update public.lab_profiles set phone = coalesce(private.to_e164(phone), phone);
update public.lab_branches set phone = coalesce(private.to_e164(phone), phone)
where phone is not null;
update public.patient_addresses
set contact_phone = coalesce(private.to_e164(contact_phone), contact_phone);

-- Copies on bookings, so a call or message from an old booking works too.
update public.appointments
set patient_phone = coalesce(private.to_e164(patient_phone), patient_phone)
where patient_phone is not null;
update public.lab_bookings
set lab_phone = coalesce(private.to_e164(lab_phone), lab_phone),
    patient_phone = coalesce(private.to_e164(patient_phone), patient_phone),
    contact_phone = coalesce(private.to_e164(contact_phone), contact_phone);

alter table public.patient_profiles
  add constraint patient_profiles_phone_check
    check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  add constraint patient_profiles_emergency_contact_phone_check
    check (emergency_contact_phone ~ '^\+[1-9][0-9]{7,14}$');
alter table public.doctor_profiles
  add constraint doctor_profiles_phone_check
    check (phone ~ '^\+[1-9][0-9]{7,14}$');
alter table public.lab_profiles
  add constraint lab_profiles_phone_check
    check (phone ~ '^\+[1-9][0-9]{7,14}$');
alter table public.lab_branches
  add constraint lab_branches_phone_check
    check (phone ~ '^\+[1-9][0-9]{7,14}$');
alter table public.patient_addresses
  add constraint patient_addresses_contact_phone_check
    check (contact_phone ~ '^\+[1-9][0-9]{7,14}$');

-- Numbers are converted on the way in too, so a client that still sends
-- "0300 1234567" (an older deploy, a script) saves +923001234567 instead of
-- failing the check. Anything that can't be converted still fails it.
create or replace function private.normalize_phones()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_column text;
  v_value text;
begin
  foreach v_column in array tg_argv loop
    v_value := to_jsonb(new) ->> v_column;
    if v_value is not null then
      new := jsonb_populate_record(
        new,
        jsonb_build_object(
          v_column, coalesce(private.to_e164(v_value), v_value)
        )
      );
    end if;
  end loop;
  return new;
end;
$$;

revoke execute on function private.normalize_phones() from public, anon, authenticated;

drop trigger if exists normalize_phones on public.patient_profiles;
create trigger normalize_phones
  before insert or update of phone, emergency_contact_phone on public.patient_profiles
  for each row execute function private.normalize_phones('phone', 'emergency_contact_phone');
drop trigger if exists normalize_phones on public.doctor_profiles;
create trigger normalize_phones
  before insert or update of phone on public.doctor_profiles
  for each row execute function private.normalize_phones('phone');
drop trigger if exists normalize_phones on public.lab_profiles;
create trigger normalize_phones
  before insert or update of phone on public.lab_profiles
  for each row execute function private.normalize_phones('phone');
drop trigger if exists normalize_phones on public.lab_branches;
create trigger normalize_phones
  before insert or update of phone on public.lab_branches
  for each row execute function private.normalize_phones('phone');
drop trigger if exists normalize_phones on public.patient_addresses;
create trigger normalize_phones
  before insert or update of contact_phone on public.patient_addresses
  for each row execute function private.normalize_phones('contact_phone');
