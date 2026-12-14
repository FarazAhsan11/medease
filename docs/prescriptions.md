# Prescriptions

Roadmap item 1 of Milestone 2. Doctors write prescriptions for their appointments; patients see them, follow their medicines day to day, and can print them.

## How it works

1. A patient has an appointment with a doctor. Once the appointment time has started (during the video call or after it), the doctor can write a prescription for it.
2. The doctor adds one or more medicines, plus an optional diagnosis and advice, and issues it. The patient gets an email (no medicine names in it) and sees it right away.
3. If the doctor made a mistake they can **edit** it, which issues a new version that replaces the old one, or **cancel** it with a reason the patient sees ("Stop taking this, I'm changing the dose").
4. The patient sees today's medicines on their overview, current medicines with days left, and every prescription they've had, each printable.

## Rules

| Case                                            | What happens                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Appointment not started yet                     | Can't prescribe; the doctor sees when they can.                                                                                            |
| During the call / after it (booked, completed)  | Can prescribe.                                                                                                                             |
| More than 14 days after the appointment started | Can't write or edit (book a follow-up instead). Cancelling is still allowed, for safety. `PRESCRIBE_WINDOW_DAYS` in the app and SQL match. |
| Appointment cancelled or no-show                | Can't prescribe.                                                                                                                           |
| Marking no-show after prescribing               | Blocked: if there's a prescription the patient attended. The no-show button is hidden and the database refuses it.                         |
| One appointment, several prescriptions          | Only one **active** prescription per appointment (unique index). Edits replace it; cancelled ones stay in history.                         |
| Two tabs editing at once                        | The second save is refused ("changed in another window, refresh") because each edit names the version it replaces.                         |
| Someone else's appointment or prescription      | Not found: RLS only returns rows where you're the patient or doctor, and the write functions check the caller is the appointment's doctor. |
| Patient tries to write                          | No insert/update grants on the tables; only the doctor-checked functions write.                                                            |
| Doctor profile changes later                    | Doctor name, specialization, license, clinic address and patient name are copied onto the prescription when issued.                        |
| Old link to a replaced version                  | The patient sees it marked "Updated" with a link to the latest version.                                                                    |

## Data

Migration `supabase/migrations/20261020120000_prescriptions.sql`:

- `prescriptions`: appointment, doctor, patient, `status` (`active` / `replaced` / `cancelled`), diagnosis (≤200), advice (≤1000), snapshots, `replaces_id`, `issued_at`, cancellation time and reason.
- `prescription_items` (1 to 20 per prescription): medicine (≤100), strength (≤40), form (tablet, capsule, syrup, injection, drops, cream, inhaler, sachet, other), dose (≤40, e.g. "1 tablet"), frequency (`daily`, `weekly`, `as_needed`), times of day (morning / afternoon / night; required unless as needed), food timing (any, before, after, with food), duration in days (1 to 365, empty = ongoing), instructions (≤300).
- RLS: read-only for the prescription's patient and doctor.
- `issue_prescription(appointment, items, diagnosis, advice, replaces)`: checks the caller is the appointment's doctor, the appointment state and window, validates items, replaces the active version atomically.
- `cancel_prescription(prescription, reason)`: doctor only, active only, reason required.
- `set_appointment_outcome` is updated to refuse no-show when an active prescription exists.

## Medicine course

A medicine's course starts on the day the prescription was issued (clinic timezone) and lasts `duration_days` days, or is ongoing. From that:

- **Current medicines**: from active prescriptions whose course hasn't ended, with days left.
- **Today's medicines** (patient overview): daily medicines every day; weekly ones on the same weekday they started; as-needed ones aren't scheduled.
- **Prescription status shown to the patient**: Active, Completed (every course has ended), or Cancelled.

## Screens

**Doctor**

- Appointment details (overview panel and appointments sheet): a Prescription section with the medicines issued and a button to write or view it; a hint when it's too early, too late, or not possible.
- `/doctor/appointments/[appointmentId]/prescription`: appointment context, then the form (new), or the issued prescription with Edit, Cancel and Print, plus any cancelled versions.
- Consultation page: "Prescription" opens that page in a new tab so the call keeps running.
- The form: add/remove medicines (up to 20), checks fields before sending, warns before leaving with unsaved changes.

**Patient**

- `/patient/prescriptions`: current medicines (dose times, food timing, days left) and all prescriptions with status.
- `/patient/prescriptions/[prescriptionId]`: the full prescription, printable.
- Overview: "Today's medicines" and the "Active medicines" stat use real data.
- Appointments: "View prescription" on appointments that have one.

## Emails

Sent to the patient after the response (a failed email never undoes the action), with no medicine names: issued, updated, and cancelled (with the doctor's reason).

## Verification codes (RX-03)

Every prescription version gets its own code, printed under a QR code at the foot of the printout. Anyone holding the paper (a pharmacy, an employer) checks it at `/verify`, by scanning or typing the code.

- **Code:** 12 characters of Crockford base32 (no I, L, O or U), 60 random bits from `gen_random_uuid()`, stored without dashes, shown as `XXXX-XXXX-XXXX`. Typing is forgiving: case, dashes and spaces don't matter, and I/L/O read as 1/1/0 (`private.normalize_verification_code`, `normalizeVerificationCode`). Column default `private.new_verification_code()`, unique index, existing rows backfilled.
- **QR:** holds only the link `SITE_URL/verify/<code>`, made with `bwip-js` (already used for sample labels) at error correction M. No personal data goes in the QR; the answer always comes from the database, so a cancelled prescription shows as cancelled even on an old printout.
- **What the page shows:** valid, replaced (ask for the latest) or cancelled; the issue date; the doctor's name, specialty and PMDC number; the patient's initials; the medicine names, strengths and forms. Never the full name, diagnosis, advice, dosing, remark or cancellation reason.
- **Access:** `verify_document` is granted only to `service_role`. The page calls it with the secret key after `isIpRateLimited(rateLimits.verifyIp)` (120 an hour per address), so the limit can't be skipped through the API. Guessing is impractical anyway at 60 bits. The page is `noindex`, and `/verify/*` sends `Referrer-Policy: no-referrer` so the code never leaks to another site. Codes are checked against prescriptions, then certificates.

## Medical certificates (RX-05)

A doctor issues one per appointment: sick leave (unfit from a start day to an end day) or fitness to resume (from a day), with an optional remark of up to 300 characters. Code in `src/features/certificates/`, table and functions in `*_document_verification.sql`.

- **Rules (`issue_medical_certificate`):** the caller is the appointment's doctor; the visit has started and isn't cancelled or a no-show (the visit is the assessment); same window as a prescription (up to 14 days after the start). Sick leave starts at most 3 days before the visit day and lasts at most 14 days; fitness starts between the visit day and 14 days after. Dates are days in the clinic's timezone. One active certificate per appointment; to change it, cancel it with a reason (`cancel_medical_certificate`) and issue a new one. Its code then shows as cancelled.
- **Data:** `medical_certificates` is clinical: the second-factor restrictive policy and write trigger, the `care_recipient_id` + `patient_id` foreign key to `care_recipients`, snapshots of the doctor (name, specialty, PMDC number, clinic) and the person treated, `assessed_on` (the visit day), its own verification code. Patients and doctors only read; a family member with a certificate can't be removed; a visit with an active certificate can't be marked a no-show.
- **Telling the patient:** an in-app notice on issue and on cancel, linking to `/patient/certificates/<id>`, and an audit entry. No email: the certificate itself is the thing to share.
- **Screens:** the doctor opens "Medical certificate" from the appointment details (`/doctor/appointments/[id]/certificate`): issue, print or cancel, plus cancelled ones. The patient finds them under Prescriptions and opens a printable page.

**Choices and sources**

- Backdating only as far as an assessment supports, and short first certificates with a review for longer illness: [GOV.UK fit note guide](https://www.gov.uk/government/publications/fit-note-guidance-for-healthcare-professionals/annex-a-fit-note-detailed-guide-for-healthcare-professionals-completing-the-form), [GPnotebook on backdating](https://gpnotebook.com/pages/general-practice/backdated-sick-note-fit-note), [BMA on issuing fit notes](https://www.bma.org.uk/advice-and-support/gp-practices/gp-service-provision/issuing-fit-notes). We chose 3 days back and 14 days at most.
- A certificate only after a consultation the doctor took part in: [DHA sick leave policy](https://dha.gov.ae/uploads/102024/Sick%20Leave%20policy-Final20241034414.pdf), [HPCSA guidance on medical certificates](https://www.hpcsa-blogs.co.za/hpcsa-guidance-on-medical-certificates/). We found no PMDC rule specific to certificates ([PM&DC ethics reforms](https://www.pmdc.pk/Documents/press/PM&DC%20REINFORCES%20ETHICS%20AND%20PATIENT%20SAFETY%20WITH%20LANDMARK%20REFORMS.pdf)), so the printout names the doctor's PMDC number and the visit date.
- A QR that holds only a link, checked against the live record, one code per document: [VA on QR codes and privacy](https://www.va.gov/minneapolis-health-care/stories/qr-code-enhances-privacy-and-convenience-for-prescriptions/), [OneDoc on Swiss e-prescriptions](https://info.onedoc.ch/en/?p=14589), [QR Codes Unlimited on prescription codes](https://qrcodesunlimited.com/academy/qr-codes-for-medical-prescriptions-and-pharmacy-pickups).

## What the printout carries (FIX-19)

Pharmacies expect the patient's age and gender, a child's weight, and the prescriber's name, registration and signature on a prescription. There's no single national rule in Pakistan; the fields follow what pharmacy guidance and prescription audits there list ([Dawn](https://www.dawn.com/news/1606904), [KP standard forms](https://propakistani.pk/2018/07/05/kpk-doctors-asked-to-use-standardized-prescription-forms/)), and paediatric prescribing guidance asks for weight on every child's prescription ([ACSQHC](https://www.safetyandquality.gov.au/sites/default/files/2024-11/paediatric-prescribing-position-statement.pdf)).

- When a version is issued, the trigger `snapshot_print_details` (`*_prescription_print_details.sql`) copies the treated person's age in months (`patient_age_months`, worked out in the doctor's timezone), `patient_gender`, and `patient_weight_kg` only when they're under 18, from their `care_recipients` row. Nothing is copied when the profile doesn't have it, and the printout leaves it out. Later profile edits don't change an issued version.
- Ages under 2 print in months, then in years (`formatAge`).
- The same trigger copies the doctor's approved `signature_path`. The printout shows that image above the doctor's name and PMDC number; prescriptions issued before a doctor has an approved signature print without one.

### Signatures

- Doctors upload a signature (PNG, JPG or WebP, up to 1 MB) on `/doctor/verification`, the same way as their documents: a signed upload link, `verifyUpload` (type from the bytes, metadata stripped), `mark_upload_checked`, then `save_doctor_signature`, which takes only a checked file at a path the app made. Files live in the private `doctor-documents` bucket as `<doctor id>/signature-<uuid>.<ext>`.
- Before approval the signature is one of the documents: `admin_review_doctor` refuses approval without one (`documents_missing`) and approving the doctor approves it. Sending one counts as a new submission (`details_changed` for an admin looking at the old one), and answers a request for more information.
- After approval a new signature waits in `pending_signature_path`, while the approved one keeps printing and the doctor stays listed. An admin approves it or asks for another with a note (`admin_review_signature`), from the doctor's page in the admin area; the queue marks these "New signature". Rejected doctors can't send one.
- Approved signature files are never deleted, because issued prescriptions point at them. Only a pending file that was replaced or turned down is deleted.
- Patients and doctors see the image on a 5-minute signed link made with the secret key, after the page has read the prescription on their own session (`getSignatureLink`).
- Every step is in the audit log: `doctor.signature_submitted`, `doctor.signature_approved`, `doctor.signature_needs_info`.

## Not included (later)

- The signature on medical certificates.

- Marking doses as taken (needs its own table; nothing is stored in the browser).
- Refill requests and pharmacy ordering from a prescription (waits for medicines ordering).
- A medicine database with autocomplete; names are typed freely.
