# Patient overview (DASH-01)

The patient's home screen: the next visit with its join button, a to-do list, upcoming visits, recent lab tests and today's medicines. The family switcher shows everything for one person at a time.

## To-do list

One database call, `get_patient_todos(p_care_recipient_id)` (`*_patient_todos.sql`), returns kinds and ids only. Wording and links are in `src/features/patient-dashboard/lib/todos.ts`. The function checks the caller with `private.patient_caller()` (patient role, and a second factor once they've paired an app), reads only the caller's rows, and returns at most 20.

| Kind           | Shown when                                                                                                                                                                                     | Opens                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `payment_due`  | A lab booking is still held for online payment and the hold hasn't ended                                                                                                                       | The booking's payment page   |
| `book_tests`   | An active doctor's order from the last 90 days has a test that no booking (other than a cancelled one) covers yet. Urgent orders come first                                                    | The order's lab comparison   |
| `follow_up`    | A visit summary's follow-up date falls between 14 days ago and 14 days ahead (in the visit's timezone), and no later visit with that doctor for that person exists, other than a cancelled one | The doctor's booking page    |
| `report_ready` | A lab report was released in the last 7 days                                                                                                                                                   | The report, on a signed link |
| `profile`      | The account holder has no emergency contact, date of birth or gender                                                                                                                           | Settings                     |

Order: payments (they expire), urgent orders, follow-ups (soonest first), other orders, reports, the profile.

Decisions:

- "New report" means released in the last week, not "not opened yet". Tracking opens would mean a write on every report view. A week covers the usual gap between a report landing and the patient checking.
- Rating a visit waits for REV-01, and paying for a consultation waits for PAY-01, so neither is on the list yet.
- PRO-06 (allergies first) needs a way to answer "no known allergies": today an empty list can mean either. Until then, the profile item asks only for what can be checked.
- Indexes: `visit_summaries (patient_id, follow_up_on)` and `lab_bookings (patient_id) where status = 'awaiting_payment'`. The other kinds use the per-patient indexes that already exist.

## Family switcher

`?person=<care recipient id>` through `getPeople` and `PersonFilter`, as on the records and prescriptions pages. Every query on the page filters in the database: upcoming visits, prescriptions, lab bookings and the to-do list. An id that isn't on the account is ignored.

## Upcoming visits

`listUpcomingPatientAppointments` reads only booked visits that ended less than 30 minutes ago or later, soonest first, at most 5. It doesn't load the patient's whole history. Filtering on the end keeps past visits still waiting for an outcome from taking up the rows.
