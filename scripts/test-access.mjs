// SEC-05, SEC-08 and PRV-01: checks the source for the access rules the
// database can't see. Design: `docs/access-rules.md`.
// Usage: npm run test:access   (no network, nothing real)

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// Each entry is a decision someone made, with the reason. Adding one is a
// review: check the file does what the reason says.

// Files that may use the secret key, and who is checked before they do.
const SECRET_KEY_FILES = {
  "src/lib/supabase/admin.ts": "Defines the client.",
  "src/lib/email-status.server.ts":
    "Runs after an emailed link checked out; clears that address's bounce.",
  "src/lib/mailer.server.ts":
    "Reads and updates only the do-not-send list for an email we are sending.",
  "src/lib/rate-limit.server.ts":
    "Counts a try against a hashed identifier; returns only yes or no.",
  "src/lib/security-events.server.ts":
    "Appends an event about the person who caused it.",
  "src/features/verification/data/verify-document.ts":
    "Public page, limited per address first; the function returns only what it may show.",
  "src/features/two-factor/lib/recovery-codes.ts":
    "Called by the two-factor actions for the signed-in person only.",
  "src/features/two-factor/actions/two-factor.ts":
    "The signed-in person's own factors, after a passed or limited code check.",
  "src/features/prescriptions/data/signature-link.ts":
    "Takes a prescription already read on the reader's own session.",
  "src/features/payments/lib/process-payments.server.ts":
    "Only the payments cron route, behind the cron secret.",
  "src/features/payments/lib/start-lab-checkout.server.ts":
    "After start_lab_payment accepts the patient on their own session.",
  "src/features/patient-documents/actions/delete-patient-document.ts":
    "Removes the path delete_patient_document hands back to its owner.",
  "src/features/patient-documents/actions/prepare-document-upload.ts":
    "requireRole patient; signs a link into their own folder.",
  "src/features/patient-documents/actions/save-patient-document.ts":
    "requireRole patient; the path must be one of theirs.",
  "src/features/notifications/lib/email-preferences.server.ts":
    "Yes or no for the other person, after the action itself was allowed.",
  "src/features/medicine-reminders/actions/unsubscribe.ts":
    "The emailed token is the permission, and only turns reminders off.",
  "src/features/lab-verification/actions/prepare-license-upload.ts":
    "Lab admin only; signs a link into the lab's own folder.",
  "src/features/lab-verification/actions/save-lab-verification.ts":
    "Lab admin only; the path must be in the lab's own folder.",
  "src/features/lab-staff/data/lab-staff.ts":
    "One invitation, read only once its emailed token checked out.",
  "src/features/lab-staff/actions/accept-lab-invite.ts":
    "The emailed token, used up once, names the account.",
  "src/features/lab-staff/actions/change-lab-staff-role.ts":
    "After set_lab_staff_role accepts the lab admin on their own session.",
  "src/features/lab-staff/actions/invite-lab-staff.ts":
    "Lab admin only; the database refuses an account that isn't theirs to invite.",
  "src/features/lab-staff/actions/remove-lab-staff.ts":
    "After remove_lab_staff accepts the lab admin on their own session.",
  "src/features/lab-reports/lib/open-lab-report.server.ts":
    "After the report row was read on the reader's own session.",
  "src/features/lab-reports/lib/sign-off-report.server.ts":
    "After the report row was read on the signer's own session.",
  "src/features/lab-reports/actions/prepare-report-upload.ts":
    "Lab permission, then the booking read on their own session.",
  "src/features/lab-reports/actions/publish-lab-report.ts":
    "Lab permission; the path must be in that booking's folder.",
  "src/features/doctor-verification/actions/prepare-document-uploads.ts":
    "Doctors only; signs links into their own folder.",
  "src/features/doctor-verification/actions/prepare-signature-upload.ts":
    "Doctors only; signs a link into their own folder.",
  "src/features/doctor-verification/actions/review-signature.ts":
    "After admin_review_signature accepts the admin on their own session.",
  "src/features/doctor-verification/actions/save-signature.ts":
    "Doctors only; the path must be in their own folder.",
  "src/features/doctor-verification/actions/save-verification-documents.ts":
    "Doctors only; the paths must be in their own folder.",
  "src/features/contact/actions/send-contact-message.ts":
    "Public form, bot check and limits first; only adds a message.",
  "src/features/auth/lib/auth-tokens.ts":
    "Creates and checks hashed single-use tokens; never returns a stored one.",
  "src/features/auth/lib/auth-users.ts":
    "Finds an account by email for the sign-in forms, which never say if one exists.",
  "src/features/auth/lib/create-account.ts":
    "Sign-up, after the bot check, limits and consent boxes.",
  "src/features/auth/actions/reset-password.ts":
    "The emailed token, used up once, names the account.",
  "src/app/auth/confirm/route.ts":
    "The emailed token, used up once, names the account.",
  "src/app/api/payments/webhook/[provider]/route.ts":
    "After the provider's signature on the raw body checks out.",
  "src/app/api/cron/medicine-reminders/route.ts": "Behind the cron secret.",
  "src/app/api/cron/appointment-reminders/route.ts": "Behind the cron secret.",
  "src/app/api/cron/account-deletions/route.ts": "Behind the cron secret.",
  "src/app/(dashboard)/patient/records/documents/[id]/route.ts":
    "After the document row was read on the patient's own session.",
};

// Server Actions with no rate limit.
const UNLIMITED_ACTIONS = {
  "src/features/video-call/actions/read-running-late.ts#readRunningLate":
    "Reads one row the caller's own session allows; asked once per reconnect.",
  "src/features/payments/actions/complete-test-checkout.ts#completeTestCheckout":
    "The test provider, which exists only in development.",
  "src/features/auth/actions/sign-out.ts#signOut":
    "Only ends the caller's own session.",
};

// What lets a request into each route handler.
const ROUTES = {
  "src/app/auth/confirm/route.ts":
    "Single-use emailed token, limited per address.",
  "src/app/api/payments/webhook/[provider]/route.ts":
    "The provider's signature.",
  "src/app/api/error-reports/route.ts":
    "Public, limited per address and by size; only our own Sentry project.",
  "src/app/api/cron/payments/route.ts": "The cron secret.",
  "src/app/api/cron/medicine-reminders/route.ts": "The cron secret.",
  "src/app/api/cron/appointment-reminders/route.ts": "The cron secret.",
  "src/app/api/cron/account-deletions/route.ts": "The cron secret.",
  "src/app/api/chat/route.ts":
    "A patient who accepted the AI notice, limited by hour and day.",
  "src/app/api/calls/[appointmentId]/ice-servers/route.ts":
    "can_join_call for that visit, limited per person.",
  "src/app/(dashboard)/patient/records/documents/[id]/route.ts":
    "requireRole patient, then their own row.",
  "src/app/(dashboard)/patient/lab-tests/reports/[id]/route.ts":
    "requireRole patient, then their own row.",
  "src/app/(dashboard)/lab/reports/[id]/route.ts":
    "requireLabMember reports.view, then a row of their lab.",
  "src/app/(dashboard)/doctor/lab-results/[id]/route.ts":
    "requireRole doctor, then a report they ordered.",
};

// Searches whose words go in the address, where browsers and logs keep them, so
// never a list of people. The patient search is a Server Action instead.
const SEARCHES_IN_URL = {
  "src/app/(dashboard)/lab/tests/page.tsx": "The lab's own price list.",
  "src/features/lab-tests/components/lab-test-directory.tsx":
    "The public test catalogue.",
};

// The secret key's value itself.
const SECRET_KEY_READERS = {
  "src/lib/env.server.ts": "Reads and checks the environment.",
  "src/lib/supabase/admin.ts": "Makes the client.",
  "src/lib/request-identity.server.ts": "Keys the hash of an IP address.",
};

// Code that runs only in the browser, where the log is the person's own.
const BROWSER_LOGS = {
  "src/app/error.tsx": "The error page.",
  "src/features/video-call/lib/call-connection.ts": "The call engine.",
};

// What the browser is asked to keep.
const BROWSER_STORAGE = {
  "src/components/providers/flash-toaster.tsx":
    "Clears the one-time message cookie, which never names anyone.",
};

let failures = 0;
let passes = 0;
function check(label, problems) {
  if (problems.length === 0) passes++;
  else failures++;
  console.log(`${problems.length ? "FAIL" : "PASS"}  ${label}`);
  for (const problem of problems) console.log(`        ${problem}`);
}

const paths = (await readdir("src", { recursive: true }))
  .filter((file) => /\.tsx?$/.test(file))
  .map((file) => join("src", file).replaceAll("\\", "/"));
const files = await Promise.all(
  paths.map(async (path) => ({ path, source: await readFile(path, "utf8") })),
);

// Listed but gone, or no longer needing its entry: the list must stay true.
const stale = (list, found) =>
  Object.keys(list)
    .filter((key) => !found.includes(key))
    .map((key) => `${key} is listed but no longer applies`);

const secretKeyFiles = files
  .filter(({ source }) => source.includes("createAdminClient("))
  .map(({ path }) => path);
check("every use of the secret key has been reviewed (SEC-08)", [
  ...secretKeyFiles.filter((path) => !SECRET_KEY_FILES[path]),
  ...stale(SECRET_KEY_FILES, secretKeyFiles),
]);

// A Server Action is a public endpoint, whatever page shows its button.
const LIMITER = /\b(isRateLimited|isIpRateLimited|checkSupportAdmin)\(/;
// Each top-level statement or function, with the name it declares.
const declarations = (source) =>
  source
    .split(/^(?=(?:export )?(?:const|(?:async )?function|type) )/m)
    .map((code) => ({
      code,
      exported: code.startsWith("export "),
      name: code.match(/^(?:export )?(?:const|(?:async )?function) (\w+)/)?.[1],
    }))
    .filter(({ name }) => name);
const unlimited = files
  .filter(({ source }) => /^["']use server["']/m.test(source))
  .flatMap(({ path, source }) => {
    const declared = declarations(source);
    // A helper in the same file may hold the limit.
    const helpers = declared
      .filter(({ code, exported }) => !exported && LIMITER.test(code))
      .map(({ name }) => name);
    const limited = (code) =>
      LIMITER.test(code) ||
      helpers.some((name) => new RegExp(`\\b${name}\\(`).test(code));
    return declared
      .filter(({ code, exported }) => exported && !limited(code))
      .map(({ name }) => `${path}#${name}`);
  });
check("every Server Action has a rate limit or a reason (SEC-05)", [
  ...unlimited.filter((action) => !UNLIMITED_ACTIONS[action]),
  ...stale(UNLIMITED_ACTIONS, unlimited),
]);

const routes = paths.filter((path) => path.endsWith("/route.ts"));
check("every route handler has been reviewed (SEC-05)", [
  ...routes.filter((path) => !ROUTES[path]),
  ...stale(ROUTES, routes),
]);

const review = (label, pattern, list) => {
  const found = files
    .filter(({ source }) => pattern.test(source))
    .map(({ path }) => path);
  check(label, [...found.filter((path) => !list[path]), ...stale(list, found)]);
};
review(
  "only reviewed files read the secret key's value (SEC-08)",
  /\bSUPABASE_SECRET_KEY\b|\bgetServerEnv\b/,
  SECRET_KEY_READERS,
);
review(
  "only reviewed searches go in the address (PRV-01)",
  /<SearchForm\b/,
  SEARCHES_IN_URL,
);
review(
  "nothing new is kept in the browser (PRV-01)",
  /\b(localStorage|sessionStorage|indexedDB)\b|document\.cookie/,
  BROWSER_STORAGE,
);

// An error's message can quote the value that failed, and its details the row.
// `errorText` removes the data; codes are always safe.
const UNSAFE_LOG =
  /\.(message|details|hint|stack)\b|[(,]\s*(error|err|cause|reason)\s*[,)]/;
const logs = files.flatMap(({ path, source }) =>
  [...source.matchAll(/console\.\w+\([\s\S]*?\);/g)].map(([call]) => ({
    path,
    unsafe: UNSAFE_LOG.test(call.replace(/errorText\([\w.]+\)/g, '""')),
  })),
);
const unsafeLogs = [
  ...new Set(logs.filter(({ unsafe }) => unsafe).map(({ path }) => path)),
];
check("logs carry fixed words, codes and errorText only (PRV-01)", [
  ...unsafeLogs.filter((path) => !BROWSER_LOGS[path]),
  ...stale(BROWSER_LOGS, unsafeLogs),
]);

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
