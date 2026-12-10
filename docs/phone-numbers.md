# Phone numbers (FIX-17)

Phone numbers used to be free text of 7 to 20 characters, so the same number could be saved as `0300-1234567`, `+92 300 1234567` or `923001234567`. That works for a person reading it, but not for SMS or WhatsApp, which need one exact format.

## What's stored

Every phone column holds E.164: a plus, the country code and the number, digits only (`+923001234567`). The database checks it on each table (`^\+[1-9][0-9]{7,14}$`, `*_phone_numbers.sql`):

- `patient_profiles.phone` and `emergency_contact_phone`
- `doctor_profiles.phone`
- `lab_profiles.phone` and `lab_branches.phone`
- `patient_addresses.contact_phone`

A trigger (`private.normalize_phones`) converts what's written to those columns the same way as the old rows, so an older client or a script that sends `0300 1234567` still saves `+923001234567`. Anything it can't convert fails the check.

The copies on bookings (`appointments.patient_phone`, `lab_bookings.lab_phone`, `patient_phone`, `contact_phone`) were converted too. They have no check, because they're copied from the columns above.

## In the app

`src/lib/phone.ts` holds the rules:

- `phoneSchema` and `optionalPhoneSchema` parse what people type with libphonenumber-js and return E.164. A number without a country code is read as Pakistani, so `0300 1234567` works. A number from elsewhere needs its `+` code.
- `formatPhone` shows a stored number the way people read it (`+92 300 1234567`). Only Server Components call it, so the library's metadata stays out of the browser bundle.

## Choices

- **E.164 with the plus.** Meta's WhatsApp Cloud API sends to `+16505551234`, and SMS providers take the same format.
- **libphonenumber-js, default `min` metadata.** It checks a number's length for its country, which is about 80 kB. The `max` metadata (145 kB) also checks digit patterns, but it would reject real numbers when a carrier adds a new range, so it isn't worth it here.
- **A country picker on every phone field.** `PhoneInput` (`src/components/shared/phone-input.tsx`) puts a native select (Pakistan first by default) beside the number, and sends the number with the picked country's code, without the national prefix (`0300 1234567` → `+923001234567`). A number typed with `+` or `00` is sent as typed. The country list, `src/lib/phone-countries.ts`, is generated from libphonenumber-js (names from `Intl.DisplayNames`), so the browser loads none of the library's metadata. Regenerate it after upgrading the library. A native select keeps the 245 countries searchable by typing, and it works with phone keyboards.
- **Converting old rows.** `private.to_e164` drops spaces, dashes and brackets, turns `00` into `+`, and reads `0…`, `92…` and bare `3xxxxxxxxx` mobiles as Pakistani. If a number can't be converted, it's left as it was, and the new check then stops the migration, so nothing is changed silently.

## Sources

- libphonenumber-js README: `isValid` vs `isPossible`, and the min, max and mobile metadata (Context7, `/catamphetamine/libphonenumber-js`).
- [WhatsApp Cloud API, phone numbers](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/phone-numbers): recipient format.
