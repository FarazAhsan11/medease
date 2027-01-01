# Access rules (SEC-01, SEC-05, SEC-08, PRV-01, PRV-03)

Who can read and write what, where each rule is enforced, and the test that fails when one is broken.

## Writes (SEC-01)

Signed-in people and guests read tables; every write is a `SECURITY DEFINER` function that checks the caller. The one direct write is a doctor editing the unverified fields of their own profile (`doctor_profiles`, column grants).

Supabase used to give both API roles every right on each new table and view in `public`. Row level security stopped writes to tables. It doesn't stop writes to a view that runs as its owner (`security_invoker = false`), and Postgres passes a write on a simple view through to its table. The doctor and lab directories were such views, so anyone with the public key could have changed or deleted approved doctors and labs. `*_client_write_grants.sql` took every write right away from both roles, and new tables and views now start closed.

**A new table or view needs its own `grant select`**, to `authenticated` and, only for public listings, `anon`. Use `security_invoker = true` unless the view has to show a public part of a private table.

`npm run test:sql` fails if a role gets a write right, a table has no row level security, a `SECURITY DEFINER` function doesn't pin its `search_path`, or a guest can call a function that isn't on the list.

## Reads (PRV-03)

- Doctors read people they have a booking with that wasn't cancelled, and reports they ordered.
- Labs read their own bookings, and each role only its part (`docs/lab-staff.md`).
- Admins read no clinical table. They review doctors, labs and support tickets through functions that check the role and two-factor.
- Everyone reads the listings in `PUBLIC_READS` (`scripts/test-sql.mjs`): doctors, labs, tests, prices and opening hours.

The last group in `test:sql` signs in as a guest and as a new patient, doctor, lab and admin who have no link to anyone, reads every table and view, and fails if a row about someone else shows outside that list. A table with no rows fails too, because it would prove nothing. Each feature's own tests cover who can read a record they are linked to.

## The secret key (SEC-08)

It skips every rule above, so it is used only after the person has been checked, or by a job behind the cron secret that reads what it needs. `scripts/test-access.mjs` lists every file that uses it with the check that comes first. A file that isn't listed fails CI.

An upload's path must match the whole name we handed out (`src/lib/uploads/stored-path.ts`), not just start with the person's folder, so `..` can't lead out of it.

## Rate limits (SEC-05)

Every Server Action has a limit, because it is a public endpoint whatever page shows its button. The three without one are listed with the reason. Route handlers are listed with what lets a request in. Limits are set well above real use, in `src/lib/rate-limit.server.ts`.

## Patient data in logs, addresses and the browser (PRV-01)

- **Logs** carry fixed words, error codes and `errorText(error)` (`src/lib/error-text.ts`), which removes values, emails, phone numbers, dates and ids from an error's message. Never an error's `details`, which can quote the row.
- **Addresses** carry ids only. The doctor's patient search is a Server Action, so the name, email or phone number travels in the request body. The search stays in the page's memory: opening a chart and coming back shows the full list again. Searches for doctors, labs and tests stay in the address, since they can be shared and name no patient.
- **The browser** keeps nothing but the session cookies and a one-time message that names no one.
- **Error reports** are covered in `docs/error-tracking.md`.

`npm run test:access` checks the first three, along with the two sections above. An uncaught error still reaches the server log with its full message. Ours hold a table name and the database's message, and inputs are validated before they reach the database.

## Sources

- Supabase: [row level security and views](https://supabase.com/docs/guides/database/postgres/row-level-security), [default privileges of a new project](https://github.com/supabase/supabase/blob/master/docker/volumes/db/privileges.sql)
- OWASP: [data to exclude from logs](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
