// OBS-01: checks that error reports leave without anyone's data.
// Usage: npm run test:errors   (no network, nothing real)

import { createBudget } from "../src/lib/error-tracking/budget.ts";
import {
  scrubEvent,
  scrubPath,
  scrubText,
  scrubUrl,
} from "../src/lib/error-tracking/scrub.ts";

let failures = 0;
function check(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n  got      ${actual}\n  expected ${expected}`}`,
  );
}

const ID = "3f2b8c1e-5a4d-4c6b-9e7f-0a1b2c3d4e5f";

const texts = [
  // Still useful afterwards.
  [
    "Cannot read properties of undefined (reading 'name')",
    "Cannot read properties of undefined (reading name)",
  ],
  ["Claiming reminders failed: 42501", "Claiming reminders failed: 42501"],
  [
    'duplicate key value violates unique constraint "patients_phone_key"',
    "duplicate key value violates unique constraint patients_phone_key",
  ],
  [
    "Couldn't load, and that wasn't expected",
    "Couldn't load, and that wasn't expected",
  ],
  // Data removed.
  [
    `Unexpected token 'A', "{"name":"Ali Khan"}" is not valid JSON`,
    "Unexpected token [removed], [removed] is not valid JSON",
  ],
  ['Bad value "Ali Kh', "Bad value [removed]"],
  ["Unknown medicine 'Ali's tablets'", "Unknown medicine [removed]"],
  ["No user ali.khan@example.com found", "No user [removed] found"],
  ["Mail to <ali@example.com> refused", "Mail to <[removed]> refused"],
  ["Call +92 300 1234567 now", "Call [removed] now"],
  ["CNIC 42101-1234567-1 taken", "CNIC [removed] taken"],
  ["Born 1990-04-12", "Born [removed]"],
  ["Key (name)=(Ali Khan) exists", "Key (name)=([removed]) exists"],
  [
    "Failing row contains (1, Ali Khan, diabetes).",
    "Failing row contains ([removed]).",
  ],
  ["Visit “Ali Khan” is gone", "Visit [removed] is gone"],
  ["Request /verify/ABCD2345 failed", "Request /verify/[id] failed"],
  [`GET /patient/visits/${ID}?q=Ali failed`, "GET /patient/visits/[id] failed"],
  ["Opening search?q=Ali failed", "Opening search failed"],
  ["Not and/or N/A 3/4", "Not and/or N/A 3/4"],
  [`Visit ${ID} missing`, "Visit [id] missing"],
  ["Token eyJhbGciOiJIUzI1NiJ9abcdef bad", "Token [removed] bad"],
  [
    "Minified React error #418; visit https://react.dev/errors/418?args[]=Ali for more",
    "Minified React error #418; visit https://react.dev/errors/[id] for more",
  ],
];
for (const [input, expected] of texts)
  check(`text: ${input.slice(0, 50)}`, scrubText(input), expected);

check(
  "path keeps the route, drops ids and the query",
  scrubPath(`/patient/lab-reports/${ID}?person=Ali`),
  "/patient/lab-reports/[id]",
);
check(
  "path hides a verification code made of letters",
  scrubPath("/verify/abcdefgh"),
  "/verify/[id]",
);
check(
  "url drops a reset token",
  scrubUrl("https://medease.pk/reset-password?token=secret#x"),
  "https://medease.pk/reset-password",
);

// Long text must not hold up the server.
for (const long of [
  "x".repeat(200_000),
  "a-".repeat(100_000),
  "a1 ".repeat(70_000),
]) {
  const start = performance.now();
  const { length } = scrubText(long);
  check(
    `long text (${long.slice(0, 3)}) is short and quick`,
    length <= 500 && performance.now() - start < 200,
    true,
  );
}

const allow = createBudget(5);
const allowed = (error, times) =>
  Array.from({ length: times }, () => allow(error)).filter(Boolean).length;
check("budget: a repeated error is sent 3 times", allowed("a", 50), 3);
check("budget: another error still gets through", allowed("b", 1), 1);
check("budget: the total is capped", allowed("c", 3), 1);

// Everything an SDK could attach, each holding the same marker.
const SECRET = "Ali-Khan-diabetes";
const scrubbed = scrubEvent({
  type: undefined,
  event_id: "1",
  message: `Failed for "${SECRET}"`,
  transaction: `GET /patient/appointments/[appointmentId]`,
  user: { id: SECRET, email: SECRET, ip_address: SECRET },
  extra: { arguments: [SECRET] },
  contexts: { state: { value: SECRET } },
  breadcrumbs: [{ message: SECRET }],
  server_name: SECRET,
  tags: { digest: "123", other: SECRET },
  request: {
    url: `https://medease.pk/patient/${ID}?q=${SECRET}`,
    query_string: SECRET,
    cookies: { session: SECRET },
    data: SECRET,
    headers: { Referer: SECRET, Cookie: SECRET, "User-Agent": "Chrome" },
  },
  exception: {
    values: [
      {
        type: "Error",
        value: `Bad "${SECRET}"`,
        mechanism: { type: "generic", handled: false, data: { a: SECRET } },
        stacktrace: {
          frames: [
            {
              filename: `https://medease.pk/patient/${ID}?q=${SECRET}`,
              function: "save",
              lineno: 3,
              vars: { patient: SECRET },
              context_line: SECRET,
              pre_context: [SECRET],
              post_context: [SECRET],
            },
            { filename: "app:///_next/static/chunks/0a1b.js", lineno: 1 },
          ],
        },
      },
    ],
  },
});
const sent = JSON.stringify(scrubbed);
check("event: the marker is gone everywhere", sent.includes(SECRET), false);
check("event: ids are gone from addresses", sent.includes(ID), false);
check(
  "event: the route is kept",
  scrubbed.transaction,
  "GET /patient/appointments/[appointmentId]",
);
check("event: our tags are kept", scrubbed.tags.digest, "123");
check(
  "event: a build file keeps its name for the source map",
  scrubbed.exception.values[0].stacktrace.frames[1].filename,
  "app:///_next/static/chunks/0a1b.js",
);

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
