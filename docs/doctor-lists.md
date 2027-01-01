# Doctor's lists (FIX-22)

The doctor's overview, appointments and patients pages used to load up to
1,000 appointments with all their notes and prescriptions, then sort, count and
search them in the app. They now read one page at a time from database
functions in `supabase/migrations/20261214150000_doctor_lists.sql`, and the
notes, summaries, lab orders, prescriptions and profiles only for the rows on
that page.

## Database

Every function is `security definer`, starts with `private.doctor_caller()`
(doctor role and a second factor, else `not_doctor` /
`second_factor_required`) and reads only `doctor_id = auth.uid()`.

| Function                                                     | Returns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_doctor_appointments(view, cursor_at, cursor_id, limit)` | `setof appointments` for one tab: `upcoming` (call window open, soonest first), `needs_outcome`, `past`, `cancelled` (newest first), or `today` (the doctor's timezone). Keyset paging on `(starts_at, id)`, at most 100 rows (500 for today).                                                                                                                                                                                                                                                      |
| `count_doctor_appointments()`                                | One jsonb with the tab counts, today's bookings, the next seven days and the number of patients.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `count_previous_visits(ids)`                                 | Completed visits with this doctor before each of up to 500 appointments.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `get_doctor_patients(query, page, page_size, account_id)`    | One page of people treated, grouped from appointments by care recipient (PRO-03), so a child is a row of their own next to the parent who books. Each row has the person's name from the newest booking, the relation, the account holder's name and contact, and the total. Search matches the person's or holder's name or email (`like`, wildcards escaped) or phone digits (a leading `0` or `00` dropped). `account_id` keeps only the people on one account (the conversation's Charts link). |

"Upcoming" and "needs outcome" follow `public.call_closes_at`, the same rule as
the app's `isActive`. Slots are at most an hour, so the upcoming read is bounded
to starts in the last day and stays on the index.

Indexes: `appointments_doctor_status_starts_idx (doctor_id, status, starts_at)`
for the tabs and counts, and `appointments_doctor_patient_starts_idx
(doctor_id, patient_id, starts_at)` for previous visits, and
`appointments_doctor_care_recipient_idx (doctor_id, care_recipient_id, starts_at
desc)` for the patients list and the per-person chart.

## Choices

- **Keyset paging for appointments, numbered pages for patients.** Appointment
  cursors are a time and an id, which are fine in a URL. The patients list is
  sorted by name, and a name in the URL would leak patient data, so it uses a
  page number. Grouping a doctor's appointments by patient is one index scan
  per request; a doctor with tens of thousands of bookings would want a
  maintained `doctor_patients` table instead.
- **Tabs in the URL** (`?view=needs-outcome&after=…`), shared with the lab
  results inbox through `LinkTabs` and `CursorPager`. Each tab loads only its
  own page; the counts come from one call.
- **Contact details from the newest booking**, as before. These are the
  booking-time copies (FIX-11 leaves them as history).

## Left open

- The search is a Server Action, so what a doctor types never reaches the address (PRV-01, `docs/access-rules.md`).
- The patient chart still reads up to 500 visits with one patient.
- The availability page reads upcoming bookings up to the booking horizon
  (at most 60 days).
