# Account deletion (AUTH-05)

Patients delete their account in Settings. They confirm with their password, and the account is deleted 14 days later. They can cancel until then. Clinical records are kept, as the retention schedule in the SRS (section 6.2) and the privacy policy say, and the sign-in identity they were tied to is removed.

Doctor and lab accounts aren't covered yet. They still close through support, because their records belong to patients and their bookings need handing over.

## Flow

1. **Request** (`requestAccountDeletion`, `src/features/account-deletion/actions/`). It runs `requireRole("patient")`, the `accountDeletionUser` rate limit (10 an hour) and the password check (`checkPassword`, shared with the password change). Then it calls `request_account_deletion`, which:
   - refuses with `upcoming_visits` while a visit is booked and not over;
   - refuses with `open_lab_bookings` while a lab booking is booked or waiting for a recollection;
   - refuses with `deletion_already_requested` if one is pending;
   - writes `account_deletions.delete_after = now() + 14 days` and audits it.

   An email says when the account will be deleted, with a link to Settings. It names no one.
2. **Grace period.** Settings shows the date and a "Keep my account" button (`cancel_account_deletion`). The `refuse_booking_during_deletion` trigger on `appointments` and `lab_bookings` refuses new bookings (`account_deletion_pending`). Booking and requesting take the same per-account advisory lock (`private.lock_account`), so neither can slip past the other.
3. **Deletion.** The `pg_cron` job `account-deletions` runs at minute 17 of every hour. It calls `/api/cron/account-deletions` through `pg_net` only when a request is due, with the same Vault secrets as the reminders. The route:
   - claims up to 10 due requests (`claim_account_deletions`: `for update skip locked`, at most 5 tries, an hour apart);
   - removes the account's files from the `patient-documents` bucket (every recorded path plus everything under `<user id>/`, so uploads that were never saved go too);
   - calls `purge_account`;
   - soft-deletes the Auth user;
   - marks the request done with `complete_account_deletion`;
   - sends a last email to the address it read just before deleting the user.

   A step that fails leaves the request to be claimed again. `purge_account` reports whether the Auth user is already gone, so a retry doesn't try again to read its email.

## What's deleted and what's kept

| Data | What happens |
| --- | --- |
| Patient profile, addresses, contact details | Deleted |
| Uploaded documents and their files, upload checks | Deleted |
| Conversations and messages | Deleted |
| Notifications and their settings, medicine reminders and their settings | Deleted |
| Email tokens, two-factor recovery codes | Deleted |
| Family members with no records | Deleted |
| People who have records (self included) | Name and relation kept so records still say who was treated; medical profile (blood group, allergies, conditions, medicines, height, weight) cleared |
| Appointments, notes, visit summaries, prescriptions, certificates, lab bookings and reports | Kept for the retention period, under the account id only |
| Consent records | Kept as evidence and marked withdrawn |
| Audit log | Kept (ids only) |
| Auth user | Soft-deleted: email replaced, password and `app_metadata` cleared, sessions and identity details removed |

## Choices

- **Soft delete, not hard delete.** Every clinical table has `on delete cascade` from `auth.users`, so a hard delete would erase records we must keep. Supabase's soft delete (`deleteUser(id, true)`) keeps the row and its id but removes the email, password, sessions and identity details, which unlinks the records from a person who can sign in.
- **Health records are exempt from erasure for their retention period.** GDPR Article 17(3)(c) and the Irish DPC's guidance allow keeping medical records needed for care and legal claims. The EDPB's 2025 report expects controllers to say clearly what they keep and why. The privacy policy (version 1.6) lists both.
- **A 14-day grace period.** It undoes a mistake or a takeover and stays well inside the one-month answer time for erasure requests. Others use similar windows.
- **No deletion while visits or lab work are open.** Cancelling them first keeps refunds, doctors' schedules and lab samples straightforward, and the patient decides what happens to each.
- **A session left over from the deletion.** An access token stays valid until it expires (up to an hour), because `getClaims` checks it locally. So:
  - the purge withdraws the Terms and Privacy consents, and `getPendingDocuments` treats a withdrawn Terms or Privacy row as pending (only the telemedicine consent is withdrawn by itself), which sends that session to `/consent`;
  - `refuse_write_after_deletion` triggers refuse the account's writes to consents, profile, addresses, family, documents, conversations, messages and reminder settings (`account_deleted`);
  - the booking trigger refuses after completion too.

## Sources

- Supabase, `auth.admin.deleteUser`: https://supabase.com/docs/reference/javascript/auth-admin-deleteuser
- Data Protection Commission (Ireland), erasing medical records: https://dataprotection.ie/en/can-i-use-gdpr-have-my-medical-records-amended-or-erased
- EDPB, coordinated enforcement report on the right to erasure (2025): https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf
- A soft-delete window chosen to fit the GDPR answer time: https://community.khoros.com/kb/khoros-communities-aurora-docs/gdpr-%E2%80%9Csoft-delete%E2%80%9D-period-for-aurora/673231
