# Visit records: outcome corrections and notes history

FIX-13 and FIX-14, both follow-ups to APT-03. Migration: `supabase/migrations/20261207120000_visit_record_corrections.sql`.

## Outcome corrections (FIX-13)

- `appointments.outcome_set_at` is stamped by the `stamp_outcome` trigger the first time a visit becomes `completed` or `no_show`, and kept through later changes. The 24 hours count from the first mark, so a doctor can't keep the window open by flipping it.
- `set_appointment_outcome` now accepts a change from one outcome to the other until `outcome_set_at + 24 hours`, then raises `outcome_locked`. Setting the outcome a visit already has does nothing.
- A no-show is still refused while the visit has an active prescription, lab order or certificate, and now also when it has a visit summary (`has_visit_summary`), since a summary means the visit took place.
- Every mark and change goes in `audit_log` (`appointment.outcome_set`, `appointment.outcome_changed`, with `from` and `to` in the details). The repeat that changes nothing isn't logged.
- The doctor's appointment sheet shows "Change to no-show" or "Change to completed" with the time the window closes (`AppointmentOutcomeChange`). `OUTCOME_CHANGE_HOURS` in `src/features/appointments/lib/appointments.ts` must match the function.
- Existing marks were given `outcome_set_at = updated_at` as the best guess.

## Notes history (FIX-14)

- `appointment_notes` still holds the current text (with `version_count`), so lists read one row per visit.
- `appointment_note_entries` is the append-only history: each saved version (`kind = 'version'`) and each addendum (`kind = 'addendum'`). Doctors read only their own; nobody can update or delete rows (no grants, not even for the secret key). It has the second-factor policy and write trigger like other clinical tables.
- Writes only through two functions; direct inserts and updates on `appointment_notes` are revoked:
  - `save_appointment_notes(appointment, notes)`: the appointment's doctor, not cancelled, from booking until 14 days after the start (the prescription window). Text is trimmed; saving the same text adds no version. Notes before the visit are allowed, for preparing.
  - `add_appointment_note_addendum(appointment, body)`: only after the 14 days, 1 to 2,000 characters. Addenda can't be changed.
  - Both write `appointment_note.saved` / `appointment_note.addendum` to the audit log.
- The sheet shows "Edited · Saved …" and a History link to `/doctor/appointments/[id]/notes`, which lists every version and addendum, newest first. The patient chart shows the note, its addenda and the same link.
- Notes saved before this migration became their first version.

## Choices and sources

Clinical documentation guidance agrees on three things, which this follows: never overwrite the original (keep every version, easy to find), date every change, and after a point add addenda instead of editing, since late changes carry less weight.

- [MedPro: tips for amending electronic health records](https://medpro.com/EHR-amendments)
- [UTHealth: late entry, addendum, amendment or attestation](https://med.uth.edu/mshbc/coding-compliance-overview/late-entry-addendum-amendment-or-attestation/)
- [Psychiatric News: do's and don'ts of electronic documentation](https://psychnews.psychiatryonline.org/doi/10.1176/appi.pn.2021.8.26)

Not built: a reason field on addenda or outcome changes (the audit log and timestamps cover "who and when"), and showing outcome changes to the patient (they see only the current status).
