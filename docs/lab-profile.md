# Lab profile, branches and going live (LAB-14)

A lab admin keeps the lab's public details, its branches and collection centres with opening hours, and its accreditations on `/lab/profile`. Patients and guests see them on the public lab page `/labs/[labId]`, with the lab's tests, packages, prices and home collection cities. A lab visit is booked at one branch, on a day it opens. A setup checklist on the lab overview says what's left before the lab is listed.

## Choices

**Branches are places a patient can walk into.** Each has a name, a kind (branch or collection centre), a street address, area and city (the same city list as patient addresses, `private.cities()`), an optional phone, optional map coordinates and weekly opening hours (up to 3 ranges a day, as doctors' and collection hours). Collection centres in Pakistan draw samples and send them to the main lab; for the patient both are a place to visit, so the kind is a label only. A lab has at most 50.

**Map links, no map service.** The page links to Google Maps through a [Maps URL](https://developers.google.com/maps/documentation/urls/get-started) (`/maps/search/?api=1&query=...`), which needs no API key, as home collection does. When the lab has entered coordinates the link uses them; otherwise it searches the address. Labs paste coordinates as `31.5204, 74.3587`, which Google Maps shows when you press on a spot. Share links (`maps.app.goo.gl`) can't be read without following a redirect, so they aren't accepted. No map is embedded: an embed would load a third party on every page view.

**A lab visit picks a branch and a day it opens.** `book_lab_test` takes `p_branch_id`. A trigger on `lab_bookings` (`private.check_lab_visit_branch`) checks every new lab visit and every new day: the branch is the lab's, listed, open that weekday, and for today still open later. It also copies the branch's name, address and phone onto the booking, so the lab and patient see where to go even if the branch changes later. Rescheduling goes through the same trigger. A lab with one listed branch can be booked without naming it. Bookings made before branches keep `branch_id` null and the lab's address.

**Closing a branch.** A lab can unlist a branch (new visits stop, booked ones stay) or delete one with no visits still to come (`branch_has_bookings`). Changing hours never moves booked visits; the lab sees them in its list and calls the patient.

**Accreditations are checked before they show.** A lab adds the body (PNAC, CAP, JCI or other), the standard (ISO 15189 by default), the certificate number and the expiry date. It shows publicly only after an admin approves it and until it expires. In Pakistan, ISO 15189 accreditation is granted by PNAC, which publishes every accredited lab with its number (ML-…) and validity on [its active list](https://pnac.gov.pk/Medical-Laboratories/Active), so an admin checks the number there; no certificate file is needed. Any change sends it back for review. The lab admin gets a notice of the decision.

**Going live needs a branch with hours.** `lab_directory` lists a lab once an admin has approved it, its email is confirmed and it has at least one listed branch with opening hours, so a patient never books a visit with nowhere to go. Tests and home collection are on the checklist but don't hold the lab back: a lab without tests shows that it has none listed. `get_lab_setup` answers the checklist in one call.

**Lab details.** The admin edits the contact person, phone and a short "about" (600 characters) through `save_lab_details`. The lab's name is what an admin checked against the licence, so it can change only while the lab is under review; after that it goes through support. The mock "Services" toggles and logo button are gone: home collection has its own page, and every report is online.

**The public page.** `/labs/[labId]` is a server page any visitor can open: name, verified mark, current accreditations, about, branches with hours, phone and map link, home collection cities and fees, and the tests and packages with prices. **Book** goes to the patient's booking page, or to log in for guests. It carries `DiagnosticLab` structured data with each branch's address and `openingHoursSpecification` ([schema.org](https://schema.org/OpeningHoursSpecification)). Labs link to it from the compare page and the booking page.

## Rules

- **Tables**: `lab_branches`, `lab_branch_hours` (with `lab_id`, so policies read it directly), `lab_accreditations`. The lab reads its own through `(select private.current_lab_id())`; every write goes through a function that starts with `private.lab_caller('profile')`. Admins read accreditations.
- **Writes**: `save_lab_details`, `save_lab_branch` (the branch and its week in one call), `delete_lab_branch`, `save_lab_accreditation`, `delete_lab_accreditation`, `admin_review_lab_accreditation`. Each is audited (ids only) and limited by `rateLimits.catalogUser`, the same budget as the test catalog and home collection setup.
- **Public reads**: `lab_directory_branches`, `lab_directory_branch_hours` and `lab_directory_accreditations`, for labs in `lab_directory` only, readable by guests.
- **Bookings**: `lab_bookings.branch_id` (set null if a past branch is deleted) and `branch_name`.
- **Indexes**: branches `(lab_id, name)` unique, hours `(branch_id, weekday)`, accreditations `(lab_id)` and the admin queue `(updated_at)` partial on pending, since an edit sends an accreditation back.
- **App**: `src/features/lab-profile/`. The lab admin edits it on `/lab/profile` and `/lab/profile/branches/…`; the setup checklist sits on the `/lab` overview until the lab is live. Admins review accreditations on each lab's review page, with a queue on `/admin/labs`.
- **Seed**: these tables give no rights to the secret key, so `npm run db:seed` can't add branches. The demo lab adds its branch on `/lab/profile`, and stays off the directory until it does.
