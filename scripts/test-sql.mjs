// Tests for the migrations and every database rule (QA-02).
// Usage: npm run test:sql
//
// Applies every migration to a fresh throwaway Postgres (see
// scripts/lib/test-database.mjs), then calls each function as a guest, a patient,
// a doctor, an admin or the secret key would. Needs no Docker, no network and no
// Supabase project, and touches nothing real. `npm run test:db` is the other half:
// it covers what needs real Supabase services (Auth, two-factor, Storage).
//
// The last section fails if a `raise exception` in any function has no test, so a
// new refusal can't ship unchecked.

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import {
  callAs,
  createOlderDatabase,
  createTestDatabase,
} from "./lib/test-database.mjs";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TAG = "SQL-TEST";

const { db } = await createTestDatabase().catch((error) => {
  console.error(`FAIL  the migrations don't apply: ${error.message}`);
  process.exit(1);
});

let passes = 0;
let failures = 0;
const refusalsSeen = new Set();

function check(label, ok, note = "") {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${note ? `  (${note})` : ""}`);
}

const section = (title) => console.log(`\n== ${title} ==`);

// Calls a database function the way the API does, with named arguments.
async function rpc(caller, fn, args = {}, schema = "public") {
  const names = Object.keys(args);
  const list = names.map((name, index) => `${name} => $${index + 1}`);
  const result = await callAs(
    db,
    caller,
    `select * from ${schema}.${fn}(${list.join(", ")})`,
    names.map((name) => args[name]),
  );
  return { ...result, fn };
}

const as = (caller, sql, params) => callAs(db, caller, sql, params);

// The function raised this exact code.
function refused(label, result, code) {
  if (result.fn) refusalsSeen.add(`${result.fn}:${code}`);
  check(
    label,
    result.error?.message === code,
    result.error?.message ?? "no error",
  );
}

// The caller has no rights at all, so PostgreSQL itself stopped them.
function denied(label, result) {
  check(
    label,
    result.error?.code === "42501",
    result.error?.code ?? "no error",
  );
}

function succeeded(label, result) {
  check(label, !result.error, result.error?.message ?? "");
}

function overlapRefused(label, result, constraint) {
  check(
    label,
    result.error?.code === "23P01" && result.error.message.includes(constraint),
    result.error?.code ?? "no error",
  );
}

// Fixtures, written directly as the database owner ----------------------------

async function createUser(role, { confirmed = true, consented = true } = {}) {
  const email = `${randomUUID()}@example.invalid`;
  const { rows } = await db.query(
    `insert into auth.users (email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
     values ($1, $2, $3, $4) returning id`,
    [email, confirmed ? new Date() : null, { role }, { full_name: TAG }],
  );
  // Booking needs this, so it's the normal case for a patient.
  if (role === "patient" && consented) {
    await db.query(
      `insert into public.user_consents (user_id, document, version)
       values ($1, 'telemedicine-consent', '1.0')`,
      [rows[0].id],
    );
  }
  // The app won't let these roles past two-factor, so that's the normal case;
  // tests for the rule itself ask for aal1.
  const aal = ["doctor", "lab", "admin"].includes(role) ? "aal2" : "aal1";
  return { id: rows[0].id, role, email, aal };
}

async function createPatient() {
  const user = await createUser("patient");
  await db.query(
    `insert into public.patient_profiles (id, first_name, last_name, phone)
     values ($1, 'Sql', 'Patient', '+923000000000')`,
    [user.id],
  );
  return user;
}

async function createDoctor({
  status = "approved",
  confirmed = true,
  accepting = true,
  documents = false,
} = {}) {
  const user = await createUser("doctor", { confirmed });
  const file = (name) => (documents ? `${user.id}/${name}` : null);

  await db.query(
    `insert into public.doctor_profiles (
       id, first_name, last_name, phone, age, gender, specialization,
       license_number, clinic_address, accepting_appointments,
       verification_status, photo_path, license_document_path, degree_path,
       pending_signature_path
     ) values ($1, 'Sql', 'Doctor', '+923000000000', 40, 'Other', $2, $2, $2,
       $3, $4, $5, $6, $7, $8)`,
    [
      user.id,
      TAG,
      accepting,
      status,
      file("photo.jpg"),
      file("license.pdf"),
      file("degree.pdf"),
      file("signature.png"),
    ],
  );

  for (let weekday = 0; weekday < 7; weekday++) {
    await db.query(
      `insert into public.doctor_availability (doctor_id, weekday, start_time, end_time)
       values ($1, $2, '09:00', '17:00')`,
      [user.id, weekday],
    );
  }

  return user;
}

async function createAppointment(doctor, patient, fields = {}) {
  const {
    from = 60,
    to = from + 30,
    status = "booked",
    email = patient.email,
  } = fields;
  const now = Date.now();
  const { rows } = await db.query(
    `insert into public.appointments (
       doctor_id, patient_id, starts_at, ends_at, status, doctor_name,
       doctor_specialization, consultation_fee, timezone, patient_name, patient_email
     ) values ($1, $2, $3, $4, $5, $6, $6, 0, 'Asia/Karachi', $6, $7) returning id`,
    [
      doctor.id,
      patient.id,
      new Date(now + from * MINUTE),
      new Date(now + to * MINUTE),
      status,
      TAG,
      email,
    ],
  );
  return rows[0].id;
}

const appointmentRow = async (id) =>
  (await db.query(`select * from public.appointments where id = $1`, [id]))
    .rows[0];

const slotsOf = async (doctorId) => {
  const { data, error } = await rpc(null, "get_doctor_slots", {
    p_doctor_id: doctorId,
    p_days: 30,
  });
  if (error) throw new Error(`slots: ${error.message}`);
  return data;
};

const isListed = async (doctorId) => {
  const { data, error } = await as(
    null,
    `select id from public.doctor_directory where id = $1`,
    [doctorId],
  );
  if (error) throw new Error(`directory: ${error.message}`);
  return data.length === 1;
};

const hoursOf = async (doctorId) =>
  (
    await db.query(
      `select weekday, start_time, end_time from public.doctor_availability
       where doctor_id = $1 order by weekday, start_time`,
      [doctorId],
    )
  ).rows;

const doctorRow = async (id) =>
  (await db.query(`select * from public.doctor_profiles where id = $1`, [id]))
    .rows[0];

const medicine = (fields = {}) => ({
  medicine: "Amoxicillin",
  strength: "500 mg",
  form: "capsule",
  dose: "1 capsule",
  frequency: "daily",
  dose_times: ["morning", "night"],
  meal: "after_food",
  duration_days: 5,
  ...fields,
});

const startedVisit = (doctor, patient, fields) =>
  createAppointment(doctor, patient, { from: -30, to: 0, ...fields });

const issue = (caller, appointmentId, fields = {}) =>
  rpc(caller, "issue_prescription", {
    p_appointment_id: appointmentId,
    p_items: [medicine()],
    ...fields,
  });

const issued = (result) => result.data?.[0]?.issue_prescription;

// Tests -----------------------------------------------------------------------

async function testDirectory({ patient }) {
  section("Who is listed (ADM-03, DIR-02, FIX-12)");

  const approved = await createDoctor();
  const hidden = {
    pending: await createDoctor({ status: "pending" }),
    "needing more information": await createDoctor({ status: "needs_info" }),
    rejected: await createDoctor({ status: "rejected" }),
    "without a confirmed email": await createDoctor({ confirmed: false }),
  };

  check("an approved doctor is listed", await isListed(approved.id));
  check(
    "an approved doctor has slots",
    (await slotsOf(approved.id)).length > 0,
  );

  for (const [label, doctor] of Object.entries(hidden)) {
    check(`a doctor ${label} isn't listed`, !(await isListed(doctor.id)));
    check(
      `a doctor ${label} has no slots`,
      (await slotsOf(doctor.id)).length === 0,
    );
    refused(
      `a doctor ${label} can't be booked`,
      await rpc(patient, "book_appointment", {
        p_doctor_id: doctor.id,
        p_starts_at: new Date(Date.now() + 2 * DAY),
      }),
      "doctor_not_found",
    );
  }

  succeeded(
    "the secret key can read the directory",
    await as(
      { role: "service_role" },
      `select id from public.doctor_directory limit 1`,
    ),
  );
  denied(
    "guests can't read doctor profiles",
    await as(null, `select id from public.doctor_profiles`),
  );
}

async function testBooking({ patient, secondPatient, thirdPatient }) {
  section("Booking (APT-01, FIX-08)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const paused = await createDoctor({ accepting: false });
  const [first, second] = await slotsOf(doctor.id);
  const book = (caller, doctorId, startsAt, reason) =>
    rpc(caller, "book_appointment", {
      p_doctor_id: doctorId,
      p_starts_at: startsAt,
      p_reason: reason,
    });

  const booked = await book(
    patient,
    doctor.id,
    first.starts_at,
    `  ${"x".repeat(600)}  `,
  );
  succeeded("a patient books an open slot", booked);
  const row = booked.data?.[0]?.book_appointment;
  check(
    "the booking snapshots the doctor and the patient",
    row?.doctor_name === "Dr. Sql Doctor" &&
      row?.patient_name === "Sql Patient" &&
      row?.patient_email === patient.email &&
      row?.doctor_email === doctor.email,
  );
  check("the reason is trimmed to 500", row?.reason?.length === 500);

  refused(
    "a doctor can't book",
    await book(doctor, doctor.id, second.starts_at),
    "not_patient",
  );
  denied("a guest can't book", await book(null, doctor.id, second.starts_at));
  refused(
    "a second patient can't take the same slot",
    await book(secondPatient, doctor.id, first.starts_at),
    "slot_taken",
  );
  refused(
    "one upcoming visit per doctor",
    await book(patient, doctor.id, second.starts_at),
    "already_booked_with_doctor",
  );
  refused(
    "a patient can't be in two places",
    await book(patient, otherDoctor.id, first.starts_at),
    "patient_time_conflict",
  );
  refused(
    "a time that isn't a slot is refused",
    await book(
      secondPatient,
      doctor.id,
      new Date(Date.parse(first.starts_at) + 7 * MINUTE),
    ),
    "slot_unavailable",
  );
  refused(
    "a slot in the past is refused",
    await book(secondPatient, doctor.id, new Date(Date.now() - DAY)),
    "slot_unavailable",
  );
  refused(
    "a paused doctor can't be booked",
    await book(patient, paused.id, first.starts_at),
    "not_accepting",
  );

  section("One booking horizon (FIX-10)");
  const farDoctor = await createDoctor();
  // Days from the doctor's today to their last slot, and how many days have slots.
  const reach = async (days) =>
    (
      await db.query(
        `select max((s.starts_at at time zone d.timezone)::date
                  - (now() at time zone d.timezone)::date) as last_day
         from public.get_doctor_slots($1, $2) s, public.doctor_profiles d
         where d.id = $1`,
        [farDoctor.id, days],
      )
    ).rows[0].last_day;
  const localNine = async (dayOffset) =>
    (
      await db.query(
        `select (((now() at time zone timezone)::date + $2::int) + time '09:00')
                  at time zone timezone as at
         from public.doctor_profiles where id = $1`,
        [farDoctor.id, dayOffset],
      )
    ).rows[0].at;

  const { data: listedHorizon } = await as(
    null,
    `select booking_horizon_days from public.doctor_directory where id = $1`,
    [farDoctor.id],
  );
  check(
    "the directory shows a 14-day horizon by default",
    listedHorizon?.[0]?.booking_horizon_days === 14,
  );
  check("slots run to the horizon's last day", (await reach(null)) === 13);
  check(
    "asking for more days than the horizon gets the horizon",
    (await reach(30)) === 13,
  );
  check("asking for fewer days gets fewer", (await reach(3)) === 2);
  refused(
    "a slot past the horizon can't be booked",
    await book(secondPatient, farDoctor.id, await localNine(20)),
    "slot_unavailable",
  );

  await db.query(
    `update public.doctor_profiles set booking_horizon_days = 30 where id = $1`,
    [farDoctor.id],
  );
  check("a longer horizon shows more days", (await reach(null)) === 29);
  succeeded(
    "and a slot inside it can be booked",
    await book(secondPatient, farDoctor.id, await localNine(20)),
  );

  for (const days of [0, 61]) {
    const outOfRange = await db
      .query(
        `update public.doctor_profiles set booking_horizon_days = $2 where id = $1`,
        [farDoctor.id, days],
      )
      .then(
        () => "",
        (error) => error.message,
      );
    check(
      `a horizon of ${days} days is refused`,
      outOfRange.includes("doctor_profiles_booking_horizon_days_check"),
      outOfRange,
    );
  }
  denied(
    "a doctor can't change their horizon directly yet",
    await as(
      farDoctor,
      `update public.doctor_profiles set booking_horizon_days = 60 where id = $1`,
      [farDoctor.id],
    ),
  );

  denied(
    "a patient can't write an appointment directly",
    await as(
      patient,
      `update public.appointments set status = 'completed' where patient_id = $1`,
      [patient.id],
    ),
  );

  section("Overlaps stay impossible (FIX-08)");

  const free = await slotsOf(otherDoctor.id);
  const start = free.findIndex((slot, index) => {
    const run = free.slice(index, index + 4);
    return (
      run.length === 4 &&
      run.every(
        (item, offset) =>
          !item.is_booked &&
          (offset === 0 ||
            Date.parse(run[offset - 1].ends_at) === Date.parse(item.starts_at)),
      )
    );
  });
  const [before, startsIn, endsIn, after] = free.slice(start, start + 4);
  const length = Date.parse(startsIn.ends_at) - Date.parse(startsIn.starts_at);
  const from = Date.parse(startsIn.starts_at) + length / 2;
  const insertAt = (doctorId, patientId, startMs, endMs) =>
    db
      .query(
        `insert into public.appointments (
           doctor_id, patient_id, starts_at, ends_at, doctor_name,
           doctor_specialization, consultation_fee, timezone, patient_name, patient_email
         ) values ($1, $2, $3, $4, $5, $5, 0, 'UTC', $5, $5) returning id`,
        [doctorId, patientId, new Date(startMs), new Date(endMs), TAG],
      )
      .then(
        ({ rows }) => ({ data: rows, error: null }),
        (error) => ({
          data: null,
          error: { message: error.message, code: error.code },
        }),
      );

  const straddling = await insertAt(
    otherDoctor.id,
    patient.id,
    from,
    from + length,
  );
  succeeded("a booking across two slots is stored", straddling);

  const stateOf = (rows, slot) =>
    rows.find((item) => item.starts_at.getTime() === slot.starts_at.getTime())
      ?.is_booked;
  let rows = await slotsOf(otherDoctor.id);
  check("the slot it starts in shows booked", stateOf(rows, startsIn) === true);
  check("the slot it ends in shows booked", stateOf(rows, endsIn) === true);
  check("the slot before stays free", stateOf(rows, before) === false);
  check("the slot after stays free", stateOf(rows, after) === false);

  overlapRefused(
    "the database refuses an overlap for the doctor",
    await insertAt(
      otherDoctor.id,
      thirdPatient.id,
      from + 5 * MINUTE,
      from + length + 5 * MINUTE,
    ),
    "appointments_doctor_no_overlap",
  );
  overlapRefused(
    "the database refuses an overlap for the patient",
    await insertAt(
      doctor.id,
      patient.id,
      from + 5 * MINUTE,
      from + length + 5 * MINUTE,
    ),
    "appointments_patient_no_overlap",
  );
  succeeded(
    "a back-to-back booking is allowed",
    await insertAt(
      otherDoctor.id,
      thirdPatient.id,
      from + length,
      from + 2 * length,
    ),
  );

  await db.query(
    `update public.appointments set status = 'cancelled' where id = $1`,
    [straddling.data[0].id],
  );
  rows = await slotsOf(otherDoctor.id);
  check("cancelling frees the slot", stateOf(rows, startsIn) === false);
}

async function testCancel({ patient, secondPatient }) {
  section("Cancelling (APT-02)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const cancel = (caller, id, reason) =>
    rpc(caller, "cancel_appointment", {
      p_appointment_id: id,
      p_reason: reason,
    });

  const mine = await createAppointment(doctor, patient);
  denied("a guest can't cancel", await cancel(null, mine));
  refused(
    "a third user can't cancel it",
    await cancel(secondPatient, mine),
    "appointment_not_found",
  );
  refused(
    "another doctor can't cancel it",
    await cancel(otherDoctor, mine),
    "appointment_not_found",
  );
  refused(
    "an unknown appointment is refused",
    await cancel(patient, randomUUID()),
    "appointment_not_found",
  );

  const byPatient = await cancel(patient, mine, `  ${"y".repeat(600)}  `);
  succeeded("the patient cancels", byPatient);
  const row = await appointmentRow(mine);
  check(
    "it records who, when and why",
    row.status === "cancelled" &&
      row.cancelled_by === "patient" &&
      row.cancelled_at !== null &&
      row.cancellation_reason?.length === 500,
  );
  check(
    "the app gets the doctor's address for the email",
    byPatient.data?.[0]?.cancel_appointment?.doctor_email === doctor.email,
  );
  refused(
    "it can't be cancelled twice",
    await cancel(patient, mine),
    "not_cancellable",
  );

  const byDoctor = await createAppointment(doctor, patient, { from: 120 });
  succeeded("the doctor cancels", await cancel(doctor, byDoctor, "   "));
  const doctorRowAfter = await appointmentRow(byDoctor);
  check(
    "it records the doctor, and a blank reason stays empty",
    doctorRowAfter.cancelled_by === "doctor" &&
      doctorRowAfter.cancellation_reason === null,
  );

  const started = await startedVisit(doctor, patient);
  refused(
    "a started visit can't be cancelled",
    await cancel(patient, started),
    "already_started",
  );

  const completed = await createAppointment(doctor, patient, {
    from: 240,
    status: "completed",
  });
  refused(
    "a completed visit can't be cancelled",
    await cancel(patient, completed),
    "not_cancellable",
  );
}

async function testOutcome({ patient, secondPatient }) {
  section("Outcomes (APT-03)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const setOutcome = (caller, id, status) =>
    rpc(caller, "set_appointment_outcome", {
      p_appointment_id: id,
      p_status: status,
    });

  const visit = await startedVisit(doctor, patient);
  denied(
    "a guest can't set an outcome",
    await setOutcome(null, visit, "completed"),
  );
  refused(
    "the patient can't set an outcome",
    await setOutcome(patient, visit, "completed"),
    "appointment_not_found",
  );
  refused(
    "another doctor can't set an outcome",
    await setOutcome(otherDoctor, visit, "completed"),
    "appointment_not_found",
  );
  refused(
    "an unknown outcome is refused",
    await setOutcome(doctor, visit, "cancelled"),
    "invalid_status",
  );
  refused(
    "a third user can't set an outcome",
    await setOutcome(secondPatient, visit, "no_show"),
    "appointment_not_found",
  );

  succeeded(
    "the doctor marks it completed",
    await setOutcome(doctor, visit, "completed"),
  );
  check(
    "the outcome is saved",
    (await appointmentRow(visit)).status === "completed",
  );
  const firstMark = (await appointmentRow(visit)).outcome_set_at;
  check("the time of the mark is kept", firstMark !== null);

  section("Correcting an outcome (FIX-13)");

  succeeded(
    "setting the same outcome again changes nothing",
    await setOutcome(doctor, visit, "completed"),
  );
  succeeded(
    "within 24 hours the doctor changes it to a no-show",
    await setOutcome(doctor, visit, "no_show"),
  );
  const corrected = await appointmentRow(visit);
  check(
    "the change is saved and the 24 hours still run from the first mark",
    corrected.status === "no_show" &&
      corrected.outcome_set_at.getTime() === firstMark.getTime(),
  );
  succeeded(
    "and back to completed",
    await setOutcome(doctor, visit, "completed"),
  );
  refused(
    "another doctor can't change it",
    await setOutcome(otherDoctor, visit, "no_show"),
    "appointment_not_found",
  );
  const outcomeAudits = (
    await db.query(
      `select action, details from public.audit_log
       where target_id = $1 and action like 'appointment.outcome%' order by id`,
      [visit],
    )
  ).rows;
  check(
    "every mark and change is logged, the repeat isn't",
    outcomeAudits.map((row) => row.action).join() ===
      "appointment.outcome_set,appointment.outcome_changed,appointment.outcome_changed" &&
      outcomeAudits[1].details.from === "completed" &&
      outcomeAudits[1].details.to === "no_show",
    JSON.stringify(outcomeAudits),
  );

  await db.query(
    `update public.appointments set outcome_set_at = now() - interval '25 hours'
     where id = $1`,
    [visit],
  );
  refused(
    "after 24 hours the outcome is locked",
    await setOutcome(doctor, visit, "no_show"),
    "outcome_locked",
  );

  const cancelledVisit = await createAppointment(doctor, patient, {
    from: -60,
    status: "cancelled",
  });
  refused(
    "a cancelled visit gets no outcome",
    await setOutcome(doctor, cancelledVisit, "completed"),
    "not_open",
  );

  const summarised = await createAppointment(doctor, patient, {
    from: -330,
    to: -300,
  });
  succeeded(
    "a visit with a summary is marked completed",
    await setOutcome(doctor, summarised, "completed"),
  );
  succeeded(
    "the summary is written",
    await rpc(doctor, "save_visit_summary", {
      p_appointment_id: summarised,
      p_advice: "Rest",
    }),
  );
  refused(
    "a visit with a summary can't become a no-show",
    await setOutcome(doctor, summarised, "no_show"),
    "has_visit_summary",
  );

  const upcoming = await createAppointment(doctor, patient, { from: 120 });
  refused(
    "a visit that hasn't started has no outcome",
    await setOutcome(doctor, upcoming, "completed"),
    "not_started",
  );

  const missed = await createAppointment(doctor, patient, {
    from: -120,
    to: -90,
  });
  succeeded(
    "the doctor marks a no-show",
    await setOutcome(doctor, missed, "no_show"),
  );

  const prescribed = await createAppointment(doctor, patient, {
    from: -240,
    to: -210,
  });
  succeeded("a prescription is issued", await issue(doctor, prescribed));
  refused(
    "a prescribed patient can't be a no-show",
    await setOutcome(doctor, prescribed, "no_show"),
    "has_prescription",
  );
  succeeded(
    "a prescribed patient can be completed",
    await setOutcome(doctor, prescribed, "completed"),
  );
}

async function testSchedule({ patient }) {
  section("Saving a schedule (APT-01)");

  const doctor = await createDoctor();
  const profileless = await createUser("doctor");
  const ranges = [
    { weekday: 1, start: "09:00", end: "13:00" },
    { weekday: 1, start: "14:00", end: "17:00" },
    { weekday: 3, start: "10:00", end: "12:00" },
  ];
  const save = (caller, fields = {}) =>
    rpc(caller, "save_doctor_schedule", {
      p_ranges: ranges,
      p_slot_minutes: 20,
      p_accepting: true,
      p_fee: 3000,
      ...fields,
    });

  denied("a guest can't save a schedule", await save(null));
  refused("a patient can't save one", await save(patient), "not_doctor");
  refused(
    "a doctor without a profile can't save one",
    await save(profileless),
    "not_doctor",
  );

  const before = await hoursOf(doctor.id);
  refused(
    "a schedule must be a list",
    await save(doctor, { p_ranges: { weekday: 1 } }),
    "invalid_schedule",
  );
  refused(
    "a schedule can't be huge",
    await save(doctor, {
      p_ranges: Array.from({ length: 29 }, (_, index) => ({
        weekday: index % 7,
        start: "09:00",
        end: "10:00",
      })),
    }),
    "invalid_schedule",
  );
  refused(
    "overlapping hours are refused",
    await save(doctor, {
      p_ranges: [
        { weekday: 2, start: "09:00", end: "12:00" },
        { weekday: 2, start: "11:00", end: "14:00" },
      ],
    }),
    "overlapping_hours",
  );
  check(
    "a refused schedule changes nothing",
    (await hoursOf(doctor.id)).length === before.length,
  );

  const backwards = await save(doctor, {
    p_ranges: [{ weekday: 2, start: "12:00", end: "09:00" }],
  });
  check("hours that end before they start fail", Boolean(backwards.error));
  const badSlot = await save(doctor, { p_slot_minutes: 7 });
  check("a slot length outside the list fails", Boolean(badSlot.error));
  check(
    "those failures change nothing either",
    (await hoursOf(doctor.id)).length === before.length,
  );

  const booked = await createAppointment(doctor, patient, {
    from: 2 * 24 * 60,
  });
  succeeded("a doctor saves their hours", await save(doctor));
  const saved = await hoursOf(doctor.id);
  const profile = await doctorRow(doctor.id);
  check("the new hours replace the old", saved.length === ranges.length);
  check(
    "the settings are saved",
    profile.slot_minutes === 20 &&
      profile.consultation_fee === 3000 &&
      profile.accepting_appointments === true,
  );
  check(
    "existing bookings stay when hours change",
    (await appointmentRow(booked)).status === "booked",
  );

  succeeded(
    "a doctor can clear their week and stop taking bookings",
    await save(doctor, { p_ranges: [], p_accepting: false }),
  );
  check("no hours are left", (await hoursOf(doctor.id)).length === 0);

  denied(
    "a doctor can't write hours directly",
    await as(
      doctor,
      `insert into public.doctor_availability (doctor_id, weekday, start_time, end_time)
       values ($1, 1, '09:00', '10:00')`,
      [doctor.id],
    ),
  );
  check(
    "anyone can read weekly hours",
    (await as(null, `select 1 from public.doctor_availability limit 1`))
      .error === null,
  );
}

async function testCalls({ patient, secondPatient }) {
  section("Call window (CALL-01, FIX-09)");

  const doctor = await createDoctor();
  const cases = [
    { label: "60-minute slot, 50 minutes in", from: -50, to: 10, open: true },
    { label: "ended 20 minutes ago", from: -60, to: -20, open: false },
    { label: "10-minute slot, 25 minutes in", from: -25, to: -15, open: true },
    { label: "starts in 3 minutes", from: 3, to: 33, open: true },
    { label: "starts in 10 minutes", from: 10, to: 40, open: false },
  ];

  for (const { label, from, to, open } of cases) {
    const id = await createAppointment(doctor, patient, { from, to });
    const topic = { p_topic: `call:${id}` };
    const joined = await rpc(patient, "can_join_call", topic);
    check(
      label,
      joined.data?.[0]?.can_join_call === open,
      `got ${joined.data?.[0]?.can_join_call}`,
    );
    if (open) {
      const outsider = await rpc(secondPatient, "can_join_call", topic);
      check(
        `${label}: a third user can't join`,
        outsider.data?.[0]?.can_join_call === false,
      );
    }
    await db.query(`delete from public.appointments where id = $1`, [id]);
  }

  check(
    "a malformed topic is refused",
    (await rpc(patient, "can_join_call", { p_topic: "call:nope" })).data?.[0]
      ?.can_join_call === false,
  );
  denied(
    "a guest can't check a call",
    await rpc(null, "can_join_call", { p_topic: `call:${randomUUID()}` }),
  );

  section("Call events and signaling (CALL-02)");

  const live = await createAppointment(doctor, patient, { from: -5, to: 25 });
  const record = (caller, id, event) =>
    rpc(caller, "record_call_event", {
      p_appointment_id: id,
      p_event: event,
    });

  refused(
    "an unknown event is refused",
    await record(patient, live, "paused"),
    "invalid_event",
  );
  refused(
    "a third user can't start the call",
    await record(secondPatient, live, "started"),
    "call_not_open",
  );
  succeeded(
    "a participant starts the call",
    await record(patient, live, "started"),
  );
  const firstStart = (await appointmentRow(live)).call_started_at;
  check("the start time is recorded", firstStart !== null);
  await record(doctor, live, "started");
  check(
    "a second start keeps the first time",
    (await appointmentRow(live)).call_started_at.getTime() ===
      firstStart.getTime(),
  );
  refused(
    "a third user can't end it",
    await record(secondPatient, live, "ended"),
    "call_not_open",
  );
  succeeded("a participant ends the call", await record(doctor, live, "ended"));
  check(
    "the end time is recorded",
    (await appointmentRow(live)).call_ended_at !== null,
  );

  const signal = async (caller, topic) => {
    await db.query(`select set_config('realtime.topic', $1, false)`, [topic]);
    const result = await as(
      caller,
      `insert into realtime.messages (topic, extension) values ($1, 'broadcast')`,
      [topic],
    );
    await db.query(`select set_config('realtime.topic', '', false)`);
    return result;
  };
  const topic = `call:${live}`;
  succeeded("a participant can send a signal", await signal(patient, topic));
  denied(
    "a third user can't send a signal",
    await signal(secondPatient, topic),
  );
}

async function testPrescriptions({ patient, secondPatient }) {
  section("Issuing prescriptions (RX-01)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const visit = await startedVisit(doctor, patient);

  denied("a guest can't prescribe", await issue(null, visit));
  refused(
    "a patient can't prescribe",
    await issue(patient, visit),
    "not_doctor",
  );
  refused(
    "another doctor can't prescribe",
    await issue(otherDoctor, visit),
    "appointment_not_found",
  );
  refused(
    "an unknown appointment is refused",
    await issue(doctor, randomUUID()),
    "appointment_not_found",
  );

  const upcoming = await createAppointment(doctor, patient, { from: 120 });
  refused(
    "a visit that hasn't started can't be prescribed for",
    await issue(doctor, upcoming),
    "prescribe_not_started",
  );
  const cancelled = await createAppointment(doctor, patient, {
    from: -300,
    to: -270,
    status: "cancelled",
  });
  refused(
    "a cancelled visit can't be prescribed for",
    await issue(doctor, cancelled),
    "appointment_cancelled",
  );
  const noShow = await createAppointment(doctor, patient, {
    from: -400,
    to: -370,
    status: "no_show",
  });
  refused(
    "a no-show can't be prescribed for",
    await issue(doctor, noShow),
    "appointment_no_show",
  );
  const old = await createAppointment(doctor, patient, {
    from: -15 * 24 * 60,
    to: -15 * 24 * 60 + 30,
  });
  refused(
    "the prescribing window closes after 14 days",
    await issue(doctor, old),
    "prescribe_window_closed",
  );

  const invalid = {
    "an empty list": [],
    "more than 20 medicines": Array.from({ length: 21 }, () => medicine()),
    "an unknown form": [medicine({ form: "potion" })],
    "an unknown frequency": [medicine({ frequency: "hourly" })],
    "a daily medicine with no time of day": [medicine({ dose_times: [] })],
    "a nameless medicine": [medicine({ medicine: "   " })],
    "a duration that isn't a number": [medicine({ duration_days: "soon" })],
    "a duration out of range": [medicine({ duration_days: 9999 })],
  };
  for (const [label, items] of Object.entries(invalid)) {
    refused(
      `${label} is refused`,
      await issue(doctor, visit, { p_items: items }),
      "invalid_prescription",
    );
  }
  refused(
    "a list is required",
    await issue(doctor, visit, { p_items: { medicine: "x" } }),
    "invalid_prescription",
  );
  refused(
    "an overlong diagnosis is refused",
    await issue(doctor, visit, { p_diagnosis: "d".repeat(201) }),
    "invalid_prescription",
  );

  refused(
    "a replaced id with nothing active is refused",
    await issue(doctor, visit, { p_replaces_id: randomUUID() }),
    "prescription_changed",
  );

  const first = await issue(doctor, visit, {
    p_diagnosis: "  Sore throat  ",
    p_items: [
      medicine({ dose_times: ["night", "noon", "morning"] }),
      medicine({
        medicine: "Paracetamol",
        form: "tablet",
        frequency: "as_needed",
        dose_times: ["morning"],
      }),
    ],
  });
  succeeded("the doctor prescribes", first);
  const firstId = issued(first)?.id;
  check(
    "the prescription snapshots names for later",
    issued(first)?.doctor_name === "Dr. Sql Doctor" &&
      issued(first)?.doctor_license === TAG &&
      issued(first)?.diagnosis === "Sore throat",
  );
  check("it's a new prescription", issued(first)?.replaced === false);

  const { rows: items } = await db.query(
    `select medicine, dose_times from public.prescription_items
     where prescription_id = $1 order by sort_order`,
    [firstId],
  );
  check(
    "times keep only known values, once, in day order",
    items[0]?.dose_times.join() === "morning,night",
  );
  check("as-needed medicines have no times", items[1]?.dose_times.length === 0);

  refused(
    "editing needs the active version",
    await issue(doctor, visit),
    "prescription_changed",
  );
  refused(
    "a stale version is refused",
    await issue(doctor, visit, { p_replaces_id: randomUUID() }),
    "prescription_changed",
  );

  const second = await issue(doctor, visit, { p_replaces_id: firstId });
  succeeded("an edit issues a new version", second);
  const secondId = issued(second)?.id;
  check("it says it replaced one", issued(second)?.replaced === true);
  check("it points at the old one", issued(second)?.replaces_id === firstId);

  const statusOf = async (id) =>
    (
      await db.query(`select status from public.prescriptions where id = $1`, [
        id,
      ])
    ).rows[0]?.status;
  check(
    "the old version is marked replaced",
    (await statusOf(firstId)) === "replaced",
  );

  const twoActive = await db
    .query(`update public.prescriptions set status = 'active' where id = $1`, [
      firstId,
    ])
    .catch((error) => ({ error }));
  check(
    "two active versions are impossible",
    twoActive.error?.code === "23505",
  );

  section("Cancelling prescriptions (RX-01)");

  const cancelRx = (caller, id, reason) =>
    rpc(caller, "cancel_prescription", {
      p_prescription_id: id,
      p_reason: reason,
    });

  denied("a guest can't cancel one", await cancelRx(null, secondId, TAG));
  refused(
    "a patient can't cancel one",
    await cancelRx(patient, secondId, TAG),
    "prescription_not_found",
  );
  refused(
    "another doctor can't cancel one",
    await cancelRx(otherDoctor, secondId, TAG),
    "prescription_not_found",
  );
  refused(
    "a reason is required",
    await cancelRx(doctor, secondId, "   "),
    "reason_required",
  );
  refused(
    "a replaced version can't be cancelled",
    await cancelRx(doctor, firstId, TAG),
    "prescription_not_active",
  );

  const cancelledRx = await cancelRx(doctor, secondId, ` ${TAG} `);
  succeeded("the doctor cancels with a reason", cancelledRx);
  check(
    "the app gets the patient's address for the email",
    cancelledRx.data?.[0]?.cancel_prescription?.patient_email === patient.email,
  );
  check(
    "the reason is kept",
    cancelledRx.data?.[0]?.cancel_prescription?.cancellation_reason === TAG,
  );
  refused(
    "it can't be cancelled twice",
    await cancelRx(doctor, secondId, TAG),
    "prescription_not_active",
  );
  succeeded("a new one can follow a cancellation", await issue(doctor, visit));

  section("Who can read clinical data (PRV-03, SEC-01)");

  const seen = (rows) => rows.data?.length ?? 0;
  const prescriptions = `select id from public.prescriptions where appointment_id = '${visit}'`;
  const rxItems = `select i.id from public.prescription_items i
    join public.prescriptions p on p.id = i.prescription_id
    where p.appointment_id = '${visit}'`;

  check(
    "the patient reads their prescriptions",
    seen(await as(patient, prescriptions)) === 3,
  );
  check("the doctor reads theirs", seen(await as(doctor, prescriptions)) === 3);
  check(
    "a third user reads nothing",
    seen(await as(secondPatient, prescriptions)) === 0,
  );
  check(
    "another doctor reads nothing",
    seen(await as(otherDoctor, prescriptions)) === 0,
  );
  check(
    "the patient reads the medicines",
    seen(await as(patient, rxItems)) > 0,
  );
  check(
    "a third user reads no medicines",
    seen(await as(secondPatient, rxItems)) === 0,
  );
  denied(
    "guests read no prescriptions",
    await as(null, `select id from public.prescriptions`),
  );
  denied(
    "doctors can't change a prescription directly",
    await as(
      doctor,
      `update public.prescriptions set diagnosis = 'x' where appointment_id = '${visit}'`,
    ),
  );
  denied(
    "patients can't change a prescription directly",
    await as(
      patient,
      `delete from public.prescription_items where prescription_id = '${firstId}'`,
    ),
  );

  const appointment = `select id from public.appointments where id = '${visit}'`;
  check(
    "the patient reads the visit",
    seen(await as(patient, appointment)) === 1,
  );
  check("a third user can't", seen(await as(secondPatient, appointment)) === 0);

  section("Private notes (APT-03)");

  const saveNote = (caller, appointmentId, notes) =>
    rpc(caller, "save_appointment_notes", {
      p_appointment_id: appointmentId,
      p_notes: notes,
    });
  const addAddendum = (caller, appointmentId, body) =>
    rpc(caller, "add_appointment_note_addendum", {
      p_appointment_id: appointmentId,
      p_body: body,
    });
  const entries = async (appointmentId) =>
    (
      await db.query(
        `select kind, body from public.appointment_note_entries
         where appointment_id = $1 order by created_at, id`,
        [appointmentId],
      )
    ).rows;
  const current = async (appointmentId) =>
    (
      await db.query(
        `select notes, version_count from public.appointment_notes
         where appointment_id = $1`,
        [appointmentId],
      )
    ).rows[0];

  succeeded(
    "the doctor writes a note",
    await saveNote(doctor, visit, "  private\r\n"),
  );
  succeeded("and edits it", await saveNote(doctor, visit, "edited"));
  succeeded(
    "saving the same text again is quiet",
    await saveNote(doctor, visit, "edited "),
  );
  check(
    "the note is current and each version is kept (FIX-14)",
    (await current(visit))?.notes === "edited" &&
      (await current(visit))?.version_count === 2 &&
      (await entries(visit)).map((row) => row.body).join() === "private,edited",
  );
  check(
    "the patient can't read it or its history",
    seen(await as(patient, `select notes from public.appointment_notes`)) ===
      0 &&
      seen(
        await as(patient, `select body from public.appointment_note_entries`),
      ) === 0,
  );
  check(
    "the doctor reads the history",
    seen(
      await as(
        doctor,
        `select body from public.appointment_note_entries where appointment_id = '${visit}'`,
      ),
    ) === 2,
  );
  refused(
    "another doctor can't attach a note to it",
    await saveNote(otherDoctor, visit, "stray"),
    "appointment_not_found",
  );
  refused(
    "a patient can't write notes",
    await saveNote(patient, visit, "stray"),
    "not_doctor",
  );
  refused(
    "a note over 5000 characters is refused",
    await saveNote(doctor, visit, "x".repeat(5001)),
    "invalid_notes",
  );
  denied(
    "the doctor can't write the table directly",
    await as(
      doctor,
      `update public.appointment_notes set notes = 'x' where appointment_id = $1`,
      [visit],
    ),
  );
  denied(
    "or rewrite the history",
    await as(
      doctor,
      `delete from public.appointment_note_entries where appointment_id = $1`,
      [visit],
    ),
  );
  refused(
    "an addendum waits until the note locks",
    await addAddendum(doctor, visit, "Later result"),
    "notes_still_open",
  );

  const cancelledVisit = await createAppointment(doctor, patient, {
    from: -60,
    status: "cancelled",
  });
  refused(
    "a cancelled visit takes no notes",
    await saveNote(doctor, cancelledVisit, "x"),
    "appointment_cancelled",
  );

  const lockedVisit = await createAppointment(doctor, patient, {
    from: -15 * 24 * 60 - 437,
    status: "completed",
  });
  refused(
    "14 days after the visit the note is locked",
    await saveNote(doctor, lockedVisit, "rewritten"),
    "notes_locked",
  );
  succeeded(
    "but an addendum can be added",
    await addAddendum(doctor, lockedVisit, "  Result came back normal. "),
  );
  check(
    "the addendum is kept as written, trimmed",
    (await entries(lockedVisit))
      .map((row) => `${row.kind}:${row.body}`)
      .join() === "addendum:Result came back normal.",
  );
  refused(
    "an empty addendum is refused",
    await addAddendum(doctor, lockedVisit, "   "),
    "invalid_addendum",
  );
  refused(
    "another doctor can't add one",
    await addAddendum(otherDoctor, lockedVisit, "stray"),
    "appointment_not_found",
  );
  refused(
    "nor can a patient",
    await addAddendum(patient, lockedVisit, "stray"),
    "not_doctor",
  );
  const oldCancelled = await createAppointment(doctor, patient, {
    from: -16 * 24 * 60 - 437,
    status: "cancelled",
  });
  refused(
    "a cancelled visit takes no addendum",
    await addAddendum(doctor, oldCancelled, "x"),
    "appointment_cancelled",
  );
  check(
    "saves and addenda are logged",
    (
      await db.query(
        `select count(*)::int as n from public.audit_log
         where target_id = any($1) and action like 'appointment_note.%'`,
        [[visit, lockedVisit]],
      )
    ).rows[0].n === 3,
  );
}

async function testVisitSummaries({ patient, secondPatient }) {
  section("Visit summaries (REC-01)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const visit = await startedVisit(doctor, patient);
  const save = (caller, appointmentId, fields = {}) =>
    rpc(caller, "save_visit_summary", {
      p_appointment_id: appointmentId,
      p_diagnosis: "Viral fever",
      ...fields,
    });
  const summaryOf = async (appointmentId) =>
    (
      await db.query(
        `select *, follow_up_on::text as follow_up from public.visit_summaries
         where appointment_id = $1`,
        [appointmentId],
      )
    ).rows[0];
  const kinds = async (userId) =>
    (
      await db.query(
        `select kind from public.notifications
         where user_id = $1 and kind like 'visit_summary%' order by created_at, id`,
        [userId],
      )
    ).rows.map((row) => row.kind);
  const audits = async (appointmentId) =>
    (
      await db.query(
        `select action, actor_id from public.audit_log
         where target_id = $1 and action like 'visit_summary%' order by id`,
        [appointmentId],
      )
    ).rows;

  denied("a guest can't write a summary", await save(null, visit));
  refused(
    "a patient can't write a summary",
    await save(patient, visit),
    "not_doctor",
  );
  refused(
    "another doctor can't write one",
    await save(otherDoctor, visit),
    "appointment_not_found",
  );
  refused(
    "an unknown appointment is refused",
    await save(doctor, randomUUID()),
    "appointment_not_found",
  );
  refused(
    "a visit that hasn't started can't have one",
    await save(doctor, await createAppointment(doctor, patient, { from: 120 })),
    "summary_not_started",
  );
  refused(
    "a cancelled visit can't have one",
    await save(
      doctor,
      await createAppointment(doctor, patient, {
        from: -300,
        to: -270,
        status: "cancelled",
      }),
    ),
    "appointment_cancelled",
  );
  refused(
    "a no-show can't have one",
    await save(
      doctor,
      await createAppointment(doctor, patient, {
        from: -400,
        to: -370,
        status: "no_show",
      }),
    ),
    "appointment_no_show",
  );
  refused(
    "the window closes 14 days after the visit",
    await save(
      doctor,
      await createAppointment(doctor, patient, {
        from: -15 * 24 * 60,
        to: -15 * 24 * 60 + 30,
      }),
    ),
    "summary_window_closed",
  );

  const visitDay = (
    await db.query(
      `select (starts_at at time zone timezone)::date::text as day
       from public.appointments where id = $1`,
      [visit],
    )
  ).rows[0].day;
  const addDays = (days) =>
    new Date(Date.parse(visitDay) + days * DAY).toISOString().slice(0, 10);
  const invalid = {
    "a summary with nothing in it": { p_diagnosis: "   ", p_advice: " " },
    "an overlong diagnosis": { p_diagnosis: "d".repeat(201) },
    "overlong advice": { p_advice: "a".repeat(2001) },
    "a follow-up on the visit day": { p_follow_up_on: visitDay },
    "a follow-up more than a year out": { p_follow_up_on: addDays(366) },
  };
  for (const [label, fields] of Object.entries(invalid)) {
    refused(
      `${label} is refused`,
      await save(doctor, visit, fields),
      "invalid_summary",
    );
  }
  check("nothing was saved by refusals", !(await summaryOf(visit)));

  succeeded(
    "the doctor writes a summary",
    await save(doctor, visit, {
      p_diagnosis: "  Viral fever  ",
      p_advice: "Rest and fluids.",
      p_follow_up_on: addDays(7),
    }),
  );
  const saved = await summaryOf(visit);
  const { rows: appointmentRows } = await db.query(
    `select care_recipient_id from public.appointments where id = $1`,
    [visit],
  );
  check(
    "blanks are trimmed and the visit's person is named",
    saved?.diagnosis === "Viral fever" &&
      saved?.advice === "Rest and fluids." &&
      saved?.care_recipient_id === appointmentRows[0].care_recipient_id &&
      saved?.follow_up === addDays(7) &&
      saved?.patient_id === patient.id,
  );
  check(
    "the patient is told it's ready",
    (await kinds(patient.id)).join() === "visit_summary_ready",
  );

  succeeded(
    "saving the same summary again works",
    await save(doctor, visit, {
      p_diagnosis: "Viral fever",
      p_advice: "Rest and fluids.",
      p_follow_up_on: addDays(7),
    }),
  );
  check(
    "but tells nobody",
    (await kinds(patient.id)).length === 1 &&
      (await audits(visit)).length === 1,
  );

  succeeded(
    "the doctor edits it, down to a follow-up date alone",
    await save(doctor, visit, {
      p_diagnosis: null,
      p_advice: "",
      p_follow_up_on: addDays(365),
    }),
  );
  const edited = await summaryOf(visit);
  check(
    "the edit replaces every field",
    edited?.diagnosis === null &&
      edited?.advice === null &&
      edited?.follow_up === addDays(365),
  );
  check(
    "the patient is told it changed",
    (await kinds(patient.id)).join() ===
      "visit_summary_ready,visit_summary_updated",
  );
  const trail = await audits(visit);
  check(
    "the audit log has both, by the doctor",
    trail.map((row) => row.action).join() ===
      "visit_summary.written,visit_summary.edited" &&
      trail.every((row) => row.actor_id === doctor.id),
  );

  const read = async (caller) =>
    (await as(caller, `select appointment_id from public.visit_summaries`)).data
      ?.length ?? 0;
  check("the patient reads their summary", (await read(patient)) === 1);
  check("the doctor reads it", (await read(doctor)) === 1);
  check("another patient reads nothing", (await read(secondPatient)) === 0);
  check("another doctor reads nothing", (await read(otherDoctor)) === 0);
  check(
    "a doctor with only a password reads nothing",
    (await read({ ...doctor, aal: "aal1" })) === 0,
  );
  refused(
    "a doctor with only a password can't write one",
    {
      ...(await save({ ...doctor, aal: "aal1" }, visit)),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );
  denied(
    "nobody writes the table directly",
    await as(
      doctor,
      `update public.visit_summaries set diagnosis = 'x' where appointment_id = $1`,
      [visit],
    ),
  );
}

async function testLabOrders({ patient, secondPatient }) {
  section("Lab orders (RX-04)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const visit = await startedVisit(doctor, patient);
  const save = (caller, appointmentId, fields = {}) =>
    rpc(caller, "save_lab_order", {
      p_appointment_id: appointmentId,
      p_test_ids: ["cbc", "hba1c"],
      ...fields,
    });
  const cancel = (caller, appointmentId) =>
    rpc(caller, "cancel_lab_order", { p_appointment_id: appointmentId });
  const orderOf = async (appointmentId) =>
    (
      await db.query(
        `select o.*, array(select test_type_id from public.lab_order_items i
           where i.order_id = o.id order by test_type_id) as tests
         from public.lab_orders o where appointment_id = $1`,
        [appointmentId],
      )
    ).rows[0];
  const kinds = async (userId) =>
    (
      await db.query(
        `select kind from public.notifications
         where user_id = $1 and kind like 'lab_order%' order by created_at, id`,
        [userId],
      )
    ).rows.map((row) => row.kind);
  const audits = async (orderId) =>
    (
      await db.query(
        `select action, actor_id from public.audit_log
         where target_id = $1 and action like 'lab_order%' order by id`,
        [orderId],
      )
    ).rows;

  denied("a guest can't order tests", await save(null, visit));
  refused(
    "a patient can't order tests",
    await save(patient, visit),
    "not_doctor",
  );
  refused(
    "another doctor can't order for the visit",
    await save(otherDoctor, visit),
    "appointment_not_found",
  );
  refused(
    "a visit that hasn't started can't have an order",
    await save(doctor, await createAppointment(doctor, patient, { from: 120 })),
    "lab_order_not_started",
  );
  refused(
    "a cancelled visit can't have one",
    await save(
      doctor,
      await createAppointment(doctor, patient, {
        from: -300,
        to: -270,
        status: "cancelled",
      }),
    ),
    "appointment_cancelled",
  );
  refused(
    "a no-show can't have one",
    await save(
      doctor,
      await createAppointment(doctor, patient, {
        from: -400,
        to: -370,
        status: "no_show",
      }),
    ),
    "appointment_no_show",
  );
  refused(
    "the window closes 14 days after the visit",
    await save(
      doctor,
      await createAppointment(doctor, patient, {
        from: -15 * 24 * 60,
        to: -15 * 24 * 60 + 30,
      }),
    ),
    "lab_order_window_closed",
  );

  const invalid = {
    "an order with no tests": { p_test_ids: [] },
    "an unknown test": { p_test_ids: ["cbc", "not-a-test"] },
    "a test twice": { p_test_ids: ["cbc", "cbc"] },
    "more than 20 tests": {
      p_test_ids: (
        await db.query(`select id from public.lab_test_types limit 21`)
      ).rows.map((row) => row.id),
    },
    "an unknown priority": { p_priority: "stat" },
    "an overlong note": { p_note: "n".repeat(501) },
  };
  for (const [label, fields] of Object.entries(invalid)) {
    refused(
      `${label} is refused`,
      await save(doctor, visit, fields),
      "invalid_lab_order",
    );
  }
  check("nothing was saved by refusals", !(await orderOf(visit)));

  const first = await save(doctor, visit, {
    p_priority: "urgent",
    p_note: "  Fasting sample.  ",
  });
  succeeded("the doctor orders tests", first);
  const orderId = first.data?.[0]?.save_lab_order;
  const saved = await orderOf(visit);
  const { rows: appointmentRows } = await db.query(
    `select care_recipient_id from public.appointments where id = $1`,
    [visit],
  );
  check(
    "the order names the visit's person, tests, priority and trimmed note",
    saved?.id === orderId &&
      saved?.tests.join() === "cbc,hba1c" &&
      saved?.priority === "urgent" &&
      saved?.note === "Fasting sample." &&
      saved?.status === "active" &&
      saved?.patient_id === patient.id &&
      saved?.care_recipient_id === appointmentRows[0].care_recipient_id,
  );
  const { rows: names } = await db.query(
    `select test_name from public.lab_order_items where order_id = $1
     order by test_type_id`,
    [orderId],
  );
  check(
    "each item keeps the test's name",
    names.length === 2 && names.every((row) => row.test_name.length > 1),
  );
  check(
    "the patient is told",
    (await kinds(patient.id)).join() === "lab_order_issued",
  );

  succeeded(
    "saving the same order again works",
    await save(doctor, visit, {
      p_test_ids: ["hba1c", "cbc"],
      p_priority: "urgent",
      p_note: "Fasting sample.",
    }),
  );
  check(
    "but tells nobody",
    (await kinds(patient.id)).length === 1 &&
      (await audits(orderId)).length === 1,
  );

  succeeded(
    "the doctor changes the tests and drops the note",
    await save(doctor, visit, {
      p_test_ids: ["hba1c", "lipid-profile"],
      p_note: " ",
    }),
  );
  const edited = await orderOf(visit);
  check(
    "the edit replaces the tests, priority and note",
    edited?.id === orderId &&
      edited?.tests.join() === "hba1c,lipid-profile" &&
      edited?.priority === "routine" &&
      edited?.note === null,
  );
  check(
    "the patient is told it changed",
    (await kinds(patient.id)).join() === "lab_order_issued,lab_order_updated",
  );

  refused(
    "another doctor can't cancel it",
    await cancel(otherDoctor, visit),
    "lab_order_not_found",
  );
  refused(
    "a patient can't cancel it",
    await cancel(patient, visit),
    "not_doctor",
  );
  refused(
    "a visit without an order has nothing to cancel",
    await cancel(
      doctor,
      await startedVisit(doctor, patient, { from: -90, to: -60 }),
    ),
    "lab_order_not_found",
  );
  succeeded("the doctor cancels it", await cancel(doctor, visit));
  succeeded("cancelling again is quiet", await cancel(doctor, visit));
  const cancelled = await orderOf(visit);
  check(
    "the order is cancelled, once",
    cancelled?.status === "cancelled" &&
      cancelled?.cancelled_at !== null &&
      (await kinds(patient.id)).join() ===
        "lab_order_issued,lab_order_updated,lab_order_cancelled",
  );

  succeeded(
    "saving a cancelled order issues it again",
    await save(doctor, visit, { p_test_ids: ["hba1c", "lipid-profile"] }),
  );
  check(
    "it's active and the patient is told it's issued",
    (await orderOf(visit))?.status === "active" &&
      (await kinds(patient.id)).at(-1) === "lab_order_issued",
  );
  const trail = await audits(orderId);
  check(
    "the audit log has every step, by the doctor",
    trail.map((row) => row.action).join() ===
      "lab_order.issued,lab_order.edited,lab_order.cancelled,lab_order.issued" &&
      trail.every((row) => row.actor_id === doctor.id),
  );

  const read = async (caller, table) =>
    (await as(caller, `select 1 from public.${table}`)).data?.length ?? 0;
  for (const table of ["lab_orders", "lab_order_items"]) {
    check(`the patient reads ${table}`, (await read(patient, table)) > 0);
    check(`the doctor reads ${table}`, (await read(doctor, table)) > 0);
    check(
      `another patient reads no ${table}`,
      (await read(secondPatient, table)) === 0,
    );
    check(
      `another doctor reads no ${table}`,
      (await read(otherDoctor, table)) === 0,
    );
    check(
      `a doctor with only a password reads no ${table}`,
      (await read({ ...doctor, aal: "aal1" }, table)) === 0,
    );
  }
  refused(
    "a doctor with only a password can't order",
    {
      ...(await save({ ...doctor, aal: "aal1" }, visit, {
        p_test_ids: ["cbc"],
      })),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );
  denied(
    "nobody writes the table directly",
    await as(doctor, `update public.lab_orders set note = 'x' where id = $1`, [
      orderId,
    ]),
  );
  denied(
    "nobody adds items directly",
    await as(
      doctor,
      `insert into public.lab_order_items
         (order_id, patient_id, doctor_id, test_type_id, test_name)
       values ($1, $2, $3, 'tsh', 'TSH')`,
      [orderId, patient.id, doctor.id],
    ),
  );

  const ordered = await startedVisit(doctor, patient, { from: -500, to: -470 });
  succeeded(
    "tests are ordered for another visit",
    await save(doctor, ordered, { p_test_ids: ["cbc"] }),
  );
  const setOutcome = (status) =>
    rpc(doctor, "set_appointment_outcome", {
      p_appointment_id: ordered,
      p_status: status,
    });
  refused(
    "a visit with tests ordered can't be a no-show",
    await setOutcome("no_show"),
    "has_lab_order",
  );
  succeeded("once cancelled, it can", await cancel(doctor, ordered));
  succeeded("and then it's a no-show", await setOutcome("no_show"));

  section("Comparing labs for an order (RX-04)");

  const addTest = (lab, testTypeId, price, fields = {}) =>
    rpc(lab, "save_lab_test", {
      p_test_type_id: testTypeId,
      p_price: price,
      p_turnaround_hours: 24,
      p_home_collection: true,
      p_preparation: null,
      p_listed: true,
      ...fields,
    });
  const both = await createLab({ status: "approved" });
  const cheapBoth = await createLab({ status: "approved" });
  const one = await createLab({ status: "approved" });
  const pending = await createLab();
  await addTest(both, "hba1c", 1500);
  await addTest(both, "lipid-profile", 2200, { p_turnaround_hours: 48 });
  await addTest(cheapBoth, "hba1c", 1000, { p_home_collection: false });
  await addTest(cheapBoth, "lipid-profile", 2000);
  await addTest(one, "hba1c", 500);
  await addTest(one, "lipid-profile", 100, { p_listed: false });
  await addTest(pending, "hba1c", 100);
  await addTest(pending, "lipid-profile", 100);

  const offers = async (caller, id = orderId) =>
    (await rpc(caller, "get_lab_order_offers", { p_order_id: id })).data ?? [];
  const mine = (rows) =>
    rows.filter((row) =>
      [both.id, cheapBoth.id, one.id, pending.id].includes(row.lab_id),
    );
  const seen = mine(await offers(patient));
  check(
    "labs with every test come first, cheapest first, then partial ones",
    seen.map((row) => row.lab_id).join() ===
      [cheapBoth.id, both.id, one.id].join(),
    seen.map((row) => row.total_price).join(),
  );
  check(
    // None of these labs has set up home collection, so the view says no.
    "each lab shows its tests, total and slowest turnaround",
    seen[0]?.total_price === 3000 &&
      seen[0]?.home_collection === false &&
      seen[1]?.total_price === 3700 &&
      seen[1]?.turnaround_hours === 48 &&
      seen[2]?.test_type_ids.join() === "hba1c",
  );
  check("the doctor can compare too", mine(await offers(doctor)).length === 3);
  check(
    "another patient sees nothing for the order",
    (await offers(secondPatient)).length === 0,
  );
  denied(
    "a guest can't compare",
    await rpc(null, "get_lab_order_offers", { p_order_id: orderId }),
  );
  await cancel(doctor, visit);
  check(
    "a cancelled order offers no labs",
    (await offers(patient)).length === 0,
  );
}

async function testLabOrderResults({ patient, secondPatient }) {
  section("Booking a doctor's order and its results (LAB-08)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const visit = await startedVisit(doctor, patient);
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const orderId = idOf(
    await rpc(doctor, "save_lab_order", {
      p_appointment_id: visit,
      p_test_ids: ["cbc", "hba1c", "lipid-profile"],
    }),
  );
  const saveOrder = (caller, testIds) =>
    rpc(caller, "save_lab_order", {
      p_appointment_id: visit,
      p_test_ids: testIds,
    });
  const cancelOrder = (caller) =>
    rpc(caller, "cancel_lab_order", { p_appointment_id: visit });

  const addTest = async (lab, testTypeId) =>
    idOf(
      await rpc(lab, "save_lab_test", {
        p_test_type_id: testTypeId,
        p_price: 1000,
        p_turnaround_hours: 24,
        p_home_collection: true,
        p_preparation: null,
        p_listed: true,
      }),
    );
  const lab = await createLab({ status: "approved" });
  const lipidLab = await createLab({ status: "approved" });
  const cbc = await addTest(lab, "cbc");
  const hba1c = await addTest(lab, "hba1c");
  const lipid = await addTest(lipidLab, "lipid-profile");
  const child = idOf(
    await rpc(patient, "save_family_member", {
      p_id: null,
      p_first_name: "Little",
      p_last_name: "One",
      p_relation: "child",
      p_date_of_birth: "2018-04-02",
      p_gender: "Female",
    }),
  );
  check(
    "the fixtures are in place",
    [orderId, cbc, hba1c, lipid, child].every(Boolean),
  );

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  const book = (caller, fields = {}) =>
    rpc(caller, "book_lab_test", {
      p_request_id: randomUUID(),
      p_lab_id: lab.id,
      p_lab_test_ids: [cbc, hba1c],
      p_package_ids: [],
      p_collection: "lab",
      p_visit_date: today,
      p_slot_starts_at: null,
      p_address_id: null,
      p_care_recipient_id: null,
      p_lab_order_id: orderId,
      ...fields,
    });
  const link = async (id) =>
    (
      await db.query(
        `select lab_order_id, ordered_test_ids
         from public.lab_bookings where id = $1`,
        [id],
      )
    ).rows[0];
  const offerTests = async () =>
    (
      (await rpc(patient, "get_lab_order_offers", { p_order_id: orderId }))
        .data ?? []
    )
      .filter((row) => [lab.id, lipidLab.id].includes(row.lab_id))
      .flatMap((row) => row.test_type_ids)
      .sort()
      .join();

  const bookingId = idOf(await book(patient));
  const linked = await link(bookingId);
  check(
    "a booking from the order points at it",
    linked?.lab_order_id === orderId &&
      linked?.ordered_test_ids.join() === "cbc,hba1c",
  );
  check(
    "the booked tests drop out of the comparison",
    (await offerTests()) === "lipid-profile",
    await offerTests(),
  );
  check(
    "booking a covered test again isn't linked",
    (await link(idOf(await book(patient, { p_lab_test_ids: [cbc] }))))
      ?.lab_order_id === null,
  );
  check(
    "booking for someone else isn't linked",
    (await link(idOf(await book(patient, { p_care_recipient_id: child }))))
      ?.lab_order_id === null,
  );
  check(
    "another patient can't book against the order",
    (await link(idOf(await book(secondPatient))))?.lab_order_id === null,
  );
  check(
    "a booking without an order isn't linked",
    (await link(idOf(await book(patient, { p_lab_order_id: null }))))
      ?.lab_order_id === null,
  );

  refused(
    "the doctor can't drop a booked test",
    await saveOrder(doctor, ["cbc", "lipid-profile"]),
    "lab_order_test_booked",
  );
  succeeded(
    "but can add one",
    await saveOrder(doctor, ["cbc", "hba1c", "lipid-profile", "tsh"]),
  );
  refused(
    "nor cancel a booked order",
    await cancelOrder(doctor),
    "lab_order_booked",
  );

  const lipidBooking = idOf(
    await book(patient, { p_lab_id: lipidLab.id, p_lab_test_ids: [lipid] }),
  );
  check(
    "a second lab can take the rest of the order",
    (await link(lipidBooking))?.ordered_test_ids.join() === "lipid-profile",
  );
  succeeded(
    "the patient cancels that booking",
    await rpc(patient, "cancel_lab_booking", {
      p_booking_id: lipidBooking,
      p_reason: "no_longer_needed",
      p_note: null,
    }),
  );
  check(
    "and its test is open to book again",
    (await offerTests()) === "lipid-profile",
  );
  succeeded(
    "and the doctor can drop it",
    await saveOrder(doctor, ["cbc", "hba1c"]),
  );

  const doctorBookings = (caller) =>
    rpc(caller, "get_lab_order_bookings", { p_appointment_id: visit });
  refused(
    "a patient can't use the doctor's view",
    await doctorBookings(patient),
    "not_doctor",
  );
  refused(
    "the doctor's view needs a second factor",
    await doctorBookings({ ...doctor, aal: "aal1" }),
    "second_factor_required",
  );
  denied("a guest can't use it", await doctorBookings(null));
  const seen = (await doctorBookings(doctor)).data ?? [];
  check(
    "the doctor sees the open booking, without a report yet",
    seen.length === 1 &&
      seen[0].booking_id === bookingId &&
      seen[0].ordered_test_ids.join() === "cbc,hba1c" &&
      seen[0].report_id === null,
    JSON.stringify(seen),
  );
  check(
    "another doctor sees none of it",
    ((await doctorBookings(otherDoctor)).data ?? []).length === 0,
  );
  check(
    "the doctor can't read the booking itself",
    ((await as(doctor, `select 1 from public.lab_bookings`)).data ?? [])
      .length === 0,
  );

  const review = (caller, comment = null, id = bookingId) =>
    rpc(caller, "review_lab_result", { p_booking_id: id, p_comment: comment });
  refused(
    "there's nothing to review before the report",
    await review(doctor),
    "report_not_ready",
  );

  const move = (from, to) =>
    rpc(lab, "move_lab_booking", {
      p_booking_id: bookingId,
      p_from_status: from,
      p_to_status: to,
      p_reason: null,
      p_note: null,
    });
  succeeded(
    "the lab collects the sample",
    await move("booked", "sample_collected"),
  );
  succeeded("and processes it", await move("sample_collected", "processing"));
  const path = `${lab.id}/${bookingId}/${randomUUID()}.pdf`;
  await rpc({ role: "service_role" }, "mark_upload_checked", {
    p_bucket: "lab-reports",
    p_path: path,
    p_owner_id: lab.id,
  });
  const reportId = idOf(
    await rpc(lab, "publish_lab_report", {
      p_booking_id: bookingId,
      p_path: path,
    }),
  );
  const { rows: pendingRows } = await db.query(
    `select ordering_doctor_id from public.lab_reports where id = $1`,
    [reportId],
  );
  check(
    "a report waiting for sign-off doesn't reach the doctor yet",
    pendingRows[0]?.ordering_doctor_id === null,
  );
  succeeded("the lab signs it off", await signOffReport(lab, reportId));
  const { rows: reportRows } = await db.query(
    `select ordering_doctor_id from public.lab_reports where id = $1`,
    [reportId],
  );
  check(
    "the report goes to the ordering doctor",
    reportRows[0]?.ordering_doctor_id === doctor.id,
  );
  const { rows: doctorNotices } = await db.query(
    `select href from public.notifications
     where user_id = $1 and kind = 'lab_result_ready'`,
    [doctor.id],
  );
  check(
    "who is told, with a link to the visit's lab tests",
    doctorNotices.length === 1 &&
      doctorNotices[0].href === `/doctor/appointments/${visit}/lab-tests`,
  );
  const readReport = async (caller) =>
    (
      (
        await as(caller, `select 1 from public.lab_reports where id = $1`, [
          reportId,
        ])
      ).data ?? []
    ).length;
  check("the doctor reads the report", (await readReport(doctor)) === 1);
  check("another doctor doesn't", (await readReport(otherDoctor)) === 0);
  check(
    "nor the doctor with only a password",
    (await readReport({ ...doctor, aal: "aal1" })) === 0,
  );
  check(
    "the doctor's view shows the report",
    (await doctorBookings(doctor)).data?.[0]?.report_id === reportId,
  );

  refused("a patient can't review it", await review(patient), "not_doctor");
  refused(
    "another doctor can't",
    await review(otherDoctor),
    "booking_not_found",
  );
  refused(
    "reviewing needs a second factor",
    await review({ ...doctor, aal: "aal1" }),
    "second_factor_required",
  );
  refused(
    "a comment over 1000 characters is refused",
    await review(doctor, "c".repeat(1001)),
    "invalid_comment",
  );
  denied("a guest can't review", await review(null));

  const reviewRow = async () =>
    (
      await db.query(
        `select * from public.lab_result_reviews where booking_id = $1`,
        [bookingId],
      )
    ).rows[0];
  const patientNotices = async () =>
    (
      await db.query(
        `select 1 from public.notifications
         where user_id = $1 and kind = 'lab_result_comment'`,
        [patient.id],
      )
    ).rows.length;
  const audits = async () =>
    (
      await db.query(
        `select action from public.audit_log
         where target_id = $1 and action like 'lab_result%' order by id`,
        [bookingId],
      )
    ).rows.map((row) => row.action);

  succeeded("the doctor marks it reviewed", await review(doctor, "  "));
  const reviewed = await reviewRow();
  check(
    "reviewed, with no comment and no notice",
    reviewed?.comment === null &&
      reviewed?.doctor_id === doctor.id &&
      reviewed?.doctor_name?.length > 0 &&
      (await patientNotices()) === 0 &&
      (await audits()).join() === "lab_result.reviewed",
  );
  succeeded(
    "then comments",
    await review(
      doctor,
      "  Sugar is a little high. Let's talk at the follow-up.  ",
    ),
  );
  check(
    "the patient is told and the comment is trimmed",
    (await reviewRow())?.comment ===
      "Sugar is a little high. Let's talk at the follow-up." &&
      (await reviewRow())?.commented_at !== null &&
      (await patientNotices()) === 1,
  );
  succeeded(
    "the same comment again",
    await review(
      doctor,
      "Sugar is a little high. Let's talk at the follow-up.",
    ),
  );
  check("is quiet", (await patientNotices()) === 1);
  succeeded("removing the comment", await review(doctor, null));
  check(
    "clears it without telling the patient",
    (await reviewRow())?.comment === null &&
      (await reviewRow())?.commented_at === null &&
      (await patientNotices()) === 1 &&
      (await audits()).join() ===
        "lab_result.reviewed,lab_result.commented,lab_result.commented",
  );
  await review(doctor, "All normal.");
  check(
    "the doctor's view shows the comment",
    (await doctorBookings(doctor)).data?.[0]?.comment === "All normal.",
  );

  const readReview = async (caller) =>
    (
      (await as(caller, `select comment from public.lab_result_reviews`))
        .data ?? []
    ).length;
  check("the patient reads the review", (await readReview(patient)) === 1);
  check("the doctor reads it", (await readReview(doctor)) === 1);
  check("another patient doesn't", (await readReview(secondPatient)) === 0);
  denied(
    "nobody writes reviews directly",
    await as(
      doctor,
      `update public.lab_result_reviews set comment = 'x' where booking_id = $1`,
      [bookingId],
    ),
  );
}

async function testLabResultsInbox({ patient, secondPatient }) {
  section("The doctor's results inbox (PRC-11)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const visit = await startedVisit(doctor, patient);
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const orderId = idOf(
    await rpc(doctor, "save_lab_order", {
      p_appointment_id: visit,
      p_test_ids: ["cbc", "hba1c", "lipid-profile"],
      p_priority: "urgent",
    }),
  );
  const lab = await createLab({ status: "approved" });
  const testIds = {};
  for (const type of ["cbc", "hba1c", "lipid-profile"]) {
    testIds[type] = idOf(
      await rpc(lab, "save_lab_test", {
        p_test_type_id: type,
        p_price: 1000,
        p_turnaround_hours: 24,
        p_home_collection: true,
        p_preparation: null,
        p_listed: true,
      }),
    );
  }
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());

  const inbox = (caller, reviewed, fields = {}) =>
    rpc(caller, "get_lab_results_inbox", { p_reviewed: reviewed, ...fields });
  const ids = async (caller, reviewed, fields) =>
    ((await inbox(caller, reviewed, fields)).data ?? []).map(
      (row) => row.report_id,
    );
  const count = async (caller) =>
    (await rpc(caller, "count_lab_results_to_review")).data?.[0]
      ?.count_lab_results_to_review;

  refused(
    "a patient can't open the inbox",
    await inbox(patient, false),
    "not_doctor",
  );
  refused(
    "the inbox needs a second factor",
    await inbox({ ...doctor, aal: "aal1" }, false),
    "second_factor_required",
  );
  refused(
    "a cursor needs both its time and id",
    await inbox(doctor, true, { p_cursor_at: new Date().toISOString() }),
    "invalid_cursor",
  );
  denied("a guest can't open it", await inbox(null, false));
  refused(
    "a patient can't count results",
    await rpc(patient, "count_lab_results_to_review"),
    "not_doctor",
  );
  refused(
    "counting needs a second factor",
    await rpc({ ...doctor, aal: "aal1" }, "count_lab_results_to_review"),
    "second_factor_required",
  );
  check(
    "the inbox starts empty",
    (await count(doctor)) === 0 && (await ids(doctor, false)).length === 0,
  );

  // One booking and report per ordered test, published a day apart.
  const publish = async (type, daysAgo) => {
    const bookingId = idOf(
      await rpc(patient, "book_lab_test", {
        p_request_id: randomUUID(),
        p_lab_id: lab.id,
        p_lab_test_ids: [testIds[type]],
        p_package_ids: [],
        p_collection: "lab",
        p_visit_date: today,
        p_slot_starts_at: null,
        p_address_id: null,
        p_care_recipient_id: null,
        p_lab_order_id: orderId,
      }),
    );
    for (const [from, to] of [
      ["booked", "sample_collected"],
      ["sample_collected", "processing"],
    ]) {
      await rpc(lab, "move_lab_booking", {
        p_booking_id: bookingId,
        p_from_status: from,
        p_to_status: to,
        p_reason: null,
        p_note: null,
      });
    }
    const path = `${lab.id}/${bookingId}/${randomUUID()}.pdf`;
    await rpc({ role: "service_role" }, "mark_upload_checked", {
      p_bucket: "lab-reports",
      p_path: path,
      p_owner_id: lab.id,
    });
    const reportId = idOf(
      await rpc(lab, "publish_lab_report", {
        p_booking_id: bookingId,
        p_path: path,
      }),
    );
    await signOffReport(lab, reportId);
    // Uploaded in the opposite order, so the inbox is seen to go by release.
    await db.query(
      `update public.lab_reports
       set created_at = now() - (10 - $2) * interval '1 day',
           released_at = now() - $2 * interval '1 day'
       where id = $1`,
      [reportId, daysAgo],
    );
    return { bookingId, reportId };
  };
  const cbc = await publish("cbc", 3);
  const hba1c = await publish("hba1c", 2);
  const lipid = await publish("lipid-profile", 1);
  check(
    "the fixtures are in place",
    [orderId, cbc.reportId, hba1c.reportId, lipid.reportId].every(Boolean),
  );

  const waiting = (await inbox(doctor, false)).data ?? [];
  check(
    "reports to review are dated by release",
    waiting[0]?.published_at !== undefined &&
      new Date(waiting[0].published_at) > new Date(Date.now() - 4 * 86400000) &&
      new Date(waiting[0].published_at) < new Date(Date.now() - 2 * 86400000),
    waiting[0]?.published_at,
  );
  check(
    "reports to review come oldest first",
    waiting.map((row) => row.report_id).join() ===
      [cbc.reportId, hba1c.reportId, lipid.reportId].join(),
    JSON.stringify(waiting.map((row) => row.report_id)),
  );
  check(
    "each names the visit, person, lab, tests and priority",
    waiting[0]?.appointment_id === visit &&
      waiting[0]?.booking_id === cbc.bookingId &&
      waiting[0]?.patient_name?.length > 0 &&
      waiting[0]?.patient_id === undefined &&
      waiting[0]?.care_recipient_name?.length > 0 &&
      waiting[0]?.lab_name?.length > 0 &&
      waiting[0]?.priority === "urgent" &&
      waiting[0]?.test_names.length === 1 &&
      waiting[0]?.version === 1 &&
      waiting[0]?.reviewed_at === null,
    JSON.stringify(waiting[0]),
  );
  check("and are counted", (await count(doctor)) === 3);
  const reviewedAtColumn = async (caller) =>
    (
      await as(
        caller,
        `select reviewed_at from public.lab_reports where id = $1`,
        [cbc.reportId],
      )
    ).error?.code;
  check(
    "only the doctor's functions read when a report was reviewed",
    (await reviewedAtColumn(lab)) === "42501" &&
      (await reviewedAtColumn(patient)) === "42501" &&
      (
        (
          await as(
            lab,
            `select id, version from public.lab_reports where id = $1`,
            [cbc.reportId],
          )
        ).data ?? []
      ).length === 1,
  );
  check(
    "another doctor sees none of them",
    (await count(otherDoctor)) === 0 &&
      (await ids(otherDoctor, false)).length === 0,
  );

  const firstPage = (await inbox(doctor, false, { p_limit: 2 })).data ?? [];
  check(
    "a page stops at the limit",
    firstPage.map((row) => row.report_id).join() ===
      [cbc.reportId, hba1c.reportId].join(),
  );
  check(
    "and the next page starts after its last row",
    (
      await ids(doctor, false, {
        p_cursor_at: firstPage[1]?.published_at,
        p_cursor_id: firstPage[1]?.report_id,
      })
    ).join() === lipid.reportId,
  );
  check(
    "a page holds at least one row",
    (await ids(doctor, false, { p_limit: 0 })).length === 1,
  );

  const review = (bookingId, comment = null) =>
    rpc(doctor, "review_lab_result", {
      p_booking_id: bookingId,
      p_comment: comment,
    });
  succeeded("the doctor reviews one", await review(hba1c.bookingId));
  check(
    "it leaves the list to review",
    (await ids(doctor, false)).join() ===
      [cbc.reportId, lipid.reportId].join() && (await count(doctor)) === 2,
  );
  check(
    "and joins the reviewed list",
    (await ids(doctor, true)).join() === hba1c.reportId,
  );

  await review(cbc.bookingId, "All normal.");
  await review(lipid.bookingId);
  // Fixed times, so the order doesn't hang on the clock.
  for (const [report, hoursAgo] of [
    [hba1c, 3],
    [cbc, 2],
    [lipid, 1],
  ]) {
    await db.query(
      `update public.lab_reports set reviewed_at = now() - $2 * interval '1 hour'
       where id = $1`,
      [report.reportId, hoursAgo],
    );
  }
  const reviewedPage = (await inbox(doctor, true, { p_limit: 2 })).data ?? [];
  check(
    "reviewed reports come latest first, with the comment",
    reviewedPage.map((row) => row.report_id).join() ===
      [lipid.reportId, cbc.reportId].join() &&
      reviewedPage[1]?.comment === "All normal.",
  );
  check(
    "and page the same way",
    (
      await ids(doctor, true, {
        p_cursor_at: reviewedPage[1]?.reviewed_at,
        p_cursor_id: reviewedPage[1]?.report_id,
      })
    ).join() === hba1c.reportId,
  );
  check("nothing is left to review", (await count(doctor)) === 0);

  // A corrected report (LAB-18): a new version replaces the reviewed one.
  await db.query(
    `update public.lab_reports set replaced_at = now() where id = $1`,
    [cbc.reportId],
  );
  const { rows: corrected } = await db.query(
    `insert into public.lab_reports (
       booking_id, lab_id, patient_id, care_recipient_id, version, storage_path,
       released_at
     )
     select booking_id, lab_id, patient_id, care_recipient_id, 2,
       lab_id || '/' || booking_id || '/' || gen_random_uuid() || '.pdf', now()
     from public.lab_reports where id = $1
     returning id`,
    [cbc.reportId],
  );
  const correctedId = corrected[0]?.id;
  const bookingView = async () =>
    (
      (await rpc(doctor, "get_lab_order_bookings", { p_appointment_id: visit }))
        .data ?? []
    ).find((row) => row.booking_id === cbc.bookingId);
  const backToReview = (await inbox(doctor, false)).data ?? [];
  check(
    "a corrected report comes back to review, with the earlier comment",
    backToReview.length === 1 &&
      backToReview[0].report_id === correctedId &&
      backToReview[0].version === 2 &&
      backToReview[0].comment === "All normal." &&
      (await count(doctor)) === 1,
    JSON.stringify(backToReview),
  );
  check(
    "and the visit's view shows it as not reviewed",
    (await bookingView())?.report_id === correctedId &&
      (await bookingView())?.reviewed_at === null,
  );

  const reviewRow = async () =>
    (
      await db.query(
        `select reviewed_at from public.lab_result_reviews where booking_id = $1`,
        [cbc.bookingId],
      )
    ).rows[0];
  const patientNotices = async () =>
    (
      await db.query(
        `select 1 from public.notifications
         where user_id = $1 and kind = 'lab_result_comment'`,
        [patient.id],
      )
    ).rows.length;
  const audits = async () =>
    (
      await db.query(
        `select action from public.audit_log
         where target_id = $1 and action like 'lab_result%' order by id`,
        [cbc.bookingId],
      )
    ).rows.map((row) => row.action);
  await db.query(
    `update public.lab_result_reviews
     set reviewed_at = now() - interval '1 day' where booking_id = $1`,
    [cbc.bookingId],
  );
  const before = { notices: await patientNotices(), audits: await audits() };
  succeeded(
    "the doctor reviews it with the same comment",
    await review(cbc.bookingId, "All normal."),
  );
  check(
    // The patient's screens hid the comment while it was about the earlier
    // version (LAB-18), so they're told it stands.
    "which marks it reviewed and tells the patient the comment stands",
    (await count(doctor)) === 0 &&
      (await bookingView())?.reviewed_at !== null &&
      new Date((await reviewRow()).reviewed_at) >
        new Date(Date.now() - 60 * MINUTE) &&
      (await patientNotices()) === before.notices + 1 &&
      (await audits()).join() ===
        [...before.audits, "lab_result.reviewed"].join(),
  );
  await review(cbc.bookingId, "All normal.");
  check(
    "saving it again is quiet",
    (await audits()).length === before.audits.length + 1,
  );

  // What the migration does for reports reviewed before reviewed_at existed.
  await db.query(
    `update public.lab_reports set reviewed_at = null where id = $1`,
    [hba1c.reportId],
  );
  await db.query(
    `update public.lab_reports r set reviewed_at = v.reviewed_at
     from public.lab_result_reviews v
     where v.booking_id = r.booking_id
       and r.replaced_at is null and r.reviewed_at is null`,
  );
  check(
    "reports reviewed earlier count as reviewed",
    (await count(doctor)) === 0 &&
      (await ids(doctor, true)).includes(hba1c.reportId),
  );
  check(
    "a patient's other doctor never sees them",
    (await ids(otherDoctor, true)).length === 0 &&
      ((await inbox(secondPatient, true)).error?.message ?? "") ===
        "not_doctor",
  );

  // The lists read their own index, not the whole table.
  await db.exec(`set enable_seqscan = off`);
  const plan = async (sql) =>
    (await db.query(`explain ${sql}`, [doctor.id])).rows
      .map((row) => row["QUERY PLAN"])
      .join("\n");
  const toReviewPlan = await plan(
    `select id from public.lab_reports
     where ordering_doctor_id = $1 and replaced_at is null and reviewed_at is null
       and (released_at, id) > ('-infinity'::timestamptz, '00000000-0000-0000-0000-000000000000'::uuid)
     order by released_at, id limit 25`,
  );
  const reviewedPlan = await plan(
    `select id from public.lab_reports
     where ordering_doctor_id = $1 and replaced_at is null and reviewed_at is not null
       and (reviewed_at, id) < ('infinity'::timestamptz, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
     order by reviewed_at desc, id desc limit 25`,
  );
  await db.exec(`reset enable_seqscan`);
  const seeks = (text, index) => text.includes(index) && !text.includes("Sort");
  check(
    "the list to review seeks its index, already in order",
    seeks(toReviewPlan, "lab_reports_to_review_idx"),
    seeks(toReviewPlan, "lab_reports_to_review_idx") ? "" : toReviewPlan,
  );
  check(
    "so does the reviewed list",
    seeks(reviewedPlan, "lab_reports_reviewed_idx"),
    seeks(reviewedPlan, "lab_reports_reviewed_idx") ? "" : reviewedPlan,
  );
}

async function testPatientDocuments({ patient, secondPatient }) {
  section("Patient documents (REC-02)");

  const doctor = await createDoctor();
  await startedVisit(doctor, patient);
  // A file the server has checked and moved out of incoming/.
  const storedFile = async (owner, extension = "pdf", folder = "") => {
    const path = `${owner.id}/${folder}${randomUUID()}.${extension}`;
    await db.query(
      `insert into storage.objects (bucket_id, name, metadata)
       values ('patient-documents', $1, $2)`,
      [path, { size: 2048 }],
    );
    return path;
  };
  const add = (caller, path, fields = {}) =>
    rpc(caller, "add_patient_document", {
      p_path: path,
      p_kind: "lab_report",
      p_title: "  Blood test  ",
      ...fields,
    });
  const remove = (caller, id) =>
    rpc(caller, "delete_patient_document", { p_document_id: id });
  const audits = async (documentId) =>
    (
      await db.query(
        `select action, actor_id from public.audit_log
         where target_id = $1 and action like 'patient_document%' order by id`,
        [documentId],
      )
    ).rows;

  const path = await storedFile(patient);
  denied("a guest can't add a document", await add(null, path));
  refused("a doctor can't add one", await add(doctor, path), "not_patient");
  refused(
    "a patient can't add a file in another account's folder",
    await add(secondPatient, path),
    "invalid_path",
  );
  refused(
    "a file still in incoming/ can't be recorded",
    await add(patient, await storedFile(patient, "pdf", "incoming/")),
    "invalid_path",
  );
  refused(
    "a path with another extension is refused",
    await add(patient, await storedFile(patient, "html")),
    "invalid_path",
  );
  refused(
    "a path with no file behind it is refused",
    await add(patient, `${patient.id}/${randomUUID()}.pdf`),
    "file_not_found",
  );
  for (const [label, fields] of [
    ["an unknown kind", { p_kind: "selfie" }],
    ["a blank title", { p_title: "   " }],
    ["a title over 120 characters", { p_title: "x".repeat(121) }],
    ["a date in the future", { p_document_on: "2999-01-01" }],
    ["a date before 1900", { p_document_on: "1899-12-31" }],
  ]) {
    refused(
      `${label} is refused`,
      await add(patient, path, fields),
      "invalid_document",
    );
  }

  const dependent = (
    await db.query(
      `insert into public.care_recipients (account_id, relation, first_name, last_name)
       values ($1, 'child', 'Other', 'Child') returning id`,
      [secondPatient.id],
    )
  ).rows[0].id;
  refused(
    "a patient can't file a document under another account's dependent",
    await add(patient, path, { p_care_recipient_id: dependent }),
    "care_recipient_not_found",
  );

  const added = await add(patient, path, { p_document_on: "2026-10-05" });
  succeeded("a patient adds a checked file", added);
  const documentId = added.data?.[0]?.add_patient_document;
  const row = (
    await db.query(
      `select d.*, d.document_on::text as dated, c.relation
       from public.patient_documents d
       join public.care_recipients c on c.id = d.care_recipient_id
       where d.id = $1`,
      [documentId],
    )
  ).rows[0];
  check(
    "it's filed under the patient themself, trimmed, with its type and size",
    row?.relation === "self" &&
      row.title === "Blood test" &&
      row.dated === "2026-10-05" &&
      row.content_type === "application/pdf" &&
      Number(row.size_bytes) === 2048,
  );
  refused(
    "the same file can't be recorded twice",
    await add(patient, path),
    "document_exists",
  );
  succeeded(
    "a photo is recorded as an image",
    await add(patient, await storedFile(patient, "jpg"), { p_kind: "imaging" }),
  );

  const read = async (caller) =>
    (await as(caller, `select id from public.patient_documents`)).data
      ?.length ?? 0;
  check("the patient reads their documents", (await read(patient)) === 2);
  check("another patient reads nothing", (await read(secondPatient)) === 0);
  check(
    "their doctor reads nothing until sharing exists",
    (await read(doctor)) === 0,
  );
  denied(
    "nobody writes the table directly",
    await as(
      patient,
      `update public.patient_documents set title = 'x' where id = $1`,
      [documentId],
    ),
  );

  const paired = await createPatient();
  await db.query(
    `insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`,
    [paired.id],
  );
  refused(
    "a patient who paired an app needs it to add a document",
    {
      ...(await add(paired, await storedFile(paired))),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );
  succeeded(
    "with the app they can",
    await add({ ...paired, aal: "aal2" }, await storedFile(paired)),
  );
  check(
    "and with only a password they read nothing",
    (await read(paired)) === 0 &&
      (await read({ ...paired, aal: "aal2" })) === 1,
  );

  await db.query(
    `insert into public.patient_documents
       (patient_id, care_recipient_id, kind, title, storage_path, content_type)
     select c.account_id, c.id, 'other', 'Filler', c.account_id || '/filler-' || n || '.pdf',
       'application/pdf'
     from public.care_recipients c, generate_series(1, 498) n
     where c.account_id = $1::uuid and c.relation = 'self'`,
    [patient.id],
  );
  refused(
    "an account holds at most 500 documents",
    await add(patient, await storedFile(patient)),
    "document_limit",
  );
  await db.query(
    `delete from public.patient_documents where patient_id = $1 and title = 'Filler'`,
    [patient.id],
  );

  refused(
    "another patient can't delete it",
    await remove(secondPatient, documentId),
    "document_not_found",
  );
  refused(
    "a doctor can't delete it",
    await remove(doctor, documentId),
    "not_patient",
  );
  const deleted = await remove(patient, documentId);
  check(
    "the patient deletes it and gets the file's path back",
    deleted.data?.[0]?.delete_patient_document === path,
    deleted.error?.message ?? "",
  );
  check(
    "adding and deleting are audited, by the patient, ids only",
    (await audits(documentId))
      .map((entry) => `${entry.action}:${entry.actor_id === patient.id}`)
      .join() === "patient_document.added:true,patient_document.deleted:true",
  );
}

// A doctor's file at the path the app makes, recorded as checked the way the
// server does after verifyUpload passes it.
async function checkedDoctorFile(doctorId, kind, extension = "pdf") {
  const path = `${doctorId}/${kind}-${randomUUID()}.${extension}`;
  await rpc({ role: "service_role" }, "mark_upload_checked", {
    p_bucket: "doctor-documents",
    p_path: path,
    p_owner_id: doctorId,
  });
  return path;
}

// The submission an admin's page showed, as PostgREST would send it.
const doctorSubmittedAt = async (doctorId) =>
  (
    await db.query(
      `select submitted_at::text as at from public.doctor_profiles where id = $1`,
      [doctorId],
    )
  ).rows[0]?.at ?? null;

async function testVerification({ patient }) {
  section("Doctors send documents (FIX-07, ADM-02)");

  const doctor = await createDoctor({ status: "pending" });
  const save = (caller, paths) =>
    rpc(caller, "save_verification_documents", paths);
  const licensePath = await checkedDoctorFile(doctor.id, "license");

  succeeded(
    "a doctor saves a checked document",
    await save(doctor, { p_license_path: licensePath }),
  );
  const savedRow = await doctorRow(doctor.id);
  check(
    "it's stored with the submission time",
    savedRow.license_document_path === licensePath &&
      savedRow.submitted_at !== null,
  );
  refused(
    "a checked file is taken once",
    await save(doctor, { p_license_path: licensePath }),
    "upload_not_checked",
  );
  refused(
    "a file the server didn't check is refused",
    await save(doctor, {
      p_license_path: `${doctor.id}/license-${randomUUID()}.pdf`,
    }),
    "upload_not_checked",
  );
  const photo = await checkedDoctorFile(doctor.id, "photo", "png");
  const unchecked = `${doctor.id}/degree-${randomUUID()}.pdf`;
  refused(
    "one unchecked file refuses the whole save",
    await save(doctor, { p_photo_path: photo, p_degree_path: unchecked }),
    "upload_not_checked",
  );
  check(
    "and nothing changed",
    (await doctorRow(doctor.id)).photo_path === savedRow.photo_path,
  );
  for (const [label, paths] of [
    [
      "a path the app didn't make",
      { p_license_path: `${doctor.id}/license.pdf` },
    ],
    [
      "a type the kind doesn't take",
      { p_degree_path: `${doctor.id}/degree-${randomUUID()}.png` },
    ],
    [
      "a file of another kind",
      { p_photo_path: `${doctor.id}/license-${randomUUID()}.jpg` },
    ],
  ]) {
    refused(`${label} is refused`, await save(doctor, paths), "invalid_path");
  }
  refused(
    "a patient can't use it",
    await save(patient, { p_license_path: licensePath }),
    "not_doctor",
  );
  denied(
    "a guest can't use it",
    await save(null, { p_license_path: licensePath }),
  );
  refused(
    "a doctor account with no profile is refused",
    await save(await createUser("doctor"), { p_license_path: licensePath }),
    "doctor_not_found",
  );
  refused(
    "a path in someone else's folder is refused",
    await save(doctor, {
      p_license_path: `${randomUUID()}/license-${randomUUID()}.pdf`,
    }),
    "invalid_path",
  );
  denied(
    "a doctor can't approve themself",
    await as(
      doctor,
      `update public.doctor_profiles set verification_status = 'approved' where id = $1`,
      [doctor.id],
    ),
  );
  check(
    "the status didn't change",
    (await doctorRow(doctor.id)).verification_status === "pending",
  );

  const asked = await createDoctor({ status: "needs_info" });
  await db.query(
    `update public.doctor_profiles set verification_note = $1 where id = $2`,
    [TAG, asked.id],
  );
  succeeded(
    "new documents answer a request",
    await save(asked, {
      p_degree_path: await checkedDoctorFile(asked.id, "degree"),
    }),
  );
  const answered = await doctorRow(asked.id);
  check(
    "the doctor goes back in the queue, note cleared",
    answered.verification_status === "pending" &&
      answered.verification_note === null,
  );

  for (const status of ["approved", "rejected"]) {
    const closed = await createDoctor({ status });
    refused(
      `${status} doctors can't replace their files`,
      await save(closed, { p_license_path: `${closed.id}/license.pdf` }),
      "verification_closed",
    );
  }
}

async function testReview({ patient }) {
  section("Admins review doctors (ADM-01, ADM-02)");

  const adminUser = await createUser("admin");
  const verified = { ...adminUser, aal: "aal2" };
  const passwordOnly = { ...adminUser, aal: "aal1" };
  const doctor = await createDoctor({ status: "pending", documents: true });
  const review = async (caller, doctorId, decision, note, seen) =>
    rpc(caller, "admin_review_doctor", {
      p_doctor_id: doctorId,
      p_decision: decision,
      p_submitted_at:
        seen === undefined ? await doctorSubmittedAt(doctorId) : seen,
      p_note: note,
    });

  refused(
    "a patient can't review",
    await review(patient, doctor.id, "approved"),
    "not_admin",
  );
  refused(
    "a doctor can't approve themself",
    await review(doctor, doctor.id, "approved"),
    "not_admin",
  );
  refused(
    "an admin without two-factor can't review",
    await review(passwordOnly, doctor.id, "approved"),
    "not_admin",
  );
  refused(
    "the secret key alone can't review",
    await review({ role: "service_role" }, doctor.id, "approved"),
    "not_admin",
  );
  denied("a guest can't review", await review(null, doctor.id, "approved"));

  refused(
    "an unknown decision is refused",
    await review(verified, doctor.id, "maybe"),
    "invalid_decision",
  );
  refused(
    "asking for information needs a note",
    await review(verified, doctor.id, "needs_info", "   "),
    "note_required",
  );
  refused(
    "an unknown doctor is refused",
    await review(verified, randomUUID(), "approved"),
    "doctor_not_found",
  );
  refused(
    "approval needs all three documents",
    await review(
      verified,
      (await createDoctor({ status: "pending" })).id,
      "approved",
    ),
    "documents_missing",
  );
  refused(
    "approval needs a confirmed email",
    await review(
      verified,
      (
        await createDoctor({
          status: "pending",
          confirmed: false,
          documents: true,
        })
      ).id,
      "approved",
    ),
    "email_not_confirmed",
  );

  const resent = await createDoctor({ status: "pending", documents: true });
  await rpc(resent, "save_verification_documents", {
    p_degree_path: await checkedDoctorFile(resent.id, "degree"),
  });
  const seenFirst = await doctorSubmittedAt(resent.id);
  await rpc(resent, "save_verification_documents", {
    p_license_path: await checkedDoctorFile(resent.id, "license"),
  });
  refused(
    "a decision on documents the doctor has since changed is refused",
    await review(verified, resent.id, "approved", undefined, seenFirst),
    "details_changed",
  );
  succeeded(
    "a decision on the latest documents goes through",
    await review(verified, resent.id, "approved"),
  );

  check("before approval they aren't listed", !(await isListed(doctor.id)));
  const approval = await review(verified, doctor.id, "approved");
  check(
    "an admin approves",
    approval.data?.[0]?.admin_review_doctor === doctor.email,
  );
  check("after approval they're listed", await isListed(doctor.id));
  refused(
    "a doctor can't be reviewed twice",
    await review(verified, doctor.id, "rejected", TAG),
    "already_reviewed",
  );

  section("Admin reads (ADM-02, ADM-05, SEC-04)");

  refused(
    "a doctor can't list the queue",
    await rpc(doctor, "admin_doctor_reviews"),
    "not_admin",
  );
  denied(
    "a guest can't list the queue",
    await rpc(null, "admin_doctor_reviews"),
  );
  const queue = await rpc(verified, "admin_doctor_reviews", {
    p_doctor_id: doctor.id,
  });
  check(
    "an admin reads one doctor, with their email",
    queue.data?.length === 1 && queue.data[0].email === doctor.email,
  );

  const log = await rpc(verified, "admin_audit_log", { p_user_id: doctor.id });
  check(
    "the approval is in the audit log",
    log.data?.some(
      (entry) =>
        entry.action === "doctor.approved" &&
        entry.actor_id === adminUser.id &&
        entry.actor_role === "admin",
    ),
  );
  refused(
    "a doctor can't read the audit log",
    await rpc(doctor, "admin_audit_log"),
    "not_admin",
  );
  refused(
    "an admin without two-factor can't read the audit log",
    await rpc(passwordOnly, "admin_audit_log"),
    "not_admin",
  );

  section("The audit log is append-only (SEC-04)");

  const secretKey = { role: "service_role" };
  denied(
    "signed-in users can't read the table",
    await as(verified, `select id from public.audit_log`),
  );
  denied(
    "the secret key can't update it",
    await as(secretKey, `update public.audit_log set action = 'x'`),
  );
  denied(
    "the secret key can't delete from it",
    await as(secretKey, `delete from public.audit_log`),
  );
  denied(
    "the secret key can't write to it directly",
    await as(secretKey, `insert into public.audit_log (action) values ('x')`),
  );
  denied(
    "nobody calls the audit writer directly",
    await as(verified, `select private.write_audit('x', 'x', null)`),
  );

  section("Document access (ADM-02, SEC-07)");

  await db.query(
    `insert into storage.objects (bucket_id, name) values ('doctor-documents', $1)`,
    [`${doctor.id}/license.pdf`],
  );
  const seenFiles = async (caller) =>
    (await as(caller, `select name from storage.objects`)).data?.length ?? 0;
  check("the doctor sees their own file", (await seenFiles(doctor)) === 1);
  check("an admin with two-factor sees it", (await seenFiles(verified)) === 1);
  check(
    "an admin without two-factor doesn't",
    (await seenFiles(passwordOnly)) === 0,
  );
  check("a patient doesn't", (await seenFiles(patient)) === 0);
}

async function createLab({
  status = "pending",
  confirmed = true,
  license = false,
  authority = license ? "punjab" : null,
} = {}) {
  const user = await createUser("lab", { confirmed });
  await db.query(
    `insert into public.lab_profiles (
       id, lab_name, registration_number, contact_person, phone, address,
       verification_status, licensing_authority, license_document_path
     ) values ($1, 'Sql Lab', 'PHC-1', 'Sql Person', '+923000000000', 'Lahore', $2, $3, $4)`,
    [user.id, status, authority, license ? `${user.id}/license-1.pdf` : null],
  );
  // A listed lab has a branch open every day (LAB-14).
  if (status === "approved") await addOpenBranch(user.id);
  return user;
}

// A listed branch open all day, every day, so lab visits can be booked for
// any date.
async function addOpenBranch(labId, name = "Main branch") {
  const {
    rows: [branch],
  } = await db.query(
    `insert into public.lab_branches (lab_id, name, street_address, area, city)
     values ($1, $2, '1 Mall Road', 'Gulberg', 'Lahore') returning id`,
    [labId, name],
  );
  await db.query(
    `insert into public.lab_branch_hours (branch_id, lab_id, weekday, start_time, end_time)
     select $1, $2, d, '00:00', '23:59' from generate_series(0, 6) d`,
    [branch.id, labId],
  );
  return branch.id;
}

// A copy of the report at a new path in its booking's folder, recorded as
// checked, the way the sign-off action stores the stamped PDF (LAB-17).
async function checkedSignedCopy(reportId) {
  const { rows } = await db.query(
    `select lab_id, booking_id from public.lab_reports where id = $1`,
    [reportId],
  );
  const path = `${rows[0].lab_id}/${rows[0].booking_id}/${randomUUID()}.pdf`;
  await rpc({ role: "service_role" }, "mark_upload_checked", {
    p_bucket: "lab-reports",
    p_path: path,
    p_owner_id: rows[0].lab_id,
  });
  return path;
}

// Signs a report off as the caller, giving them sign-off details if they have
// none, so tests of what follows a released report can get one.
async function signOffReport(caller, reportId) {
  const { rows } = await db.query(
    `update public.lab_members
     set signer_name = coalesce(signer_name, 'Dr Sql Signer'),
         signer_title = coalesce(signer_title, 'MBBS, FCPS (Pathology)')
     where user_id = $1
     returning signer_name, signer_title`,
    [caller.id],
  );
  return rpc(caller, "sign_off_lab_report", {
    p_report_id: reportId,
    p_signed_path: await checkedSignedCopy(reportId),
    p_signer_name: rows[0]?.signer_name ?? null,
    p_signer_title: rows[0]?.signer_title ?? null,
  });
}

const labRow = async (id) =>
  (await db.query(`select * from public.lab_profiles where id = $1`, [id]))
    .rows[0];

const isLabListed = async (labId) =>
  ((
    await as(null, `select id from public.lab_directory where id = $1`, [labId])
  ).data?.length ?? 0) === 1;

async function testSignatures({ patient }) {
  section("Doctors' signatures (FIX-19)");

  const adminUser = { ...(await createUser("admin")), aal: "aal2" };
  const save = (caller, path) =>
    rpc(caller, "save_doctor_signature", { p_path: path });
  const signatureAt = async (doctorId) =>
    (
      await db.query(
        `select signature_submitted_at::text as at from public.doctor_profiles where id = $1`,
        [doctorId],
      )
    ).rows[0]?.at ?? null;
  const reviewSignature = async (caller, doctorId, decision, note, seen) =>
    rpc(caller, "admin_review_signature", {
      p_doctor_id: doctorId,
      p_decision: decision,
      p_submitted_at: seen === undefined ? await signatureAt(doctorId) : seen,
      p_note: note,
    });

  // A new doctor: the signature goes with the documents.
  const newcomer = await createDoctor({ status: "pending", documents: true });
  await db.query(
    `update public.doctor_profiles set pending_signature_path = null where id = $1`,
    [newcomer.id],
  );
  refused(
    "approval needs a signature",
    await rpc(adminUser, "admin_review_doctor", {
      p_doctor_id: newcomer.id,
      p_decision: "approved",
      p_submitted_at: await doctorSubmittedAt(newcomer.id),
    }),
    "documents_missing",
  );
  const seenBefore = await doctorSubmittedAt(newcomer.id);
  const first = await checkedDoctorFile(newcomer.id, "signature", "png");
  succeeded(
    "a new doctor saves a checked signature",
    await save(newcomer, first),
  );
  refused(
    "a signature sent while the admin looks counts as new details",
    await rpc(adminUser, "admin_review_doctor", {
      p_doctor_id: newcomer.id,
      p_decision: "approved",
      p_submitted_at: seenBefore,
    }),
    "details_changed",
  );
  refused(
    "a new doctor's signature is checked with their documents",
    await reviewSignature(adminUser, newcomer.id, "approved"),
    "doctor_not_approved",
  );
  succeeded(
    "approving the doctor goes through",
    await rpc(adminUser, "admin_review_doctor", {
      p_doctor_id: newcomer.id,
      p_decision: "approved",
      p_submitted_at: await doctorSubmittedAt(newcomer.id),
    }),
  );
  const approvedRow = await doctorRow(newcomer.id);
  check(
    "approving the doctor approves their signature",
    approvedRow.signature_path === first &&
      approvedRow.pending_signature_path === null,
  );

  // An approved doctor replaces it: the old one keeps printing until checked.
  const second = await checkedDoctorFile(newcomer.id, "signature", "png");
  const replaced = await save(newcomer, second);
  check(
    "an approved doctor sends a new signature",
    !replaced.error && replaced.data?.[0]?.save_doctor_signature === null,
  );
  const waiting = await doctorRow(newcomer.id);
  check(
    "it waits for a check, the old one still prints, and they stay listed",
    waiting.pending_signature_path === second &&
      waiting.signature_path === first &&
      waiting.verification_status === "approved",
  );
  const third = await checkedDoctorFile(newcomer.id, "signature", "webp");
  const swapped = await save(newcomer, third);
  check(
    "sending another returns the unchecked one to delete",
    swapped.data?.[0]?.save_doctor_signature === second,
  );

  refused(
    "a patient can't check signatures",
    await reviewSignature(patient, newcomer.id, "approved"),
    "not_admin",
  );
  refused(
    "an admin without two-factor can't check signatures",
    await reviewSignature(
      { ...adminUser, aal: "aal1" },
      newcomer.id,
      "approved",
    ),
    "not_admin",
  );
  refused(
    "an unknown decision is refused",
    await reviewSignature(adminUser, newcomer.id, "rejected", TAG),
    "invalid_decision",
  );
  refused(
    "asking for a new one needs a note",
    await reviewSignature(adminUser, newcomer.id, "needs_info", " "),
    "note_required",
  );
  refused(
    "an unknown doctor is refused",
    await reviewSignature(adminUser, randomUUID(), "approved"),
    "doctor_not_found",
  );
  refused(
    "a decision on a signature since replaced is refused",
    await reviewSignature(
      adminUser,
      newcomer.id,
      "approved",
      undefined,
      "2020-01-01 00:00:00+00",
    ),
    "details_changed",
  );
  const asked = await reviewSignature(
    adminUser,
    newcomer.id,
    "needs_info",
    TAG,
  );
  check(
    "asking for a new one drops it and returns it to delete",
    asked.data?.[0]?.admin_review_signature?.discarded_path === third &&
      asked.data[0].admin_review_signature.email === newcomer.email,
  );
  const afterAsk = await doctorRow(newcomer.id);
  check(
    "the old one still prints and the note is kept",
    afterAsk.signature_path === first &&
      afterAsk.pending_signature_path === null &&
      afterAsk.signature_note === TAG,
  );
  refused(
    "with nothing waiting there's nothing to check",
    await reviewSignature(adminUser, newcomer.id, "approved"),
    "no_signature_pending",
  );

  const fourth = await checkedDoctorFile(newcomer.id, "signature", "jpg");
  await save(newcomer, fourth);
  check(
    "a new one clears the note",
    (await doctorRow(newcomer.id)).signature_note === null,
  );
  const approval = await reviewSignature(adminUser, newcomer.id, "approved");
  check(
    "an admin approves it, and no approved file is deleted",
    !approval.error &&
      approval.data?.[0]?.admin_review_signature?.discarded_path === null &&
      (await doctorRow(newcomer.id)).signature_path === fourth,
  );

  // What a doctor can send.
  const doctor = await createDoctor();
  refused(
    "an unchecked signature is refused",
    await save(doctor, `${doctor.id}/signature-${randomUUID()}.png`),
    "upload_not_checked",
  );
  for (const [label, path] of [
    ["a PDF", `${doctor.id}/signature-${randomUUID()}.pdf`],
    ["a file of another kind", `${doctor.id}/license-${randomUUID()}.png`],
    ["someone else's folder", `${randomUUID()}/signature-${randomUUID()}.png`],
    ["no path", null],
  ]) {
    refused(`${label} is refused`, await save(doctor, path), "invalid_path");
  }
  refused(
    "a patient can't send one",
    await save(patient, `${patient.id}/signature-${randomUUID()}.png`),
    "not_doctor",
  );
  denied("a guest can't send one", await save(null, "x"));
  refused(
    "a doctor account with no profile is refused",
    await save(await createUser("doctor"), "x"),
    "doctor_not_found",
  );
  const rejected = await createDoctor({ status: "rejected" });
  refused(
    "a rejected doctor can't send one",
    await save(
      rejected,
      await checkedDoctorFile(rejected.id, "signature", "png"),
    ),
    "verification_closed",
  );
  const needsInfo = await createDoctor({ status: "needs_info" });
  await save(
    needsInfo,
    await checkedDoctorFile(needsInfo.id, "signature", "png"),
  );
  check(
    "a signature answers a request for more information",
    (await doctorRow(needsInfo.id)).verification_status === "pending",
  );
  denied(
    "a doctor can't approve their own signature",
    await as(
      doctor,
      `update public.doctor_profiles set signature_path = $2 where id = $1`,
      [doctor.id, `${doctor.id}/signature-x.png`],
    ),
  );

  const log = await rpc(adminUser, "admin_audit_log", {
    p_user_id: newcomer.id,
  });
  check(
    "sending and checking signatures are in the audit log",
    [
      "doctor.signature_submitted",
      "doctor.signature_approved",
      "doctor.signature_needs_info",
    ].every((action) => log.data?.some((entry) => entry.action === action)),
  );
}

async function testPrintDetails({ patient }) {
  section("What a prescription prints (FIX-19)");

  const doctor = await createDoctor();
  const signature = `${doctor.id}/signature-${randomUUID()}.png`;
  await db.query(
    `update public.doctor_profiles set signature_path = $2 where id = $1`,
    [doctor.id, signature],
  );
  await db.query(
    `update public.care_recipients
     set date_of_birth = current_date - interval '34 years 2 months', gender = 'Female', weight_kg = 61
     where account_id = $1 and relation = 'self'`,
    [patient.id],
  );

  const adult = issued(
    await issue(doctor, await startedVisit(doctor, patient)),
  );
  const adultRow = (
    await db.query(`select * from public.prescriptions where id = $1`, [
      adult?.id,
    ])
  ).rows[0];
  check(
    "an adult's age and gender are copied, without weight",
    adultRow?.patient_age_months === 34 * 12 + 2 &&
      adultRow.patient_gender === "Female" &&
      adultRow.patient_weight_kg === null,
  );
  check(
    "the approved signature is copied",
    adultRow?.doctor_signature_path === signature,
  );

  const { rows } = await db.query(
    `insert into public.care_recipients (account_id, relation, first_name, last_name, date_of_birth, gender, weight_kg)
     values ($1, 'child', 'Sql', 'Child', current_date - interval '7 months', 'Male', 7.5) returning id`,
    [patient.id],
  );
  const childVisit = await startedVisit(doctor, patient, {
    from: -90,
    to: -60,
  });
  await db.query(
    `update public.appointments set care_recipient_id = $2 where id = $1`,
    [childVisit, rows[0].id],
  );
  const child = issued(await issue(doctor, childVisit));
  const childRow = (
    await db.query(`select * from public.prescriptions where id = $1`, [
      child?.id,
    ])
  ).rows[0];
  check(
    "a child's age in months, gender and weight are copied",
    childRow?.patient_age_months === 7 &&
      childRow.patient_gender === "Male" &&
      Number(childRow.patient_weight_kg) === 7.5,
  );

  // Later changes don't touch an issued prescription.
  await db.query(
    `update public.care_recipients set weight_kg = 9 where id = $1`,
    [rows[0].id],
  );
  await db.query(
    `update public.doctor_profiles set signature_path = null where id = $1`,
    [doctor.id],
  );
  const kept = (
    await db.query(`select * from public.prescriptions where id = $1`, [
      child?.id,
    ])
  ).rows[0];
  check(
    "an issued prescription keeps what it copied",
    Number(kept?.patient_weight_kg) === 7.5 &&
      kept.doctor_signature_path === signature,
  );

  const unknown = await createPatient();
  const blank = issued(
    await issue(
      doctor,
      await startedVisit(doctor, unknown, { from: -150, to: -120 }),
    ),
  );
  const blankRow = (
    await db.query(`select * from public.prescriptions where id = $1`, [
      blank?.id,
    ])
  ).rows[0];
  check(
    "with no date of birth, gender or signature nothing is copied",
    blankRow &&
      blankRow.patient_age_months === null &&
      blankRow.patient_gender === null &&
      blankRow.patient_weight_kg === null &&
      blankRow.doctor_signature_path === null,
  );
}

async function testLabVerification({ patient }) {
  section("Labs send their details (ADM-04, AUTH-04)");

  const lab = await createLab();
  const newPath = (labId, extension = "pdf") =>
    `${labId}/license-${randomUUID()}.${extension}`;
  // What the server does after verifyUpload passes a file.
  const markChecked = (caller, path, ownerId) =>
    rpc(caller, "mark_upload_checked", {
      p_bucket: "lab-documents",
      p_path: path,
      p_owner_id: ownerId,
    });
  const checkedLicense = async (labId) => {
    const path = newPath(labId);
    await markChecked({ role: "service_role" }, path, labId);
    return path;
  };
  const details = (fields = {}) => ({
    p_registration_number: "  PHC-2024-77  ",
    p_licensing_authority: "punjab",
    p_address: " 12 Mall Road, Lahore ",
    p_license_path: null,
    ...fields,
  });
  const save = (caller, args) => rpc(caller, "save_lab_verification", args);

  const firstPath = await checkedLicense(lab.id);
  const first = await save(lab, details({ p_license_path: firstPath }));
  check(
    "a lab sends its details and a checked licence; nothing was replaced",
    !first.error && first.data?.[0]?.save_lab_verification === null,
    first.error?.message ?? "",
  );
  const saved = await labRow(lab.id);
  check(
    "the details are stored, trimmed, with the submission time",
    saved.registration_number === "PHC-2024-77" &&
      saved.address === "12 Mall Road, Lahore" &&
      saved.licensing_authority === "punjab" &&
      saved.license_document_path === firstPath &&
      saved.submitted_at !== null,
  );
  refused(
    "a checked file is taken once",
    await save(lab, details({ p_license_path: firstPath })),
    "upload_not_checked",
  );

  const secondPath = await checkedLicense(lab.id);
  const replaced = await save(lab, details({ p_license_path: secondPath }));
  check(
    "a new licence returns the one it replaced, for deleting",
    replaced.data?.[0]?.save_lab_verification === firstPath,
  );
  const kept = await save(lab, details());
  check(
    "details alone keep the licence",
    kept.data?.[0]?.save_lab_verification === null &&
      (await labRow(lab.id)).license_document_path === secondPath,
  );

  refused(
    "a file the server didn't check is refused",
    await save(lab, details({ p_license_path: newPath(lab.id) })),
    "upload_not_checked",
  );
  const otherOwner = newPath(lab.id);
  await markChecked({ role: "service_role" }, otherOwner, patient.id);
  refused(
    "a file checked for someone else is refused",
    await save(lab, details({ p_license_path: otherOwner })),
    "upload_not_checked",
  );
  refused(
    "a path in someone else's folder is refused",
    await save(lab, details({ p_license_path: newPath(randomUUID()) })),
    "invalid_path",
  );
  for (const path of [
    `${lab.id}/license-2.pdf`,
    newPath(lab.id, "html"),
    `${lab.id}/photo-${randomUUID()}.pdf`,
  ]) {
    refused(
      `a path the app didn't make is refused (${path.split("/")[1]})`,
      await save(lab, details({ p_license_path: path })),
      "invalid_path",
    );
  }
  refused(
    "a lab without two-factor is refused",
    await save({ ...lab, aal: "aal1" }, details()),
    "second_factor_required",
  );

  for (const [label, caller] of [
    ["a lab", lab],
    ["a patient", patient],
    ["a guest", null],
  ]) {
    denied(
      `${label} can't mark an upload checked`,
      await markChecked(caller, newPath(lab.id), lab.id),
    );
  }
  await db.query(
    `insert into private.checked_uploads (bucket, path, owner_id, checked_at)
     values ('lab-documents', $1, $2, now() - interval '2 days')`,
    [newPath(lab.id), lab.id],
  );
  await checkedLicense(lab.id);
  check(
    "old checked-upload records are cleared",
    (
      await db.query(
        `select count(*)::int as n from private.checked_uploads
         where owner_id = $1 and checked_at < now() - interval '1 day'`,
        [lab.id],
      )
    ).rows[0].n === 0,
  );

  refused("a patient can't use it", await save(patient, details()), "not_lab");
  denied("a guest can't use it", await save(null, details()));
  const noProfile = await createUser("lab");
  refused(
    "a lab account with no membership is refused",
    await save(noProfile, details()),
    "not_lab",
  );
  check(
    "an unknown authority is refused by the table",
    Boolean(
      (await save(lab, details({ p_licensing_authority: "mars" }))).error,
    ),
  );
  check(
    "a blank registration number is refused by the table",
    Boolean((await save(lab, details({ p_registration_number: "   " }))).error),
  );

  for (const column of [
    "verification_status = 'approved'",
    "registration_number = 'X'",
    "address = 'X'",
    "license_document_path = 'x'",
  ]) {
    denied(
      `a lab can't set ${column.split(" ")[0]} itself`,
      await as(lab, `update public.lab_profiles set ${column} where id = $1`, [
        lab.id,
      ]),
    );
  }
  denied(
    "a lab doesn't edit its phone directly either",
    await as(
      lab,
      `update public.lab_profiles set phone = '+923001111111' where id = $1`,
      [lab.id],
    ),
  );
  check(
    "the status didn't change",
    (await labRow(lab.id)).verification_status === "pending",
  );

  const asked = await createLab({ status: "needs_info", license: true });
  await db.query(
    `update public.lab_profiles set verification_note = $1 where id = $2`,
    [TAG, asked.id],
  );
  succeeded("new details answer a request", await save(asked, details()));
  const answered = await labRow(asked.id);
  check(
    "the lab goes back in the queue, note cleared",
    answered.verification_status === "pending" &&
      answered.verification_note === null,
  );

  for (const status of ["approved", "rejected"]) {
    const closed = await createLab({ status, license: true });
    refused(
      `${status} labs can't change their details`,
      await save(closed, details()),
      "verification_closed",
    );
  }

  section("Admins review labs (ADM-04)");

  const adminUser = await createUser("admin");
  const verified = { ...adminUser, aal: "aal2" };
  const passwordOnly = { ...adminUser, aal: "aal1" };
  const ready = await createLab({ license: true });
  // The submission the admin's page showed, as PostgREST would send it.
  const submittedAt = async (labId) =>
    (
      await db.query(
        `select submitted_at::text as at from public.lab_profiles where id = $1`,
        [labId],
      )
    ).rows[0]?.at ?? null;
  const review = async (caller, labId, decision, note, seen) =>
    rpc(caller, "admin_review_lab", {
      p_lab_id: labId,
      p_decision: decision,
      p_submitted_at: seen === undefined ? await submittedAt(labId) : seen,
      p_note: note,
    });

  refused(
    "a patient can't review",
    await review(patient, ready.id, "approved"),
    "not_admin",
  );
  refused(
    "a lab can't approve itself",
    await review(ready, ready.id, "approved"),
    "not_admin",
  );
  refused(
    "an admin without two-factor can't review",
    await review(passwordOnly, ready.id, "approved"),
    "not_admin",
  );
  refused(
    "the secret key alone can't review",
    await review({ role: "service_role" }, ready.id, "approved"),
    "not_admin",
  );
  denied("a guest can't review", await review(null, ready.id, "approved"));
  refused(
    "an unknown decision is refused",
    await review(verified, ready.id, "maybe"),
    "invalid_decision",
  );
  refused(
    "asking for information needs a note",
    await review(verified, ready.id, "needs_info", "  "),
    "note_required",
  );
  refused(
    "an unknown lab is refused",
    await review(verified, randomUUID(), "approved"),
    "lab_not_found",
  );
  refused(
    "approval needs the licence",
    await review(verified, (await createLab()).id, "approved"),
    "documents_missing",
  );
  const noAuthority = await createLab({ license: true, authority: null });
  refused(
    "approval needs the licensing authority",
    await review(verified, noAuthority.id, "approved"),
    "documents_missing",
  );
  refused(
    "approval needs a confirmed email",
    await review(
      verified,
      (await createLab({ license: true, confirmed: false })).id,
      "approved",
    ),
    "email_not_confirmed",
  );

  const resent = await createLab();
  await save(
    resent,
    details({ p_license_path: await checkedLicense(resent.id) }),
  );
  const seenFirst = await submittedAt(resent.id);
  await save(resent, details({ p_registration_number: "PHC-NEW" }));
  refused(
    "a decision on details the lab has since changed is refused",
    await review(verified, resent.id, "approved", undefined, seenFirst),
    "details_changed",
  );
  succeeded(
    "a decision on the latest details goes through",
    await review(verified, resent.id, "approved"),
  );

  check("before approval the lab isn't listed", !(await isLabListed(ready.id)));
  const approval = await review(verified, ready.id, "approved");
  check(
    "an admin approves and gets the lab's email",
    approval.data?.[0]?.admin_review_lab === ready.email,
  );
  check(
    "after approval, without a branch, the lab isn't listed yet",
    !(await isLabListed(ready.id)),
  );
  await addOpenBranch(ready.id);
  check("with a branch it is listed", await isLabListed(ready.id));
  const approved = await labRow(ready.id);
  check(
    "who approved and when are stored",
    approved.verified_by === adminUser.id && approved.verified_at !== null,
  );
  refused(
    "a lab can't be reviewed twice",
    await review(verified, ready.id, "rejected", TAG),
    "already_reviewed",
  );
  check(
    "an approved lab with an unconfirmed email stays unlisted",
    !(await isLabListed(
      (await createLab({ status: "approved", license: true, confirmed: false }))
        .id,
    )),
  );

  const notices = async (userId) =>
    (
      await db.query(
        `select kind, href from public.notifications where user_id = $1`,
        [userId],
      )
    ).rows;
  check(
    "the bell tells the lab, linking to its verification page",
    (await notices(ready.id)).some(
      (row) =>
        row.kind === "verification_approved" &&
        row.href === "/lab/verification",
    ),
  );
  const rejected = await createLab({ license: true });
  await review(verified, rejected.id, "rejected", TAG);
  const rejectedRow = await labRow(rejected.id);
  check(
    "a rejection keeps the note and isn't listed",
    rejectedRow.verification_note === TAG &&
      rejectedRow.verified_at === null &&
      !(await isLabListed(rejected.id)) &&
      (await notices(rejected.id)).some(
        (row) => row.kind === "verification_rejected",
      ),
  );

  section("Admin reads for labs (ADM-04, SEC-04)");

  refused(
    "a lab can't list the queue",
    await rpc(lab, "admin_lab_reviews"),
    "not_admin",
  );
  denied("a guest can't list the queue", await rpc(null, "admin_lab_reviews"));
  const queue = (await rpc(verified, "admin_lab_reviews")).data ?? [];
  const firstDone = queue.findIndex(
    (row) => row.verification_status !== "pending",
  );
  const pending = queue.slice(0, firstDone);
  check(
    "the queue lists pending labs first, oldest first",
    firstDone > 0 &&
      queue
        .slice(firstDone)
        .every((row) => row.verification_status !== "pending") &&
      pending.every(
        (row, index) =>
          index === 0 || pending[index - 1].created_at <= row.created_at,
      ),
  );
  check(
    "p_limit bounds each half of the queue",
    (await rpc(verified, "admin_lab_reviews", { p_limit: 1 })).data?.length ===
      2,
  );
  const one = await rpc(verified, "admin_lab_reviews", { p_lab_id: ready.id });
  check(
    "an admin reads one lab, with its email",
    one.data?.length === 1 && one.data[0].email === ready.email,
  );
  const log = await rpc(verified, "admin_audit_log", { p_user_id: ready.id });
  check(
    "the approval is in the audit log",
    log.data?.some(
      (entry) =>
        entry.action === "lab.approved" &&
        entry.actor_id === adminUser.id &&
        entry.target_type === "lab",
    ),
  );
  const submitted = await rpc(verified, "admin_audit_log", {
    p_user_id: lab.id,
  });
  check(
    "sending details is in the audit log",
    submitted.data?.some((entry) => entry.action === "lab.details_submitted"),
  );

  section("Licence access (ADM-04, SEC-07)");

  await db.query(
    `insert into storage.objects (bucket_id, name) values ('lab-documents', $1)`,
    [secondPath],
  );
  const seenLicences = async (caller) =>
    (
      await as(
        caller,
        `select name from storage.objects where bucket_id = 'lab-documents'`,
      )
    ).data?.length ?? 0;
  check("the lab sees its own licence", (await seenLicences(lab)) === 1);
  check("another lab doesn't", (await seenLicences(ready)) === 0);
  check(
    "an admin with two-factor sees it",
    (await seenLicences(verified)) === 1,
  );
  check(
    "an admin without two-factor doesn't",
    (await seenLicences(passwordOnly)) === 0,
  );
  check("a patient doesn't", (await seenLicences(patient)) === 0);
}

async function testLabCatalog({ patient }) {
  section("Lab catalog (LAB-01)");

  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  // A lab login whose profile is missing.
  const noProfile = await createUser("lab");
  const passwordOnly = { ...lab, aal: "aal1" };

  const saveTest = (caller, fields = {}) =>
    rpc(caller, "save_lab_test", {
      p_test_type_id: "cbc",
      p_price: 1200,
      p_turnaround_hours: 24,
      p_home_collection: true,
      p_preparation: null,
      p_listed: true,
      ...fields,
    });
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const testRow = async (id) =>
    (await db.query(`select * from public.lab_tests where id = $1`, [id]))
      .rows[0];

  const cbc = await saveTest(lab);
  succeeded("a lab adds a test from the shared list", cbc);
  const cbcId = idOf(cbc);

  const again = await saveTest(lab, {
    p_price: 1100,
    p_preparation: "  Come in before 10 am.  ",
  });
  const cbcRow = await testRow(cbcId);
  check(
    "adding the same test again updates it, with the note trimmed",
    idOf(again) === cbcId &&
      cbcRow.price === 1100 &&
      cbcRow.preparation === "Come in before 10 am.",
  );
  await saveTest(lab, { p_price: 1100, p_preparation: "   " });
  check(
    "a blank note falls back to the shared one",
    (await testRow(cbcId)).preparation === null,
  );

  refused(
    "a test not on the shared list is refused",
    await saveTest(lab, { p_test_type_id: "made-up" }),
    "unknown_test",
  );
  refused("a patient can't add tests", await saveTest(patient), "not_lab");
  refused(
    "a lab without two-factor can't",
    await saveTest(passwordOnly),
    "second_factor_required",
  );
  refused(
    "a lab login with no membership can't",
    await saveTest(noProfile),
    "not_lab",
  );
  check(
    "a price of zero is refused",
    (await saveTest(lab, { p_price: 0 })).error?.code === "23514",
  );
  check(
    "a turnaround over 30 days is refused",
    (await saveTest(lab, { p_turnaround_hours: 721 })).error?.code === "23514",
  );

  const pendingLab = await createLab();
  succeeded(
    "a lab under review builds its catalog",
    await saveTest(pendingLab, { p_price: 500 }),
  );

  denied(
    "labs can't write the table directly",
    await as(lab, `update public.lab_tests set price = 1 where id = $1`, [
      cbcId,
    ]),
  );
  check(
    "a lab reads its own tests, not another lab's",
    (await as(lab, `select id from public.lab_tests`)).data?.length === 1 &&
      (
        await as(otherLab, `select id from public.lab_tests where id = $1`, [
          cbcId,
        ])
      ).data?.length === 0,
  );
  denied(
    "guests can't read labs' tests directly",
    await as(null, `select id from public.lab_tests`),
  );

  const setListed = (caller, id, listed) =>
    rpc(caller, "set_lab_test_listed", { p_test_id: id, p_listed: listed });
  succeeded("a lab unlists a test", await setListed(lab, cbcId, false));
  check("it's kept, unlisted", (await testRow(cbcId)).listed === false);
  refused(
    "another lab can't list it",
    await setListed(otherLab, cbcId, true),
    "test_not_found",
  );
  refused("a patient can't", await setListed(patient, cbcId, true), "not_lab");
  refused(
    "a lab without two-factor can't",
    await setListed(passwordOnly, cbcId, true),
    "second_factor_required",
  );
  await setListed(lab, cbcId, true);

  section("Lab packages (LAB-01)");

  const hba1cId = idOf(
    await saveTest(lab, {
      p_test_type_id: "hba1c",
      p_price: 1800,
      p_turnaround_hours: 48,
      p_home_collection: false,
    }),
  );
  const lipidId = idOf(
    await saveTest(lab, { p_test_type_id: "lipid-profile", p_price: 2200 }),
  );
  const otherCbcId = idOf(
    await saveTest(otherLab, {
      p_price: 900,
      p_turnaround_hours: 12,
      p_home_collection: false,
    }),
  );
  const otherTshId = idOf(
    await saveTest(otherLab, { p_test_type_id: "tsh", p_price: 1500 }),
  );

  const savePackage = (caller, fields = {}) =>
    rpc(caller, "save_lab_package", {
      p_package_id: null,
      p_name: "  Diabetes Care ",
      p_description: " ",
      p_price: 2500,
      p_test_ids: [cbcId, hba1cId, hba1cId],
      p_listed: true,
      ...fields,
    });
  const packageTests = async (id) =>
    (
      await db.query(
        `select lab_test_id from public.lab_package_items where package_id = $1`,
        [id],
      )
    ).rows
      .map((row) => row.lab_test_id)
      .sort();

  const created = await savePackage(lab);
  succeeded("a lab makes a package from its tests", created);
  const packageId = idOf(created);
  const packageRow = (
    await db.query(`select * from public.lab_packages where id = $1`, [
      packageId,
    ])
  ).rows[0];
  check(
    "a repeated test counts once; the name is trimmed, a blank description dropped",
    (await packageTests(packageId)).length === 2 &&
      packageRow.name === "Diabetes Care" &&
      packageRow.description === null,
  );

  refused(
    "a package needs at least two tests",
    await savePackage(lab, { p_test_ids: [cbcId] }),
    "package_size",
  );
  refused(
    "another lab's test can't go in",
    await savePackage(lab, { p_test_ids: [cbcId, otherCbcId] }),
    "test_not_found",
  );
  refused("a patient can't make one", await savePackage(patient), "not_lab");
  refused(
    "a lab without two-factor can't",
    await savePackage(passwordOnly),
    "second_factor_required",
  );
  refused(
    "a lab login with no membership can't",
    await savePackage(noProfile),
    "not_lab",
  );

  const edited = await savePackage(lab, {
    p_package_id: packageId,
    p_test_ids: [hba1cId, lipidId],
    p_price: 3500,
  });
  check(
    "editing a package replaces its tests",
    idOf(edited) === packageId &&
      JSON.stringify(await packageTests(packageId)) ===
        JSON.stringify([hba1cId, lipidId].sort()),
    edited.error?.message ?? "",
  );
  refused(
    "another lab can't edit it",
    await savePackage(otherLab, {
      p_package_id: packageId,
      p_test_ids: [otherCbcId, otherTshId],
    }),
    "package_not_found",
  );

  await db.query(
    `insert into public.lab_packages (lab_id, name, price)
     select $1, 'Bulk ' || n, 100 from generate_series(1, 49) as n`,
    [lab.id],
  );
  refused(
    "a lab has at most 50 packages",
    await savePackage(lab),
    "too_many_packages",
  );
  await db.query(
    `delete from public.lab_packages where lab_id = $1 and name like 'Bulk %'`,
    [lab.id],
  );

  const setPackageListed = (caller, id, listed) =>
    rpc(caller, "set_lab_package_listed", {
      p_package_id: id,
      p_listed: listed,
    });
  refused(
    "another lab can't unlist a package",
    await setPackageListed(otherLab, packageId, false),
    "package_not_found",
  );
  refused(
    "a patient can't",
    await setPackageListed(patient, packageId, false),
    "not_lab",
  );
  refused(
    "a lab without two-factor can't",
    await setPackageListed(passwordOnly, packageId, false),
    "second_factor_required",
  );

  section("What patients see (LAB-02)");

  const offers = async (testTypeId) =>
    (
      await as(
        null,
        `select lab_id, price, preparation from public.lab_test_offers
         where test_type_id = $1 order by price`,
        [testTypeId],
      )
    ).data ?? [];
  const catalogRow = async (testTypeId) =>
    (
      await as(null, `select * from public.lab_test_catalog where id = $1`, [
        testTypeId,
      ])
    ).data?.[0];
  const packageOffer = async (id) =>
    (
      await as(null, `select * from public.lab_package_offers where id = $1`, [
        id,
      ])
    ).data?.[0];

  const cbcOffers = await offers("cbc");
  check(
    "a guest compares a test across approved labs, cheapest first",
    cbcOffers.length === 2 &&
      cbcOffers[0].lab_id === otherLab.id &&
      cbcOffers[1].lab_id === lab.id,
    `${cbcOffers.length} offers`,
  );
  check(
    "a lab under review stays out",
    !cbcOffers.some((offer) => offer.lab_id === pendingLab.id),
  );
  check(
    "with no note of its own, a lab shows the shared preparation",
    cbcOffers[0].preparation === "No special preparation needed.",
  );
  // Home collection shows only while the lab collects at home (LAB-06).
  await rpc(lab, "save_lab_service_area", {
    p_id: null,
    p_city: "Lahore",
    p_fee: 300,
    p_note: null,
  });
  await rpc(lab, "save_lab_collection_schedule", {
    p_ranges: JSON.stringify([{ weekday: 1, start: "07:00", end: "11:00" }]),
    p_slot_minutes: 60,
    p_capacity: 2,
    p_notice_hours: 2,
    p_free_above: null,
    p_accepting: true,
  });
  const cbcSummary = await catalogRow("cbc");
  check(
    "the catalog sums a test up: labs, lowest price, fastest result, home collection",
    cbcSummary?.lab_count === 2 &&
      cbcSummary.lowest_price === 900 &&
      cbcSummary.fastest_hours === 12 &&
      cbcSummary.home_collection === true,
    JSON.stringify(cbcSummary ?? {}),
  );
  check(
    "a test no lab offers isn't in the catalog",
    (await catalogRow("ogtt")) === undefined,
  );
  check(
    "search matches other names",
    (
      await as(
        null,
        `select id from public.lab_test_catalog where search_text ilike $1`,
        ["%blood cp%"],
      )
    ).data?.[0]?.id === "cbc",
  );

  await setListed(otherLab, otherCbcId, false);
  check(
    "an unlisted test drops out",
    (await offers("cbc")).length === 1 &&
      (await catalogRow("cbc"))?.lab_count === 1,
  );

  const offer = await packageOffer(packageId);
  check(
    "a package shows its tests' separate price, slowest result and home collection",
    offer?.separate_price === 4000 &&
      offer.turnaround_hours === 48 &&
      offer.home_collection === false &&
      JSON.stringify(offer.test_names) ===
        JSON.stringify(["HbA1c", "Lipid Profile"]),
    JSON.stringify(offer ?? {}),
  );
  await setListed(lab, lipidId, false);
  check(
    "a package with an unlisted test is hidden",
    (await packageOffer(packageId)) === undefined,
  );
  await setListed(lab, lipidId, true);
  succeeded(
    "a lab unlists a package",
    await setPackageListed(lab, packageId, false),
  );
  check(
    "an unlisted package is hidden",
    (await packageOffer(packageId)) === undefined,
  );

  const deletePackage = (caller, id) =>
    rpc(caller, "delete_lab_package", { p_package_id: id });
  refused(
    "another lab can't delete a package",
    await deletePackage(otherLab, packageId),
    "package_not_found",
  );
  refused(
    "a patient can't",
    await deletePackage(patient, packageId),
    "not_lab",
  );
  refused(
    "a lab without two-factor can't",
    await deletePackage(passwordOnly, packageId),
    "second_factor_required",
  );
  succeeded("a lab deletes a package", await deletePackage(lab, packageId));
  check(
    "its tests go with it, and the lab's tests stay",
    (await packageTests(packageId)).length === 0 &&
      (await testRow(hba1cId)) !== undefined,
  );
}

async function testCareRecipients({ patient, secondPatient }) {
  section("Care recipients (PRO-03)");

  const doctor = await createDoctor();
  const selfRow = async (accountId) =>
    (
      await db.query(
        `select * from public.care_recipients
         where account_id = $1 and relation = 'self'`,
        [accountId],
      )
    ).rows[0];

  const self = await selfRow(patient.id);
  check(
    "a new patient gets a self row with their name",
    self?.first_name === "Sql" && self?.last_name === "Patient",
  );

  await db.query(
    `update public.patient_profiles set first_name = 'Renamed' where id = $1`,
    [patient.id],
  );
  check(
    "a name change reaches the self row",
    (await selfRow(patient.id))?.first_name === "Renamed",
  );

  const [slot] = await slotsOf(doctor.id);
  const booked = await rpc(patient, "book_appointment", {
    p_doctor_id: doctor.id,
    p_starts_at: slot.starts_at,
  });
  check(
    "a booking is for the patient themself",
    booked.data?.[0]?.book_appointment?.care_recipient_id === self?.id,
  );

  const visit = await startedVisit(doctor, patient);
  const rx = issued(await issue(doctor, visit));
  check(
    "a prescription names the same person",
    rx?.care_recipient_id === self?.id,
  );

  const noProfile = await createUser("patient");
  const noProfileVisit = await createAppointment(doctor, noProfile, {
    from: 300,
  });
  const fallback = await selfRow(noProfile.id);
  check(
    "an account with no profile still gets a recipient",
    (await appointmentRow(noProfileVisit)).care_recipient_id === fallback?.id &&
      fallback?.first_name === TAG,
  );

  const { rows: dependents } = await db.query(
    `insert into public.care_recipients (account_id, relation, first_name, last_name)
     values ($1, 'parent', 'Mother', 'Patient') returning id`,
    [patient.id],
  );
  const mother = dependents[0].id;

  const otherAccounts = await db
    .query(
      `update public.appointments set care_recipient_id = $1 where id = $2`,
      [(await selfRow(secondPatient.id))?.id, visit],
    )
    .catch((error) => ({ error }));
  check(
    "a record can't name someone from another account",
    otherAccounts.error?.code === "23503",
    otherAccounts.error?.code,
  );

  const secondSelf = await db
    .query(
      `insert into public.care_recipients (account_id, relation, first_name, last_name)
       values ($1, 'self', 'Two', 'Selves')`,
      [patient.id],
    )
    .catch((error) => ({ error }));
  check("an account has one self row", secondSelf.error?.code === "23505");

  const hasRecords = await db
    .query(`delete from public.care_recipients where id = $1`, [self.id])
    .catch((error) => ({ error }));
  check(
    "someone with records can't be deleted alone",
    hasRecords.error?.code === "23503",
    hasRecords.error?.code,
  );

  section("Who can read them (PRO-03, PRV-03)");

  const recipients = `select id from public.care_recipients`;
  check(
    "an account reads its own people",
    (await as(patient, recipients)).data?.length === 2,
  );
  check(
    "another patient reads none of them",
    !(await as(secondPatient, recipients)).data?.some(
      (row) => row.id === mother,
    ),
  );
  check(
    "a doctor doesn't read someone never booked with them",
    !(await as(doctor, recipients)).data?.some((row) => row.id === mother),
  );
  denied("guests read nothing", await as(null, recipients));
  denied(
    "patients can't write them directly",
    await as(
      patient,
      `update public.care_recipients set blood_group = 'O+' where id = $1`,
      [self.id],
    ),
  );
  denied(
    "patients can't write their profile directly",
    await as(
      patient,
      `update public.patient_profiles set phone = '0000000' where id = $1`,
      [patient.id],
    ),
  );

  section("Deleting an account (PRO-03)");

  const leaving = await createPatient();
  const leavingVisit = await startedVisit(doctor, leaving, {
    from: -120,
    to: -90,
  });
  await issue(doctor, leavingVisit);
  const deleted = await db
    .query(`delete from auth.users where id = $1`, [leaving.id])
    .catch((error) => ({ error }));
  check(
    "an account with records can still be deleted",
    !deleted.error,
    deleted.error?.message,
  );
  check("its recipients go with it", (await selfRow(leaving.id)) === undefined);
}

async function testDoctorMedicalProfiles({ patient, secondPatient }) {
  section("Doctors read medical profiles (PRO-02)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const cancelledOnly = await createDoctor();
  const selfOf = async (accountId) =>
    (
      await db.query(
        `select id from public.care_recipients
         where account_id = $1 and relation = 'self'`,
        [accountId],
      )
    ).rows[0].id;

  await createAppointment(doctor, patient, { from: 600 });
  await createAppointment(cancelledOnly, patient, { status: "cancelled" });
  await createAppointment(otherDoctor, secondPatient);
  await db.query(
    `update public.care_recipients set allergies = '{Penicillin}' where id = $1`,
    [await selfOf(patient.id)],
  );

  const self = await selfOf(patient.id);
  const profile = `select id, allergies from public.care_recipients where id = $1`;
  const read = await as(doctor, profile, [self]);
  check(
    "a doctor reads the profile of someone booked with them",
    read.data?.[0]?.allergies?.[0] === "Penicillin",
    read.error?.message,
  );
  check(
    "a doctor with only a cancelled booking reads nothing",
    (await as(cancelledOnly, profile, [self])).data?.length === 0,
  );
  check(
    "a doctor doesn't read another doctor's patient",
    (await as(otherDoctor, profile, [self])).data?.length === 0,
  );
  check(
    "a doctor reads only their own patients",
    (
      await as(doctor, `select account_id from public.care_recipients`)
    ).data?.every((row) => row.account_id === patient.id),
  );
  check(
    "a doctor without a second factor reads nothing",
    (await as({ ...doctor, aal: "aal1" }, profile, [self])).data?.length === 0,
  );

  const { rows: dependents } = await db.query(
    `insert into public.care_recipients (account_id, relation, first_name, last_name)
     values ($1, 'child', 'Child', 'Patient') returning id`,
    [patient.id],
  );
  check(
    "booking the account holder doesn't open their family's profiles",
    (await as(doctor, profile, [dependents[0].id])).data?.length === 0,
  );

  denied(
    "a doctor can't change a profile",
    await as(
      doctor,
      `update public.care_recipients set allergies = '{}' where id = $1`,
      [self],
    ),
  );
  const unchanged = await db.query(
    `select allergies from public.care_recipients where id = $1`,
    [self],
  );
  check(
    "the profile is unchanged",
    unchanged.rows[0].allergies[0] === "Penicillin",
  );
}

async function testPatientAddresses({ patient, secondPatient }) {
  section("Address book (PRO-07)");

  const address = (fields = {}) => ({
    p_id: null,
    p_label: " Home ",
    p_street_address: "House 21, Street 5",
    p_area: "G-10/2",
    p_city: "Islamabad",
    p_contact_phone: "+923001234567",
    p_landmark: "  ",
    ...fields,
  });
  const save = (caller, fields) =>
    rpc(caller, "save_patient_address", address(fields));
  const remove = (caller, id) =>
    rpc(caller, "delete_patient_address", { p_id: id });
  const savedId = (result) => result.data?.[0]?.save_patient_address;
  const rows = async (accountId) =>
    (
      await db.query(
        `select * from public.patient_addresses where account_id = $1 order by created_at`,
        [accountId],
      )
    ).rows;
  const defaults = async (accountId) =>
    (await rows(accountId))
      .filter((row) => row.is_default)
      .map((row) => row.id);

  const first = await save(patient);
  const homeId = savedId(first);
  const [home] = await rows(patient.id);
  check(
    "a patient adds an address, trimmed, and the first is the default",
    home?.id === homeId &&
      home.label === "Home" &&
      home.landmark === null &&
      home.is_default === true,
    first.error?.message,
  );

  const officeId = savedId(
    await save(patient, { p_label: "Office", p_area: "Blue Area" }),
  );
  check(
    "a second address doesn't take the default",
    (await defaults(patient.id)).join() === homeId,
  );

  succeeded(
    "the patient makes another address the default",
    await save(patient, {
      p_id: officeId,
      p_label: "Office",
      p_is_default: true,
    }),
  );
  check(
    "only that one is the default",
    (await defaults(patient.id)).join() === officeId,
  );

  succeeded(
    "editing the default without the flag keeps it the default",
    await save(patient, {
      p_id: officeId,
      p_label: "Work",
      p_is_default: false,
    }),
  );
  check(
    "and the edit is saved",
    (await defaults(patient.id)).join() === officeId &&
      (await rows(patient.id)).find((row) => row.id === officeId)?.label ===
        "Work",
  );

  refused(
    "another patient can't edit it",
    await save(secondPatient, { p_id: homeId }),
    "address_not_found",
  );
  refused(
    "another patient can't delete it",
    await remove(secondPatient, homeId),
    "address_not_found",
  );
  check(
    "another patient reads none of it",
    (await as(secondPatient, `select id from public.patient_addresses`)).data
      ?.length === 0,
  );
  check(
    "the owner reads their own",
    (await as(patient, `select id from public.patient_addresses`)).data
      ?.length === 2,
  );
  denied(
    "nobody writes the table directly",
    await as(
      patient,
      `update public.patient_addresses set label = 'x' where id = $1`,
      [homeId],
    ),
  );

  const doctor = await createDoctor();
  refused("a doctor can't save one", await save(doctor), "not_patient");
  refused(
    "a doctor can't delete one",
    await remove(doctor, homeId),
    "not_patient",
  );
  refused(
    "a blank area is refused",
    await save(patient, { p_area: "  " }),
    "invalid_address",
  );
  refused(
    "a street address over 200 characters is refused",
    await save(patient, { p_street_address: "x".repeat(201) }),
    "invalid_address",
  );
  refused(
    "a phone with letters is refused",
    await save(patient, { p_contact_phone: "call me" }),
    "invalid_address",
  );
  refused(
    "a city outside the list is refused",
    await save(patient, { p_city: "lahore" }),
    "invalid_address",
  );

  const appCities = [
    ...(
      await readFile(new URL("../src/lib/cities.ts", import.meta.url), "utf8")
    ).matchAll(/^\s+"([^"]+)",$/gm),
  ].map((match) => match[1]);
  const { rows: sqlCities } = await db.query(
    `select unnest(private.cities()) as city`,
  );
  check(
    "the database's cities match src/lib/cities.ts",
    appCities.length > 0 &&
      appCities.join("|") === sqlCities.map((row) => row.city).join("|"),
  );

  succeeded("deleting the default works", await remove(patient, officeId));
  check(
    "and the remaining address becomes the default",
    (await defaults(patient.id)).join() === homeId,
  );
  succeeded("deleting the last address works", await remove(patient, homeId));
  check("none are left", (await rows(patient.id)).length === 0);

  for (let index = 0; index < 10; index++) {
    await save(secondPatient, { p_label: `Place ${index}` });
  }
  refused(
    "an eleventh address is refused",
    await save(secondPatient),
    "too_many_addresses",
  );
  const places = await rows(secondPatient.id);
  check(
    "ten addresses, one default",
    places.length === 10 && (await defaults(secondPatient.id)).length === 1,
  );
  await save(secondPatient, {
    p_id: places[5].id,
    p_label: "Place 5",
    p_is_default: true,
  });
  await save(secondPatient, {
    p_id: places[9].id,
    p_label: "Place 9",
    p_is_default: true,
  });
  await remove(secondPatient, places[9].id);
  check(
    "deleting the default hands it to the oldest address",
    (await defaults(secondPatient.id)).join() === places[0].id,
  );

  const paired = await createPatient();
  await db.query(
    `insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`,
    [paired.id],
  );
  check(
    "a patient who paired an app needs it to save an address",
    (await save(paired)).error?.message === "second_factor_required",
  );
  succeeded("with the app they can", await save({ ...paired, aal: "aal2" }));
  check(
    "and with only a password they read nothing",
    (await as(paired, `select id from public.patient_addresses`)).data
      ?.length === 0,
  );
}

async function testHomeCollection({ patient }) {
  section("Home collection setup (LAB-06)");

  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  const noProfile = await createUser("lab");
  const passwordOnly = { ...lab, aal: "aal1" };
  const weekdays = (start, end) =>
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start, end }));

  const saveSchedule = (caller, fields = {}) =>
    rpc(caller, "save_lab_collection_schedule", {
      p_ranges: JSON.stringify([{ weekday: 1, start: "07:00", end: "11:00" }]),
      p_slot_minutes: 60,
      p_capacity: 3,
      p_notice_hours: 2,
      p_free_above: null,
      p_accepting: false,
      ...fields,
    });
  const saveArea = (caller, fields = {}) =>
    rpc(caller, "save_lab_service_area", {
      p_id: null,
      p_city: "Lahore",
      p_fee: 300,
      p_note: null,
      ...fields,
    });
  const deleteArea = (caller, id) =>
    rpc(caller, "delete_lab_service_area", { p_id: id });
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const settings = async (labId) =>
    (
      await db.query(
        `select * from public.lab_collection_settings where lab_id = $1`,
        [labId],
      )
    ).rows[0];
  const hours = async (labId) =>
    (
      await db.query(
        `select weekday, start_time::text, end_time::text
         from public.lab_collection_hours where lab_id = $1 order by weekday, start_time`,
        [labId],
      )
    ).rows;

  succeeded(
    "a lab saves its hours with collection off",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify([
        { weekday: 1, start: "07:00", end: "09:00" },
        { weekday: 1, start: "16:00", end: "18:00" },
      ]),
      p_free_above: 3000,
    }),
  );
  check(
    "the hours and settings are stored",
    (await hours(lab.id)).length === 2 &&
      (await settings(lab.id))?.free_above === 3000 &&
      (await settings(lab.id))?.accepting === false,
  );
  await saveSchedule(lab);
  check(
    "saving again replaces the week",
    (await hours(lab.id)).map((h) => h.start_time).join() === "07:00:00",
  );

  const inLock = (result) => ({ ...result, fn: "lock_collection_lab" });
  refused("a patient can't", inLock(await saveSchedule(patient)), "not_lab");
  refused(
    "a lab without two-factor can't",
    inLock(await saveSchedule(passwordOnly)),
    "second_factor_required",
  );
  refused(
    "a lab login with no membership can't",
    inLock(await saveSchedule(noProfile)),
    "not_lab",
  );
  refused(
    "a slot length off the list is refused",
    await saveSchedule(lab, { p_slot_minutes: 45 }),
    "invalid_collection_settings",
  );
  refused(
    "a capacity over 20 is refused",
    await saveSchedule(lab, { p_capacity: 21 }),
    "invalid_collection_settings",
  );
  refused(
    "a free-above amount of zero is refused",
    await saveSchedule(lab, { p_free_above: 0 }),
    "invalid_collection_settings",
  );
  refused(
    "a time that doesn't parse is refused",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify([{ weekday: 1, start: "25:00", end: "26:00" }]),
    }),
    "invalid_schedule",
  );
  refused(
    "24:00 is refused, as in the editor",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify([{ weekday: 1, start: "20:00", end: "24:00" }]),
    }),
    "invalid_schedule",
  );
  refused(
    "an end before its start is refused",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify([{ weekday: 1, start: "11:00", end: "07:00" }]),
    }),
    "invalid_schedule",
  );
  refused(
    "a range shorter than a slot is refused",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify([{ weekday: 1, start: "07:00", end: "07:30" }]),
    }),
    "invalid_schedule",
  );
  refused(
    "four ranges in a day are refused",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify(
        ["06", "09", "12", "15"].map((hour) => ({
          weekday: 2,
          start: `${hour}:00`,
          end: `${hour}:59`,
        })),
      ),
      p_slot_minutes: 30,
    }),
    "invalid_schedule",
  );
  refused(
    "something other than a list is refused",
    await saveSchedule(lab, { p_ranges: JSON.stringify({ weekday: 1 }) }),
    "invalid_schedule",
  );
  refused(
    "overlapping ranges are refused",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify([
        { weekday: 1, start: "07:00", end: "10:00" },
        { weekday: 1, start: "09:00", end: "11:00" },
      ]),
    }),
    "overlapping_hours",
  );
  check(
    "a refused save leaves the old hours",
    (await hours(lab.id)).length === 1,
  );
  refused(
    "collection can't be on without hours",
    await saveSchedule(lab, { p_ranges: "[]", p_accepting: true }),
    "no_collection_hours",
  );
  refused(
    "or without a city",
    await saveSchedule(lab, { p_accepting: true }),
    "no_service_areas",
  );

  section("Service areas (LAB-06)");

  const lahore = await saveArea(lab, { p_note: "  All of\n  Lahore  " });
  succeeded("a lab adds a city", lahore);
  const lahoreId = idOf(lahore);
  const areaRow = async (id) =>
    (
      await db.query(`select * from public.lab_service_areas where id = $1`, [
        id,
      ])
    ).rows[0];
  check(
    "the note is kept on one line",
    (await areaRow(lahoreId))?.note === "All of Lahore",
  );
  refused(
    "the same city twice is refused",
    await saveArea(lab),
    "duplicate_service_area",
  );
  refused(
    "a city off the list is refused",
    await saveArea(lab, { p_city: "lahore" }),
    "invalid_service_area",
  );
  refused(
    "a negative fee is refused",
    await saveArea(lab, { p_city: "Multan", p_fee: -1 }),
    "invalid_service_area",
  );
  refused(
    "a note over 200 characters is refused",
    await saveArea(lab, { p_city: "Multan", p_note: "x".repeat(201) }),
    "invalid_service_area",
  );
  const sheikhupura = await saveArea(lab, {
    p_city: "Sheikhupura",
    p_fee: 800,
  });
  succeeded("a second city with its own fee", sheikhupura);
  refused(
    "renaming it to a city already there is refused",
    await saveArea(lab, { p_id: idOf(sheikhupura), p_city: "Lahore" }),
    "duplicate_service_area",
  );
  succeeded(
    "a lab edits a city's fee",
    await saveArea(lab, { p_id: lahoreId, p_fee: 0, p_note: " " }),
  );
  check(
    "a free city with no note",
    (await areaRow(lahoreId))?.fee === 0 &&
      (await areaRow(lahoreId))?.note === null,
  );
  refused(
    "another lab can't edit it",
    await saveArea(otherLab, { p_id: lahoreId, p_city: "Multan" }),
    "service_area_not_found",
  );
  refused(
    "or delete it",
    await deleteArea(otherLab, lahoreId),
    "service_area_not_found",
  );
  refused(
    "a patient can't add a city",
    inLock(await saveArea(patient)),
    "not_lab",
  );
  denied(
    "labs can't write the tables directly",
    await as(lab, `update public.lab_service_areas set fee = 1 where id = $1`, [
      lahoreId,
    ]),
  );
  denied(
    "or their hours",
    await as(lab, `delete from public.lab_collection_hours`),
  );
  check(
    "a lab reads its own areas, not another lab's",
    (await as(lab, `select id from public.lab_service_areas`)).data?.length ===
      2 &&
      (await as(otherLab, `select id from public.lab_service_areas`)).data
        ?.length === 0 &&
      (await as(otherLab, `select lab_id from public.lab_collection_settings`))
        .data?.length === 0,
  );
  denied(
    "guests can't read the tables directly",
    await as(null, `select id from public.lab_service_areas`),
  );

  section("What patients see of home collection (LAB-06)");

  const cbc = await rpc(lab, "save_lab_test", {
    p_test_type_id: "cbc",
    p_price: 900,
    p_turnaround_hours: 24,
    p_home_collection: true,
    p_preparation: null,
    p_listed: true,
  });
  const hba1c = await rpc(lab, "save_lab_test", {
    p_test_type_id: "hba1c",
    p_price: 1500,
    p_turnaround_hours: 24,
    p_home_collection: true,
    p_preparation: null,
    p_listed: true,
  });
  const labPackage = await rpc(lab, "save_lab_package", {
    p_package_id: null,
    p_name: "Sugar check",
    p_description: null,
    p_price: 2000,
    p_test_ids: [idOf(cbc), idOf(hba1c)],
    p_listed: true,
  });
  const offerCollects = async () =>
    (
      await as(
        null,
        `select home_collection from public.lab_test_offers where id = $1`,
        [idOf(cbc)],
      )
    ).data?.[0]?.home_collection;
  const packageCollects = async () =>
    (
      await as(
        null,
        `select home_collection from public.lab_package_offers where id = $1`,
        [idOf(labPackage)],
      )
    ).data?.[0]?.home_collection;
  const areasFor = async (labId) =>
    (
      await as(
        null,
        `select city, fee, note, free_above from public.lab_collection_areas
         where lab_id = $1 order by city`,
        [labId],
      )
    ).data ?? [];
  const slots = (labId, days = 7) =>
    rpc(patient, "get_lab_collection_slots", { p_lab_id: labId, p_days: days });

  check(
    "a ticked test shows no home collection while it's off",
    (await offerCollects()) === false && (await packageCollects()) === false,
  );
  check("no cities show", (await areasFor(lab.id)).length === 0);
  check("no slots show", (await slots(lab.id)).data?.length === 0);

  succeeded(
    "with hours and a city, collection goes on",
    await saveSchedule(lab, {
      p_ranges: JSON.stringify(weekdays("00:00", "23:00")),
      p_accepting: true,
      p_free_above: 2500,
    }),
  );
  check(
    "now the test and package show home collection",
    (await offerCollects()) === true && (await packageCollects()) === true,
  );
  const shownAreas = await areasFor(lab.id);
  check(
    "guests see each city's fee and the free-above amount",
    shownAreas.map((area) => `${area.city}:${area.fee}`).join() ===
      "Lahore:0,Sheikhupura:800" && shownAreas[0].free_above === 2500,
  );

  const week = (await slots(lab.id)).data ?? [];
  const now = Date.now();
  check(
    "guests see a week of one-hour slots",
    week.length > 100 &&
      week.every(
        (slot) =>
          new Date(slot.ends_at) - new Date(slot.starts_at) === 3_600_000,
      ),
    `${week.length} slots`,
  );
  check(
    "each with the full capacity",
    week.every((slot) => slot.spots_left === 3),
  );
  check(
    "none inside the two-hour notice",
    week.every(
      (slot) => new Date(slot.starts_at) - now >= 2 * 3_600_000 - 5000,
    ),
  );
  const longest = (await slots(lab.id, 60)).data ?? [];
  check(
    "at most 14 days ahead",
    longest.length > week.length &&
      new Date(longest.at(-1).starts_at) - now <= 15 * 86_400_000,
  );

  refused(
    "the last city can't go while collection is on",
    await deleteArea(lab, idOf(sheikhupura)).then(() =>
      deleteArea(lab, lahoreId),
    ),
    "last_service_area",
  );
  check("it's kept", Boolean(await areaRow(lahoreId)));

  const pendingLab = await createLab();
  await saveArea(pendingLab);
  succeeded(
    "a lab under review sets up collection",
    await saveSchedule(pendingLab, { p_accepting: true }),
  );
  check(
    "but patients don't see it yet",
    (await areasFor(pendingLab.id)).length === 0 &&
      (await slots(pendingLab.id)).data?.length === 0,
  );

  await saveSchedule(lab, { p_accepting: false });
  check(
    "pausing hides the cities, slots and badges",
    (await areasFor(lab.id)).length === 0 &&
      (await slots(lab.id)).data?.length === 0 &&
      (await offerCollects()) === false,
  );
  succeeded("and then the last city can go", await deleteArea(lab, lahoreId));
}

async function testLabBooking({ patient, secondPatient }) {
  section("Booking a lab test (LAB-03)");

  const lab = await createLab({ status: "approved" });
  const pendingLab = await createLab();
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const addTest = async (caller, testTypeId, fields = {}) =>
    idOf(
      await rpc(caller, "save_lab_test", {
        p_test_type_id: testTypeId,
        p_price: 1000,
        p_turnaround_hours: 24,
        p_home_collection: true,
        p_preparation: null,
        p_listed: true,
        ...fields,
      }),
    );
  const cbc = await addTest(lab, "cbc", { p_price: 900 });
  const hba1c = await addTest(lab, "hba1c", { p_price: 1500 });
  const lipid = await addTest(lab, "lipid-profile", { p_price: 2200 });
  const urine = await addTest(lab, "urine-re", {
    p_price: 400,
    p_home_collection: false,
  });
  const unlisted = await addTest(lab, "tsh", { p_listed: false });
  const pendingTest = await addTest(pendingLab, "cbc");
  const sugarPackage = idOf(
    await rpc(lab, "save_lab_package", {
      p_package_id: null,
      p_name: "Sugar check",
      p_description: null,
      p_price: 2000,
      p_test_ids: [cbc, hba1c],
      p_listed: true,
    }),
  );
  check(
    "the fixtures are in place",
    [cbc, hba1c, lipid, urine, unlisted, pendingTest, sugarPackage].every(
      Boolean,
    ),
  );

  const address = async (caller, city) =>
    idOf(
      await rpc(caller, "save_patient_address", {
        p_id: null,
        p_label: "Home",
        p_street_address: "House 1, Street 2",
        p_area: "Model Town",
        p_city: city,
        p_contact_phone: "+923001234567",
      }),
    );
  const lahoreHome = await address(patient, "Lahore");
  const karachiHome = await address(patient, "Karachi");
  const otherHome = await address(secondPatient, "Lahore");
  const child = idOf(
    await rpc(patient, "save_family_member", {
      p_id: null,
      p_first_name: "Little",
      p_last_name: "One",
      p_relation: "child",
      p_date_of_birth: "2018-04-02",
      p_gender: "Female",
    }),
  );

  const localToday = () =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(
      new Date(),
    );
  const addDays = (key, days) =>
    new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY)
      .toISOString()
      .slice(0, 10);

  const book = (caller, fields = {}) =>
    rpc(caller, "book_lab_test", {
      p_request_id: randomUUID(),
      p_lab_id: lab.id,
      p_lab_test_ids: [cbc],
      p_package_ids: [],
      p_collection: "lab",
      p_visit_date: addDays(localToday(), 1),
      p_slot_starts_at: null,
      p_address_id: null,
      p_care_recipient_id: null,
      ...fields,
    });
  const bookingRow = async (id) =>
    (await db.query(`select * from public.lab_bookings where id = $1`, [id]))
      .rows[0];
  const itemsOf = async (id) =>
    (
      await db.query(
        `select name, price, test_names, lab_test_id, package_id
         from public.lab_booking_items where booking_id = $1 order by name`,
        [id],
      )
    ).rows;

  denied("a guest can't book", await book(null));
  refused("a lab can't book", await book(lab), "not_patient");

  const visit = await book(patient, {
    p_lab_test_ids: [cbc, hba1c],
    p_care_recipient_id: child,
  });
  succeeded("a patient books two tests as a lab visit", visit);
  const visitId = idOf(visit);
  const visitRow = await bookingRow(visitId);
  check(
    "the booking keeps the total, lab and the person tested",
    visitRow?.status === "booked" &&
      visitRow.collection === "lab" &&
      visitRow.subtotal === 2400 &&
      visitRow.collection_fee === 0 &&
      visitRow.total === 2400 &&
      visitRow.lab_name === "Sql Lab" &&
      visitRow.care_recipient_name === "Little One" &&
      visitRow.care_recipient_relation === "child" &&
      visitRow.care_recipient_gender === "Female" &&
      visitRow.patient_name === "Sql Patient" &&
      visitRow.payment_method === "cash" &&
      visitRow.payment_status === "unpaid" &&
      visitRow.street_address === null,
  );
  const visitItems = await itemsOf(visitId);
  check(
    "each item keeps its name and price",
    visitItems.map((item) => `${item.name}:${item.price}`).join() ===
      "Complete Blood Count (CBC):900,HbA1c (Glycated Haemoglobin):1500" ||
      (visitItems.length === 2 &&
        visitItems.reduce((sum, item) => sum + item.price, 0) === 2400),
    visitItems.map((item) => item.name).join(", "),
  );

  await rpc(lab, "save_lab_test", {
    p_test_type_id: "cbc",
    p_price: 5000,
    p_turnaround_hours: 24,
    p_home_collection: true,
    p_preparation: null,
    p_listed: true,
  });
  check(
    "a later price change leaves the booking alone",
    (await bookingRow(visitId)).total === 2400,
  );
  await rpc(lab, "save_lab_test", {
    p_test_type_id: "cbc",
    p_price: 900,
    p_turnaround_hours: 24,
    p_home_collection: true,
    p_preparation: null,
    p_listed: true,
  });

  const requestId = randomUUID();
  const first = await book(patient, { p_request_id: requestId });
  const again = await book(patient, {
    p_request_id: requestId,
    p_lab_test_ids: [lipid],
  });
  check(
    "sending the same request again returns the same booking",
    idOf(first) && idOf(first) === idOf(again),
  );
  check(
    "and books nothing more",
    (
      await db.query(
        `select count(*)::int as n from public.lab_bookings where request_id = $1`,
        [requestId],
      )
    ).rows[0].n === 1,
  );
  const sameKeyOther = await book(secondPatient, { p_request_id: requestId });
  check(
    "another account's request id is its own",
    idOf(sameKeyOther) && idOf(sameKeyOther) !== idOf(first),
  );

  const pkg = await book(patient, {
    p_lab_test_ids: [lipid],
    p_package_ids: [sugarPackage],
  });
  succeeded("a package and a test book together", pkg);
  const pkgItems = await itemsOf(idOf(pkg));
  check(
    "the package keeps its tests' names",
    pkgItems.some(
      (item) =>
        item.package_id === sugarPackage && item.test_names.length === 2,
    ) && (await bookingRow(idOf(pkg))).subtotal === 4200,
  );

  refused(
    "a missing request id is refused",
    await book(patient, { p_request_id: null }),
    "invalid_booking",
  );
  refused(
    "an unknown collection is refused",
    await book(patient, { p_collection: "post" }),
    "invalid_booking",
  );
  refused(
    "no items is refused",
    await book(patient, { p_lab_test_ids: [] }),
    "invalid_items",
  );
  refused(
    "the same test twice is refused",
    await book(patient, { p_lab_test_ids: [cbc, cbc] }),
    "invalid_items",
  );
  refused(
    "more than 20 items is refused",
    await book(patient, {
      p_lab_test_ids: Array.from({ length: 21 }, () => randomUUID()),
    }),
    "invalid_items",
  );
  refused(
    "a test also inside a package is refused",
    await book(patient, {
      p_lab_test_ids: [cbc],
      p_package_ids: [sugarPackage],
    }),
    "duplicate_test",
  );
  refused(
    "an unlisted test is refused",
    await book(patient, { p_lab_test_ids: [unlisted] }),
    "item_unavailable",
  );
  refused(
    "another lab's test is refused",
    await book(patient, { p_lab_test_ids: [pendingTest] }),
    "item_unavailable",
  );
  refused(
    "a lab under review can't be booked",
    await book(patient, {
      p_lab_id: pendingLab.id,
      p_lab_test_ids: [pendingTest],
    }),
    "lab_not_found",
  );
  refused(
    "someone else's family member is refused",
    await book(secondPatient, { p_care_recipient_id: child }),
    "invalid_care_recipient",
  );
  refused(
    "a visit day in the past is refused",
    await book(patient, { p_visit_date: addDays(localToday(), -1) }),
    "invalid_visit_date",
  );
  refused(
    "a visit day more than 13 days ahead is refused",
    await book(patient, { p_visit_date: addDays(localToday(), 14) }),
    "invalid_visit_date",
  );
  refused(
    "a lab visit needs a day",
    await book(patient, { p_visit_date: null }),
    "invalid_visit_date",
  );

  section("Home collection bookings (LAB-03)");

  const home = (caller, fields = {}) =>
    book(caller, {
      p_collection: "home",
      p_visit_date: null,
      p_address_id: lahoreHome,
      ...fields,
    });
  refused(
    "home collection while it's off is refused",
    await home(patient, { p_slot_starts_at: new Date().toISOString() }),
    "not_collecting",
  );

  await rpc(lab, "save_lab_service_area", {
    p_id: null,
    p_city: "Lahore",
    p_fee: 300,
    p_note: null,
  });
  await rpc(lab, "save_lab_collection_schedule", {
    p_ranges: JSON.stringify(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        start: "00:00",
        end: "23:00",
      })),
    ),
    p_slot_minutes: 60,
    p_capacity: 2,
    p_notice_hours: 1,
    p_free_above: 3000,
    p_accepting: true,
  });
  const slots = async () =>
    (
      await rpc(patient, "get_lab_collection_slots", {
        p_lab_id: lab.id,
        p_days: 14,
      })
    ).data ?? [];
  denied(
    "a guest can't read collection windows, which count bookings",
    await rpc(null, "get_lab_collection_slots", {
      p_lab_id: lab.id,
      p_days: 14,
    }),
  );
  const [slot, nextSlot] = await slots();
  const spotsAt = async (startsAt) =>
    (await slots()).find(
      (item) =>
        new Date(item.starts_at).getTime() === new Date(startsAt).getTime(),
    )?.spots_left;

  const homeBooking = await home(patient, { p_slot_starts_at: slot.starts_at });
  succeeded("a patient books a home collection window", homeBooking);
  const homeRow = await bookingRow(idOf(homeBooking));
  check(
    "it copies the address and charges the city's fee",
    homeRow?.collection === "home" &&
      homeRow.city === "Lahore" &&
      homeRow.street_address === "House 1, Street 2" &&
      homeRow.contact_phone === "+923001234567" &&
      homeRow.collection_fee === 300 &&
      homeRow.total === 1200 &&
      homeRow.care_recipient_relation === "self" &&
      new Date(homeRow.slot_starts_at).getTime() ===
        new Date(slot.starts_at).getTime(),
  );
  check("the window has one visit left", (await spotsAt(slot.starts_at)) === 1);

  const free = await home(patient, {
    p_lab_test_ids: [lipid, hba1c],
    p_slot_starts_at: nextSlot.starts_at,
  });
  check(
    "the fee is waived above the lab's amount",
    (await bookingRow(idOf(free)))?.collection_fee === 0 &&
      (await bookingRow(idOf(free))).total === 3700,
  );

  await home(secondPatient, {
    p_address_id: otherHome,
    p_slot_starts_at: slot.starts_at,
  });
  check("now it's full", (await spotsAt(slot.starts_at)) === 0);
  refused(
    "a full window is refused",
    await home(patient, { p_slot_starts_at: slot.starts_at }),
    "slot_full",
  );

  refused(
    "a time that isn't a window is refused",
    await home(patient, {
      p_slot_starts_at: new Date(
        Date.now() + 26 * 60 * MINUTE + 17 * 60_000,
      ).toISOString(),
    }),
    "slot_unavailable",
  );
  refused(
    "a test the lab doesn't collect at home is refused",
    await home(patient, {
      p_lab_test_ids: [urine],
      p_slot_starts_at: nextSlot.starts_at,
    }),
    "no_home_collection",
  );
  refused(
    "someone else's address is refused",
    await home(patient, {
      p_address_id: otherHome,
      p_slot_starts_at: nextSlot.starts_at,
    }),
    "invalid_address",
  );
  refused(
    "a city the lab doesn't collect in is refused",
    await home(patient, {
      p_address_id: karachiHome,
      p_slot_starts_at: nextSlot.starts_at,
    }),
    "area_not_served",
  );

  section("Who reads lab bookings (LAB-03, PRV-03)");

  const read = async (caller, table = "lab_bookings") =>
    (await as(caller, `select id from public.${table}`)).data ?? [];
  const otherLab = await createLab({ status: "approved" });
  check(
    "the patient reads their bookings and items",
    (await read(patient)).some((row) => row.id === visitId) &&
      (await read(patient, "lab_booking_items")).length >= 2,
  );
  check(
    "the lab reads its bookings",
    (await read(lab)).some((row) => row.id === visitId),
  );
  check(
    "another patient and another lab read none of them",
    !(await read(secondPatient)).some((row) => row.id === visitId) &&
      (await read(otherLab)).length === 0 &&
      (await read(otherLab, "lab_booking_items")).length === 0,
  );
  check(
    "a lab without two-factor reads nothing",
    (await read({ ...lab, aal: "aal1" })).length === 0,
  );
  denied(
    "a guest reads nothing",
    await as(null, `select id from public.lab_bookings`),
  );
  const write = await as(
    patient,
    `update public.lab_bookings set total = 1 where id = $1`,
    [visitId],
  );
  denied("nobody writes directly", write);

  const notices = async (userId, kind) =>
    (
      await db.query(
        `select href from public.notifications where user_id = $1 and kind = $2`,
        [userId, kind],
      )
    ).rows;
  check(
    "the patient and the lab get a notice",
    (await notices(patient.id, "lab_booking_booked"))[0]?.href ===
      "/patient/lab-tests" &&
      (await notices(lab.id, "lab_booking_new"))[0]?.href === "/lab/bookings",
  );

  section("Moving a lab booking along (LAB-04)");

  const move = (caller, id, from, to, fields = {}) =>
    rpc(caller, "move_lab_booking", {
      p_booking_id: id,
      p_from_status: from,
      p_to_status: to,
      p_reason: null,
      p_note: null,
      ...fields,
    });
  const eventsOf = async (id) =>
    (
      await db.query(
        `select status, reason, note, changed_by from public.lab_booking_events
         where booking_id = $1 order by created_at, id`,
        [id],
      )
    ).rows;
  const kindsFor = async (userId) =>
    (
      await db.query(
        `select kind from public.notifications where user_id = $1`,
        [userId],
      )
    ).rows.map((row) => row.kind);

  const visitEvents = await eventsOf(visitId);
  check(
    "a new booking starts its history as booked, by the patient",
    visitEvents.length === 1 &&
      visitEvents[0].status === "booked" &&
      visitEvents[0].changed_by === patient.id,
  );
  denied(
    "a guest can't move a booking",
    await move(null, visitId, "booked", "cancelled"),
  );
  refused(
    "a patient can't move a booking",
    await move(patient, visitId, "booked", "cancelled", {
      p_reason: "patient_request",
    }),
    "not_lab",
  );
  refused(
    "another lab can't move it",
    await move(otherLab, visitId, "booked", "cancelled", {
      p_reason: "patient_request",
    }),
    "booking_not_found",
  );
  refused(
    "a sample can't be collected before the booked day",
    await move(lab, visitId, "booked", "sample_collected"),
    "too_early",
  );
  refused(
    "a booking without a status to move from is refused",
    await move(lab, visitId, null, "sample_collected"),
    "invalid_move",
  );

  const todayId = idOf(await book(patient, { p_visit_date: localToday() }));
  refused(
    "steps can't be skipped",
    await move(lab, todayId, "booked", "processing"),
    "invalid_move",
  );
  refused(
    "a move from a status the booking isn't in is refused",
    await move(lab, todayId, "processing", "report_ready"),
    "status_changed",
  );
  check(
    "a lab without two-factor can't move it",
    (await move({ ...lab, aal: "aal1" }, todayId, "booked", "sample_collected"))
      .error?.message === "second_factor_required",
  );
  succeeded(
    "on the day, the lab marks the sample collected",
    await move(lab, todayId, "booked", "sample_collected"),
  );
  refused(
    "a second click on the same step is refused",
    await move(lab, todayId, "booked", "sample_collected"),
    "status_changed",
  );
  refused(
    "a forward move takes no reason",
    await move(lab, todayId, "sample_collected", "processing", {
      p_reason: "other",
    }),
    "invalid_reason",
  );
  refused(
    "a forward move takes no note",
    await move(lab, todayId, "sample_collected", "processing", {
      p_note: "Done",
    }),
    "invalid_note",
  );
  refused(
    "asking for a new sample needs a reason",
    await move(lab, todayId, "sample_collected", "recollection_needed"),
    "reason_required",
  );
  refused(
    "a cancel reason doesn't fit a new sample",
    await move(lab, todayId, "sample_collected", "recollection_needed", {
      p_reason: "patient_request",
    }),
    "invalid_reason",
  );
  refused(
    "'other' needs a note",
    await move(lab, todayId, "sample_collected", "recollection_needed", {
      p_reason: "other",
      p_note: "  ",
    }),
    "note_required",
  );
  refused(
    "a note of only line breaks and tabs counts as none",
    await move(lab, todayId, "sample_collected", "recollection_needed", {
      p_reason: "other",
      p_note: "\n\t\r\n",
    }),
    "note_required",
  );
  refused(
    "a note over 500 characters is refused",
    await move(lab, todayId, "sample_collected", "recollection_needed", {
      p_reason: "other",
      p_note: "x".repeat(501),
    }),
    "invalid_note",
  );
  succeeded(
    "the lab asks for a new sample with a reason and a note",
    await move(lab, todayId, "sample_collected", "recollection_needed", {
      p_reason: "sample_haemolysed",
      p_note: "Please come in the morning.\r\nNo need to fast.",
    }),
  );
  const recollect = await bookingRow(todayId);
  check(
    "the booking shows the reason and the note, line breaks normalised",
    recollect.status === "recollection_needed" &&
      recollect.status_reason === "sample_haemolysed" &&
      recollect.status_note === "Please come in the morning.\nNo need to fast.",
  );
  for (const [from, to] of [
    ["recollection_needed", "sample_collected"],
    ["sample_collected", "processing"],
  ]) {
    succeeded(
      `the lab moves it from ${from} to ${to}`,
      await move(lab, todayId, from, to),
    );
  }

  section("Publishing a lab report (LAB-05)");

  // A report at the path the app makes, recorded as checked the way the
  // server does after verifyUpload passes it.
  const checkedReport = async (owner, bookingId, extension = "pdf") => {
    const path = `${owner.id}/${bookingId}/${randomUUID()}.${extension}`;
    await rpc({ role: "service_role" }, "mark_upload_checked", {
      p_bucket: "lab-reports",
      p_path: path,
      p_owner_id: owner.id,
    });
    return path;
  };
  const publish = (caller, id, path) =>
    rpc(caller, "publish_lab_report", { p_booking_id: id, p_path: path });
  const reportsOf = async (id) =>
    (
      await db.query(
        `select id, version, storage_path, uploaded_by, replaced_at
         from public.lab_reports where booking_id = $1`,
        [id],
      )
    ).rows;

  refused(
    "report ready can't be marked without a report",
    {
      ...(await move(lab, todayId, "processing", "report_ready")),
      fn: "require_lab_report",
    },
    "report_required",
  );
  const reportPath = await checkedReport(lab, todayId);
  denied(
    "a guest can't publish a report",
    await publish(null, todayId, reportPath),
  );
  refused(
    "a patient can't publish a report",
    await publish(patient, todayId, reportPath),
    "not_lab",
  );
  refused(
    "another lab can't publish to this booking",
    await publish(otherLab, todayId, await checkedReport(otherLab, todayId)),
    "booking_not_found",
  );
  refused(
    "a booking not yet being processed can't take a report",
    await publish(lab, visitId, await checkedReport(lab, visitId)),
    "status_changed",
  );
  refused(
    "a report filed under another booking is refused",
    await publish(lab, todayId, await checkedReport(lab, visitId)),
    "invalid_path",
  );
  refused(
    "only a PDF is taken",
    await publish(lab, todayId, await checkedReport(lab, todayId, "jpg")),
    "invalid_path",
  );
  refused(
    "a file the server didn't check is refused",
    await publish(lab, todayId, `${lab.id}/${todayId}/${randomUUID()}.pdf`),
    "upload_not_checked",
  );
  check(
    "a lab without two-factor can't publish",
    (await publish({ ...lab, aal: "aal1" }, todayId, reportPath)).error
      ?.message === "second_factor_required",
  );
  const published = await publish(lab, todayId, reportPath);
  succeeded("the lab publishes the report", published);
  const [report] = await reportsOf(todayId);
  check(
    "the report is filed as the booking's first version, by the lab",
    report?.id === published.data?.[0]?.publish_lab_report &&
      report.version === 1 &&
      report.storage_path === reportPath &&
      report.uploaded_by === lab.id &&
      report.replaced_at === null,
  );
  refused(
    "a second click doesn't upload twice",
    await publish(lab, todayId, await checkedReport(lab, todayId)),
    "report_awaiting_sign_off",
  );
  check(
    "uploading is audited, ids only",
    (
      await db.query(
        `select details from public.audit_log
         where action = 'lab_report.uploaded' and target_id = $1`,
        [todayId],
      )
    ).rows[0]?.details?.report_id === report?.id,
  );
  check(
    "the report waits for sign-off with the booking still in processing (LAB-17)",
    (await bookingRow(todayId)).status === "processing",
  );
  succeeded("the lab signs it off", await signOffReport(lab, report.id));
  refused(
    "once signed off, another upload finds it ready",
    await publish(lab, todayId, await checkedReport(lab, todayId)),
    "status_changed",
  );
  const reportsSeenBy = async (caller) =>
    (
      await as(
        caller,
        `select count(*)::int as n from public.lab_reports where booking_id = $1`,
        [todayId],
      )
    ).data?.[0]?.n ?? 0;
  check(
    "the patient and the lab read the report; others don't",
    (await reportsSeenBy(patient)) === 1 &&
      (await reportsSeenBy(lab)) === 1 &&
      (await reportsSeenBy(secondPatient)) === 0 &&
      (await reportsSeenBy(otherLab)) === 0 &&
      (await reportsSeenBy({ ...lab, aal: "aal1" })) === 0,
  );
  denied(
    "nobody files a report directly",
    await as(
      lab,
      `insert into public.lab_reports (booking_id, lab_id, patient_id, care_recipient_id, storage_path)
       select id, lab_id, patient_id, care_recipient_id, $2 from public.lab_bookings where id = $1`,
      [visitId, `${lab.id}/${visitId}/${randomUUID()}.pdf`],
    ),
  );

  const ready = await bookingRow(todayId);
  check(
    "a forward move clears the reason and note",
    ready.status === "report_ready" &&
      ready.status_reason === null &&
      ready.status_note === null,
  );
  const history = await eventsOf(todayId);
  check(
    "every move is kept in order, by the lab",
    history.map((event) => event.status).join() ===
      "booked,sample_collected,recollection_needed,sample_collected,processing,report_ready" &&
      history.slice(1).every((event) => event.changed_by === lab.id) &&
      history[2].reason === "sample_haemolysed",
  );
  await db.query(
    `update public.lab_bookings set status = status, status_note = null where id = $1`,
    [todayId],
  );
  check(
    "writing the same status again adds no history",
    (await eventsOf(todayId)).length === 6,
  );
  refused(
    "a finished booking can't move again",
    await move(lab, todayId, "report_ready", "cancelled", {
      p_reason: "other",
      p_note: "Mistake",
    }),
    "invalid_move",
  );
  const patientKinds = await kindsFor(patient.id);
  check(
    "the patient gets a notice at each step",
    [
      "lab_booking_sample_collected",
      "lab_booking_recollection_needed",
      "lab_booking_processing",
      "lab_booking_report_ready",
    ].every((kind) => patientKinds.includes(kind)),
  );
  check(
    "the lab gets no notice for its own moves",
    !(await kindsFor(lab.id)).some((kind) =>
      ["lab_booking_sample_collected", "lab_booking_report_ready"].includes(
        kind,
      ),
    ),
  );

  const homeId = idOf(homeBooking);
  succeeded(
    "the lab cancels a home collection the patient phoned about",
    await move(lab, homeId, "booked", "cancelled", {
      p_reason: "patient_request",
    }),
  );
  check(
    "cancelling frees a visit in the window",
    (await spotsAt(slot.starts_at)) === 1,
  );
  check(
    "the patient is told it was cancelled",
    (await kindsFor(patient.id)).includes("lab_booking_cancelled"),
  );
  refused(
    "a cancelled booking can't move again",
    await move(lab, homeId, "cancelled", "sample_collected"),
    "invalid_move",
  );

  const historySeenBy = async (caller) =>
    (
      await as(
        caller,
        `select count(*)::int as n from public.lab_booking_events where booking_id = $1`,
        [todayId],
      )
    ).data?.[0]?.n ?? 0;
  check(
    "the patient and the lab read the history; others don't",
    (await historySeenBy(patient)) === 6 &&
      (await historySeenBy(lab)) === 6 &&
      (await historySeenBy(secondPatient)) === 0 &&
      (await historySeenBy(otherLab)) === 0 &&
      (await historySeenBy({ ...lab, aal: "aal1" })) === 0,
  );
  denied(
    "nobody writes the history directly",
    await as(
      lab,
      `insert into public.lab_booking_events (booking_id, lab_id, patient_id, status)
       values ($1, $2, $3, 'report_ready')`,
      [visitId, lab.id, patient.id],
    ),
  );

  section("The patient changes or cancels a lab booking (LAB-20)");

  check(
    "a lab's cancellation is marked as the lab's",
    (await bookingRow(homeId)).cancelled_by === "lab",
  );
  const cancel = (caller, id, fields = {}) =>
    rpc(caller, "cancel_lab_booking", {
      p_booking_id: id,
      p_reason: "no_longer_needed",
      p_note: null,
      ...fields,
    });
  const reschedule = (caller, id, fields = {}) =>
    rpc(caller, "reschedule_lab_booking", {
      p_booking_id: id,
      p_visit_date: null,
      p_slot_starts_at: null,
      ...fields,
    });
  const timing = async (id) =>
    (
      await db.query(
        `select visit_date::text as day, slot_starts_at, slot_ends_at, reschedule_count
         from public.lab_bookings where id = $1`,
        [id],
      )
    ).rows[0];
  const moves = async (id) =>
    (
      await db.query(
        `select visit_date::text as day, changed_by from public.lab_booking_events
         where booking_id = $1 and kind = 'rescheduled' order by created_at, id`,
        [id],
      )
    ).rows;

  const visitChange = idOf(await book(patient));
  const inDays = (days) => ({ p_visit_date: addDays(localToday(), days) });
  refused(
    "a lab can't reschedule as the patient",
    await reschedule(lab, visitChange, inDays(2)),
    "not_patient",
  );
  refused(
    "another patient can't reschedule it",
    await reschedule(secondPatient, visitChange, inDays(2)),
    "booking_not_found",
  );
  refused(
    "a reschedule needs a booking",
    await reschedule(patient, null, inDays(2)),
    "booking_not_found",
  );
  refused(
    "a day past two weeks is refused",
    await reschedule(patient, visitChange, inDays(14)),
    "invalid_visit_date",
  );
  refused(
    "a lab visit can't take a window",
    await reschedule(patient, visitChange, {
      ...inDays(2),
      p_slot_starts_at: nextSlot.starts_at,
    }),
    "invalid_visit_date",
  );
  succeeded(
    "the patient moves a lab visit to another day",
    await reschedule(patient, visitChange, inDays(3)),
  );
  succeeded(
    "the same day again is accepted",
    await reschedule(patient, visitChange, inDays(3)),
  );
  const movedVisit = await timing(visitChange);
  const visitMoves = await moves(visitChange);
  check(
    "the new day is kept once, by the patient",
    movedVisit.day === addDays(localToday(), 3) &&
      movedVisit.reschedule_count === 1 &&
      visitMoves.length === 1 &&
      visitMoves[0].day === movedVisit.day &&
      visitMoves[0].changed_by === patient.id,
  );
  check(
    "the lab is told",
    (await kindsFor(lab.id)).includes("lab_booking_rescheduled"),
  );
  check(
    "the tracker's steps aren't moved",
    (await eventsOf(visitChange)).filter((event) => event.status === "booked")
      .length === 2 &&
      (
        await db.query(
          `select count(*)::int as n from public.lab_booking_events
           where booking_id = $1 and kind = 'status'`,
          [visitChange],
        )
      ).rows[0].n === 1,
  );

  await db.query(
    `update public.lab_profiles set verification_status = 'pending' where id = $1`,
    [lab.id],
  );
  refused(
    "a lab that's no longer listed takes no new day",
    await reschedule(patient, visitChange, inDays(4)),
    "lab_not_found",
  );
  await db.query(
    `update public.lab_profiles set verification_status = 'approved' where id = $1`,
    [lab.id],
  );
  succeeded("a second move", await reschedule(patient, visitChange, inDays(4)));
  succeeded("a third move", await reschedule(patient, visitChange, inDays(5)));
  refused(
    "a fourth is refused",
    await reschedule(patient, visitChange, inDays(6)),
    "reschedule_limit",
  );

  const windows = await slots();
  const [, , fromWindow, fullWindow, toWindow] = windows;
  const homeChange = idOf(
    await home(patient, { p_slot_starts_at: fromWindow.starts_at }),
  );
  refused(
    "a home collection can't take a day",
    await reschedule(patient, homeChange, inDays(2)),
    "slot_unavailable",
  );
  refused(
    "a time that isn't a window is refused",
    await reschedule(patient, homeChange, {
      p_slot_starts_at: new Date(
        new Date(toWindow.starts_at).getTime() + 17 * 60_000,
      ).toISOString(),
    }),
    "slot_unavailable",
  );
  for (let i = 0; i < 2; i++) {
    await home(secondPatient, {
      p_address_id: otherHome,
      p_slot_starts_at: fullWindow.starts_at,
    });
  }
  refused(
    "a full window is refused",
    await reschedule(patient, homeChange, {
      p_slot_starts_at: fullWindow.starts_at,
    }),
    "slot_full",
  );

  await db.query(
    `update public.lab_collection_settings set accepting = false where lab_id = $1`,
    [lab.id],
  );
  refused(
    "no new window once the lab stops collecting",
    await reschedule(patient, homeChange, {
      p_slot_starts_at: toWindow.starts_at,
    }),
    "not_collecting",
  );
  await db.query(
    `update public.lab_collection_settings set accepting = true where lab_id = $1`,
    [lab.id],
  );
  await db.query(
    `update public.lab_bookings set city = 'Karachi' where id = $1`,
    [homeChange],
  );
  refused(
    "no new window once the lab stops collecting in the city",
    await reschedule(patient, homeChange, {
      p_slot_starts_at: toWindow.starts_at,
    }),
    "area_not_served",
  );
  await db.query(
    `update public.lab_bookings set city = 'Lahore' where id = $1`,
    [homeChange],
  );

  await db.query(
    `update public.lab_tests set home_collection = false where id = $1`,
    [cbc],
  );
  refused(
    "no new window once a test can't be collected at home",
    await reschedule(patient, homeChange, {
      p_slot_starts_at: toWindow.starts_at,
    }),
    "no_home_collection",
  );
  await db.query(
    `update public.lab_tests set home_collection = true where id = $1`,
    [cbc],
  );

  succeeded(
    "the patient moves a home collection to another window",
    await reschedule(patient, homeChange, {
      p_slot_starts_at: toWindow.starts_at,
    }),
  );
  const movedHome = await timing(homeChange);
  check(
    "the window, its end and its day move together, and the old place frees",
    new Date(movedHome.slot_starts_at).getTime() ===
      new Date(toWindow.starts_at).getTime() &&
      new Date(movedHome.slot_ends_at).getTime() ===
        new Date(toWindow.ends_at).getTime() &&
      movedHome.day ===
        new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(
          new Date(toWindow.starts_at),
        ) &&
      (await spotsAt(fromWindow.starts_at)) === 2 &&
      (await spotsAt(toWindow.starts_at)) === 1,
  );

  refused(
    "a lab can't cancel as the patient",
    await cancel(lab, homeChange),
    "not_patient",
  );
  refused(
    "another patient can't cancel it",
    await cancel(secondPatient, homeChange),
    "booking_not_found",
  );
  refused(
    "a cancellation needs a booking",
    await cancel(patient, null),
    "booking_not_found",
  );
  refused(
    "a cancellation needs a reason",
    await cancel(patient, homeChange, { p_reason: null }),
    "reason_required",
  );
  refused(
    "the lab's reasons aren't the patient's",
    await cancel(patient, homeChange, { p_reason: "patient_absent" }),
    "invalid_reason",
  );
  refused(
    "nor the patient's the lab's",
    await move(lab, visitChange, "booked", "cancelled", {
      p_reason: "no_longer_needed",
    }),
    "invalid_reason",
  );
  refused(
    "a long note is refused",
    await cancel(patient, homeChange, { p_note: "x".repeat(501) }),
    "invalid_note",
  );
  refused(
    "other needs a note",
    await cancel(patient, homeChange, { p_reason: "other", p_note: "  " }),
    "note_required",
  );
  const unsigned = await db
    .query(
      `update public.lab_bookings
       set status = 'cancelled', status_reason = 'no_longer_needed', cancelled_by = null
       where id = $1`,
      [homeChange],
    )
    .then(
      () => null,
      (error) => error.message,
    );
  check(
    "a cancellation always says who cancelled",
    unsigned?.includes("check constraint") ?? false,
    unsigned ?? "accepted",
  );
  const labCancelNotices = (await kindsFor(lab.id)).filter(
    (kind) => kind === "lab_booking_cancelled",
  ).length;
  const patientCancelNotices = (await kindsFor(patient.id)).filter(
    (kind) => kind === "lab_booking_cancelled",
  ).length;
  succeeded(
    "the patient cancels a home collection",
    await cancel(patient, homeChange, {
      p_reason: "other",
      p_note: "  Travelling that week \r\n",
    }),
  );
  succeeded("cancelling again is accepted", await cancel(patient, homeChange));
  const cancelled = await bookingRow(homeChange);
  check(
    "it's cancelled by the patient, with the note trimmed, once",
    cancelled.status === "cancelled" &&
      cancelled.cancelled_by === "patient" &&
      cancelled.status_reason === "other" &&
      cancelled.status_note === "Travelling that week" &&
      (await eventsOf(homeChange)).filter(
        (event) => event.status === "cancelled",
      ).length === 1,
  );
  check(
    "its place in the window frees",
    (await spotsAt(toWindow.starts_at)) === 2,
  );
  check(
    "the lab is told, with a link to its finished list",
    labCancelNotices === 0 &&
      (
        await db.query(
          `select count(*)::int as n from public.notifications
           where user_id = $1 and kind = 'lab_booking_cancelled'
             and href = '/lab/bookings?stage=finished'`,
          [lab.id],
        )
      ).rows[0].n === 1,
  );
  check(
    "the patient gets no notice for their own cancellation",
    (await kindsFor(patient.id)).filter(
      (kind) => kind === "lab_booking_cancelled",
    ).length === patientCancelNotices,
  );
  refused(
    "a cancelled booking can't be moved",
    await reschedule(patient, homeChange, {
      p_slot_starts_at: fromWindow.starts_at,
    }),
    "not_changeable",
  );

  const takenId = idOf(await book(patient, { p_visit_date: localToday() }));
  await move(lab, takenId, "booked", "sample_collected");
  refused(
    "once the sample is taken, the patient can't cancel",
    await cancel(patient, takenId),
    "not_changeable",
  );
  refused(
    "or move it",
    await reschedule(patient, takenId, inDays(2)),
    "not_changeable",
  );
  await move(lab, takenId, "sample_collected", "recollection_needed", {
    p_reason: "sample_clotted",
  });
  succeeded(
    "when a new sample is needed, the patient picks a new day",
    await reschedule(patient, takenId, inDays(1)),
  );
  succeeded(
    "or cancels",
    await cancel(patient, takenId, { p_reason: "another_lab" }),
  );

  section("What bookings hold on to (LAB-03)");

  refused(
    "a booked package can't be deleted",
    await rpc(lab, "delete_lab_package", { p_package_id: sugarPackage }),
    "package_has_bookings",
  );
  refused(
    "a family member with lab bookings can't be removed",
    await rpc(patient, "delete_family_member", { p_id: child }),
    "family_member_has_records",
  );

  const busy = await createPatient();
  let opened = 0;
  for (let i = 0; i < 20; i++) {
    if (!(await book(busy)).error) opened++;
  }
  check("an account can hold 20 open bookings", opened === 20);
  refused("the 21st is refused", await book(busy), "too_many_bookings");
  await db.query(
    `update public.lab_bookings set visit_date = visit_date - 30 where patient_id = $1`,
    [busy.id],
  );
  succeeded(
    "bookings left on past days don't count against the limit",
    await book(busy),
  );

  const gone = await createPatient();
  await book(gone);
  const goneReported = idOf(await book(gone, { p_visit_date: localToday() }));
  for (const [from, to] of [
    ["booked", "sample_collected"],
    ["sample_collected", "processing"],
  ]) {
    await move(lab, goneReported, from, to);
  }
  succeeded(
    "a report is published for the account about to go",
    await publish(lab, goneReported, await checkedReport(lab, goneReported)),
  );
  const goneError = await db
    .query(`delete from auth.users where id = $1`, [gone.id])
    .then(
      () => null,
      (error) => error.message,
    );
  check(
    "deleting an account removes its bookings and reports",
    goneError === null &&
      (
        await db.query(
          `select ((select count(*) from public.lab_bookings where patient_id = $1)
             + (select count(*) from public.lab_reports where patient_id = $1))::int as n`,
          [gone.id],
        )
      ).rows[0].n === 0,
    goneError ?? "",
  );

  const labGone = await db
    .query(`delete from auth.users where id = $1`, [lab.id])
    .then(
      () => null,
      (error) => error.message,
    );
  check(
    "a lab with bookings can delete its account, taking its bookings and reports",
    labGone === null &&
      (
        await db.query(
          `select ((select count(*) from public.lab_bookings where lab_id = $1)
             + (select count(*) from public.lab_reports where lab_id = $1))::int as n`,
          [lab.id],
        )
      ).rows[0].n === 0,
    labGone ?? "",
  );
}

async function testFamilyMembers({ patient, secondPatient }) {
  section("Adding family members (PRO-03)");

  const doctor = await createDoctor();
  const member = (fields = {}) => ({
    p_id: null,
    p_first_name: " Ali ",
    p_last_name: "Patient",
    p_relation: "child",
    p_date_of_birth: "2019-04-02",
    p_allergies: ["Peanuts", " Peanuts ", "", "Dust"],
    ...fields,
  });
  const save = (caller, fields) =>
    rpc(caller, "save_family_member", member(fields));
  const recipient = async (id) =>
    (await db.query(`select * from public.care_recipients where id = $1`, [id]))
      .rows[0];

  const added = await save(patient);
  const childId = added.data?.[0]?.save_family_member;
  const child = childId && (await recipient(childId));
  check(
    "a patient adds a family member",
    child?.account_id === patient.id &&
      child?.relation === "child" &&
      child?.first_name === "Ali",
    added.error?.message,
  );
  check(
    "their lists are cleaned like the patient's own",
    child?.allergies?.join("|") === "Peanuts|Dust",
    JSON.stringify(child?.allergies),
  );

  succeeded(
    "the patient edits them",
    await save(patient, {
      p_id: childId,
      p_first_name: "Aliya",
      p_relation: "child",
      p_blood_group: "B+",
    }),
  );
  check(
    "the edit is saved",
    (await recipient(childId))?.first_name === "Aliya" &&
      (await recipient(childId))?.blood_group === "B+",
  );

  refused("a doctor can't add one", await save(doctor), "not_patient");
  refused(
    "nobody is added as a second self",
    await save(patient, { p_relation: "self" }),
    "invalid_relation",
  );
  refused(
    "a date of birth is required",
    await save(patient, { p_date_of_birth: null }),
    "invalid_date_of_birth",
  );
  refused(
    "a birth date in the future is refused",
    await save(patient, { p_date_of_birth: "2999-01-01" }),
    "invalid_date_of_birth",
  );
  refused(
    "a blank name is refused",
    await save(patient, { p_first_name: "  " }),
    "invalid_profile",
  );
  refused(
    "an unknown blood group is refused",
    await save(patient, { p_blood_group: "C+" }),
    "invalid_profile",
  );
  refused(
    "a list item over 100 characters is refused",
    await save(patient, { p_allergies: ["x".repeat(101)] }),
    "invalid_profile",
  );

  const selfId = (
    await db.query(
      `select id from public.care_recipients where account_id = $1 and relation = 'self'`,
      [patient.id],
    )
  ).rows[0].id;
  refused(
    "the account holder's own row isn't edited here",
    await save(patient, { p_id: selfId }),
    "family_member_not_found",
  );
  refused(
    "another account's family member can't be edited",
    await save(secondPatient, { p_id: childId }),
    "family_member_not_found",
  );
  check(
    "another patient doesn't see them",
    (
      await as(
        secondPatient,
        `select id from public.care_recipients where id = $1`,
        [childId],
      )
    ).data?.length === 0,
  );

  const crowded = await createPatient();
  for (let i = 0; i < 10; i++) await save(crowded, { p_first_name: `Kid${i}` });
  refused(
    "an account holds ten family members at most",
    await save(crowded),
    "too_many_family_members",
  );

  section("Booking for a family member (APT-09, FIX-15)");

  const slots = await slotsOf(doctor.id);
  const book = (caller, slot, recipientId) =>
    rpc(caller, "book_appointment", {
      p_doctor_id: doctor.id,
      p_starts_at: slot.starts_at,
      p_care_recipient_id: recipientId,
    });

  const own = await book(patient, slots[0], null);
  const ownRow = own.data?.[0]?.book_appointment;
  check(
    "a booking without a person is for the account holder",
    ownRow?.care_recipient_id === selfId &&
      ownRow?.care_recipient_relation === "self" &&
      ownRow?.care_recipient_name === ownRow?.patient_name,
    own.error?.message,
  );

  const forChild = await book(patient, slots[2], childId);
  const childRow = forChild.data?.[0]?.book_appointment;
  check(
    "a parent books their child with the same doctor",
    childRow?.care_recipient_id === childId,
    forChild.error?.message,
  );
  check(
    "the booking names the child and keeps the parent as contact",
    childRow?.care_recipient_name === "Aliya Patient" &&
      childRow?.care_recipient_relation === "child" &&
      childRow?.patient_name === ownRow?.patient_name,
  );
  refused(
    "the child can't hold two upcoming visits with one doctor",
    await book(patient, slots[4], childId),
    "already_booked_with_doctor",
  );
  // Same time, another doctor: the account holder can't be on two calls.
  const otherDoctor = await createDoctor();
  const sara = (await save(patient, { p_first_name: "Sara" })).data?.[0]
    ?.save_family_member;
  refused(
    "two visits on one account can't overlap",
    await rpc(patient, "book_appointment", {
      p_doctor_id: otherDoctor.id,
      p_starts_at: slots[0].starts_at,
      p_care_recipient_id: sara,
    }),
    "patient_time_conflict",
  );
  refused(
    "nobody books for another account's family member",
    await book(secondPatient, slots[6], childId),
    "invalid_care_recipient",
  );

  check(
    "the doctor reads the child's medical profile",
    (
      await as(doctor, `select id from public.care_recipients where id = $1`, [
        childId,
      ])
    ).data?.length === 1,
  );

  const childVisit = await createAppointment(doctor, patient, {
    from: -30,
    to: 0,
  });
  await db.query(
    `update public.appointments
     set care_recipient_id = $1, care_recipient_name = 'Aliya Patient', care_recipient_relation = 'child'
     where id = $2`,
    [childId, childVisit],
  );
  const rx = issued(await issue(doctor, childVisit));
  check(
    "the prescription names the child",
    rx?.care_recipient_name === "Aliya Patient" &&
      rx?.care_recipient_relation === "child" &&
      rx?.care_recipient_id === childId,
  );

  section("Removing family members (PRO-03)");

  refused(
    "someone with records can't be removed",
    await rpc(patient, "delete_family_member", { p_id: childId }),
    "family_member_has_records",
  );
  refused(
    "a doctor can't remove one",
    await rpc(doctor, "delete_family_member", { p_id: childId }),
    "not_patient",
  );
  refused(
    "another account can't remove them",
    await rpc(secondPatient, "delete_family_member", { p_id: childId }),
    "family_member_not_found",
  );
  refused(
    "the account holder's own row can't be removed",
    await rpc(patient, "delete_family_member", { p_id: selfId }),
    "family_member_not_found",
  );

  const spare = (await save(patient, { p_first_name: "Spare" })).data?.[0]
    ?.save_family_member;
  succeeded(
    "someone with no records is removed",
    await rpc(patient, "delete_family_member", { p_id: spare }),
  );
  check("they're gone", (await recipient(spare)) === undefined);
}

async function testPatientProfile({ patient, secondPatient }) {
  section("Saving the medical profile (PRO-01)");

  const doctor = await createDoctor();
  const profileless = await createUser("patient");
  const profile = {
    p_first_name: "  Ali  ",
    p_last_name: "Raza",
    p_phone: "+923001234567",
    p_date_of_birth: "1990-05-01",
    p_gender: "Male",
    p_blood_group: "B+",
    p_height_cm: 175,
    p_weight_kg: 72.5,
    p_allergies: [" Penicillin ", "", "Peanuts", "Penicillin"],
    p_chronic_conditions: ["Asthma"],
    p_current_medicines: [],
    p_home_address: " House 12, Lahore ",
    p_emergency_contact_name: "Sara Raza",
    p_emergency_contact_phone: "+923017654321",
  };
  const save = (caller, fields = {}) =>
    rpc(caller, "save_patient_profile", { ...profile, ...fields });
  const saved = async (accountId) => ({
    ...(
      await db.query(`select * from public.patient_profiles where id = $1`, [
        accountId,
      ])
    ).rows[0],
    medical: (
      await db.query(
        `select * from public.care_recipients
         where account_id = $1 and relation = 'self'`,
        [accountId],
      )
    ).rows[0],
  });

  denied("a guest can't save a profile", await save(null));
  refused("a doctor can't save one", await save(doctor), "not_patient");
  refused(
    "an account with no profile row can't",
    await save(profileless),
    "not_patient",
  );

  succeeded("a patient saves their profile", await save(patient));
  const row = await saved(patient.id);
  check(
    "contact details are saved, trimmed",
    row.first_name === "Ali" &&
      row.home_address === "House 12, Lahore" &&
      row.emergency_contact_name === "Sara Raza",
  );
  check(
    "medical details are saved",
    row.medical.blood_group === "B+" &&
      row.medical.height_cm === 175 &&
      Number(row.medical.weight_kg) === 72.5 &&
      row.medical.date_of_birth !== null,
  );
  check(
    "lists are cleaned, keeping their order",
    row.medical.allergies.join() === "Penicillin,Peanuts",
  );

  await save(patient, {
    p_allergies: ["Penicillin", "PENICILLIN ", "penicillin"],
  });
  check(
    "repeats ignore case, keeping the first spelling",
    (await saved(patient.id)).medical.allergies.join() === "Penicillin",
  );
  await save(patient);
  check("the self row takes the new name", row.medical.first_name === "Ali");

  refused(
    "a birth date in the future is refused",
    await save(patient, { p_date_of_birth: "2999-01-01" }),
    "invalid_date_of_birth",
  );
  refused(
    "an impossible age is refused",
    await save(patient, { p_date_of_birth: "1800-01-01" }),
    "invalid_date_of_birth",
  );
  refused(
    "an overlong allergy is refused",
    await save(patient, { p_allergies: ["x".repeat(101)] }),
    "invalid_profile",
  );

  const invalid = {
    "a blood group that doesn't exist": { p_blood_group: "C+" },
    "an unknown gender": { p_gender: "Unknown" },
    "an impossible height": { p_height_cm: 900 },
    "a height too big to store": { p_height_cm: 90000 },
    "an impossible weight": { p_weight_kg: 900 },
    "a blank name": { p_first_name: "   " },
    "too short a phone number": { p_phone: "123" },
    "too long an address": { p_home_address: "a".repeat(301) },
    "a very long list": {
      p_allergies: Array.from({ length: 31 }, (_, index) => `Item ${index}`),
    },
  };
  for (const [label, fields] of Object.entries(invalid)) {
    refused(
      `${label} is refused`,
      await save(patient, fields),
      "invalid_profile",
    );
  }

  const unchanged = await saved(patient.id);
  check(
    "a refused save changes nothing, in either table",
    unchanged.first_name === "Ali" && unchanged.medical.blood_group === "B+",
  );

  succeeded(
    "details can be cleared",
    await save(patient, {
      p_date_of_birth: null,
      p_blood_group: null,
      p_allergies: [],
      p_home_address: "   ",
    }),
  );
  const cleared = await saved(patient.id);
  check(
    "cleared details are empty",
    cleared.medical.blood_group === null &&
      cleared.medical.allergies.length === 0 &&
      cleared.home_address === null,
  );

  await save(secondPatient, { p_first_name: "Other" });
  check(
    "a save reaches only the caller's own row",
    (await saved(patient.id)).first_name === "Ali",
  );
}

// Production already has rows, so run the same upgrade over rows the old schema
// allowed. The tests above can't see a backfill: they start from nothing.
async function testUpgrade() {
  section("Upgrading a database that has data (PRO-03)");

  const older = await createOlderDatabase(
    "20261030120000_doctor_verification.sql",
  );
  const run = (sql, params) => older.db.query(sql, params);

  const addUser = async (role) =>
    (
      await run(
        `insert into auth.users (email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
         values ($1, now(), $2, $3) returning id`,
        [
          `${randomUUID()}@example.invalid`,
          { role },
          { full_name: "Old Account Name" },
        ],
      )
    ).rows[0].id;

  const doctorId = await addUser("doctor");
  await run(
    `insert into public.doctor_profiles (
       id, first_name, last_name, phone, age, gender, specialization,
       license_number, clinic_address
     ) values ($1, 'Old', 'Doctor', '+923000000000', 40, 'Other', 'x', 'x', 'x')`,
    [doctorId],
  );

  const withProfile = await addUser("patient");
  await run(
    `insert into public.patient_profiles (id, first_name, last_name, phone)
     values ($1, 'Old', 'Patient', '+923000000000')`,
    [withProfile],
  );
  const noProfile = await addUser("patient");
  const neverBooked = await addUser("patient");
  await run(
    `insert into public.patient_profiles (id, first_name, last_name, phone)
     values ($1, 'Never', 'Booked', '+923000000000')`,
    [neverBooked],
  );

  const oldVisit = async (patientId, hoursAgo) =>
    (
      await run(
        `insert into public.appointments (
           doctor_id, patient_id, starts_at, ends_at, doctor_name,
           doctor_specialization, consultation_fee, timezone, patient_name, patient_email
         ) values ($1, $2, now() - make_interval(hours => $3::int),
           now() - make_interval(hours => $3::int) + interval '30 minutes',
           'x', 'x', 0, 'UTC', 'x', 'x') returning id, updated_at`,
        [doctorId, patientId, hoursAgo],
      )
    ).rows[0];

  const firstVisit = await oldVisit(withProfile, 5);
  await oldVisit(noProfile, 7);
  await run(
    `insert into public.prescriptions (
       appointment_id, doctor_id, patient_id, doctor_name, doctor_specialization,
       doctor_license, clinic_address, patient_name, timezone
     ) values ($1, $2, $3, 'x', 'x', 'x', 'x', 'x', 'UTC')`,
    [firstVisit.id, doctorId, withProfile],
  );

  const labId = await addUser("lab");
  await run(
    `insert into public.lab_profiles (id, lab_name, registration_number, contact_person, phone, address)
     values ($1, 'Old Lab', 'x', 'x', '+923000000000', 'x')`,
    [labId],
  );

  let upgraded = true;
  try {
    await older.upgrade();
  } catch (error) {
    upgraded = false;
    check("the upgrade applies over existing rows", false, error.message);
  }

  if (upgraded) {
    check("the upgrade applies over existing rows", true);

    const { rows: selves } = await run(
      `select account_id, first_name, last_name from public.care_recipients
       where relation = 'self'`,
    );
    const selfOf = (id) => selves.find((row) => row.account_id === id);
    check(
      "every patient gets a self row, even with no bookings",
      selves.length === 3 && Boolean(selfOf(neverBooked)),
    );
    check(
      "the name comes from their profile",
      selfOf(withProfile)?.first_name === "Old" &&
        selfOf(withProfile)?.last_name === "Patient",
    );
    check(
      "an account with no profile falls back to its account name",
      selfOf(noProfile)?.first_name === "Old" &&
        selfOf(noProfile)?.last_name === "Account Name",
    );

    const { rows: missing } = await run(
      `select
         (select count(*) from public.appointments where care_recipient_id is null) as visits,
         (select count(*) from public.prescriptions where care_recipient_id is null) as prescriptions`,
    );
    check(
      "no old record is left without a recipient",
      Number(missing[0].visits) === 0 && Number(missing[0].prescriptions) === 0,
    );

    const { rows: after } = await run(
      `select updated_at from public.appointments where id = $1`,
      [firstVisit.id],
    );
    check(
      "the backfill doesn't look like an edit",
      after[0].updated_at.getTime() === firstVisit.updated_at.getTime(),
    );

    const { rows: triggers } = await run(
      `select count(*) as off from pg_trigger
       where tgname = 'set_updated_at' and tgenabled = 'D'`,
    );
    check("no trigger is left switched off", Number(triggers[0].off) === 0);

    const { rows: labs } = await run(
      `select l.verification_status, exists (
         select 1 from public.lab_directory d where d.id = l.id
       ) as listed
       from public.lab_profiles l where l.id = $1`,
      [labId],
    );
    check(
      "an existing lab waits for review and isn't listed (ADM-04)",
      labs[0]?.verification_status === "pending" && labs[0]?.listed === false,
    );
  }

  await older.db.close();
}

async function testSecondFactor({ patient, secondPatient }) {
  section("Doctors and labs need a second factor (AUTH-06, SEC-03)");

  const doctor = await createDoctor();
  const passwordOnly = { ...doctor, aal: "aal1" };
  const visit = await startedVisit(doctor, patient);
  const upcoming = await createAppointment(doctor, patient, { from: 300 });
  await issue(doctor, visit);

  const rows = async (caller, sql) => (await as(caller, sql)).data?.length ?? 0;
  const tables = [
    "appointments",
    "prescriptions",
    "prescription_items",
    "appointment_notes",
    "appointment_note_entries",
  ];

  await db.query(
    `insert into public.appointment_notes (appointment_id, doctor_id, notes)
     values ($1, $2, 'private')`,
    [visit, doctor.id],
  );
  await db.query(
    `insert into public.appointment_note_entries (appointment_id, doctor_id, kind, body)
     values ($1, $2, 'version', 'private')`,
    [visit, doctor.id],
  );

  for (const table of tables) {
    const sql = `select 1 from public.${table}`;
    check(
      `with two-factor a doctor reads ${table}`,
      (await rows(doctor, sql)) > 0,
    );
    check(
      `with only a password they read nothing from ${table}`,
      (await rows(passwordOnly, sql)) === 0,
    );
  }

  const blocked = (label, result) =>
    refused(
      label,
      { ...result, fn: "require_second_factor" },
      "second_factor_required",
    );
  blocked(
    "a password alone can't prescribe",
    await issue(passwordOnly, visit, {
      p_replaces_id: (
        await db.query(
          `select id from public.prescriptions where appointment_id = $1 and status = 'active'`,
          [visit],
        )
      ).rows[0]?.id,
    }),
  );
  blocked(
    "a password alone can't cancel a visit",
    await rpc(passwordOnly, "cancel_appointment", {
      p_appointment_id: upcoming,
    }),
  );
  blocked(
    "a password alone can't change the schedule",
    await rpc(passwordOnly, "save_doctor_schedule", {
      p_ranges: [],
      p_slot_minutes: 30,
      p_accepting: true,
      p_fee: 1000,
    }),
  );
  check("the schedule is untouched", (await hoursOf(doctor.id)).length === 7);
  blocked(
    "a password alone can't write a note",
    await rpc(passwordOnly, "save_appointment_notes", {
      p_appointment_id: visit,
      p_notes: "x",
    }),
  );

  const call = await createAppointment(doctor, patient, { from: 2, to: 32 });
  const topic = { p_topic: `call:${call}` };
  check(
    "with two-factor a doctor joins the call",
    (await rpc(doctor, "can_join_call", topic)).data?.[0]?.can_join_call ===
      true,
  );
  check(
    "with only a password they can't",
    (await rpc(passwordOnly, "can_join_call", topic)).data?.[0]
      ?.can_join_call === false,
  );

  const newDoctor = await createDoctor({ status: "pending" });
  succeeded(
    "a new doctor's documents aren't clinical data, so they aren't blocked",
    await rpc({ ...newDoctor, aal: "aal1" }, "save_verification_documents", {
      p_license_path: await checkedDoctorFile(newDoctor.id, "license"),
    }),
  );

  const lab = { ...(await createUser("lab")), aal: "aal1" };
  check(
    "a lab with only a password fails the same check",
    (await as(lab, `select private.second_factor_ok() as ok`).catch(() => null))
      ?.data?.[0]?.ok === false,
  );

  section("Patients choose (AUTH-06)");

  check(
    "a patient without two-factor reads their visits with a password",
    (await rows(secondPatient, `select 1 from public.care_recipients`)) === 1,
  );

  await db.query(
    `insert into auth.mfa_factors (user_id, status) values ($1, 'unverified')`,
    [secondPatient.id],
  );
  check(
    "a half-finished pairing changes nothing",
    (await rows(secondPatient, `select 1 from public.care_recipients`)) === 1,
  );

  await db.query(
    `update auth.mfa_factors set status = 'verified' where user_id = $1`,
    [secondPatient.id],
  );
  check(
    "once it's on, a password alone reads nothing",
    (await rows(secondPatient, `select 1 from public.care_recipients`)) === 0,
  );
  blocked(
    "and writes nothing",
    await rpc(secondPatient, "save_patient_profile", {
      p_first_name: "Blocked",
      p_last_name: "Patient",
      p_phone: "+923000000000",
    }),
  );
  check(
    "with the second factor they read normally",
    (await rows(
      { ...secondPatient, aal: "aal2" },
      `select 1 from public.care_recipients`,
    )) === 1,
  );

  const job = { role: "service_role" };
  check(
    "server jobs have no user and aren't affected",
    (await rows(job, `select 1 from public.appointments`)) > 0,
  );
  succeeded(
    "sign-up with the secret key still creates a profile",
    await as(
      job,
      `update public.patient_profiles set phone = phone where id = $1`,
      [patient.id],
    ),
  );
}

async function testRecoveryCodes({ patient, secondPatient }) {
  section("Recovery codes (AUTH-06)");

  const server = { role: "service_role" };
  const auditFor = async (id, action) =>
    Number(
      (
        await db.query(
          `select count(*) as n from public.audit_log where actor_id = $1 and action = $2`,
          [id, action],
        )
      ).rows[0].n,
    );
  const replace = (caller, userId, hashes) =>
    rpc(caller, "replace_recovery_codes", {
      p_user_id: userId,
      p_code_hashes: hashes,
    });
  const spend = (caller, userId, hash) =>
    rpc(caller, "use_recovery_code", { p_user_id: userId, p_code_hash: hash });
  const spent = (result) => result.data?.[0]?.use_recovery_code;

  denied("a guest can't create codes", await replace(null, patient.id, ["a"]));
  denied(
    "a signed-in user can't create codes",
    await replace(patient, patient.id, ["a"]),
  );
  denied(
    "a signed-in user can't spend a code",
    await spend(patient, patient.id, "a"),
  );
  denied(
    "signed-in users can't read the table",
    await as(patient, `select id from public.mfa_recovery_codes`),
  );
  refused(
    "an empty set of codes is refused",
    await replace(server, patient.id, []),
    "invalid_recovery_codes",
  );

  succeeded(
    "the server stores codes",
    await replace(server, patient.id, ["one", "two"]),
  );
  check(
    "a right code works",
    spent(await spend(server, patient.id, "one")) === true,
  );
  check(
    "it works only once",
    spent(await spend(server, patient.id, "one")) === false,
  );
  check(
    "a wrong code fails",
    spent(await spend(server, patient.id, "nope")) === false,
  );
  check(
    "someone else's code fails",
    spent(await spend(server, secondPatient.id, "two")) === false,
  );
  check(
    "each use is logged once",
    (await auditFor(patient.id, "mfa.recovery_code_used")) === 1,
  );

  succeeded(
    "new codes replace the old",
    await replace(server, patient.id, ["three"]),
  );
  check(
    "the old codes stop working",
    spent(await spend(server, patient.id, "two")) === false,
  );
  check(
    "creating them is logged",
    (await auditFor(patient.id, "mfa.recovery_codes_created")) === 2,
  );
}

async function testSecurityAudit({ patient }) {
  section("Security events (SEC-04)");

  const server = { role: "service_role" };
  const record = (caller, action, hash) =>
    rpc(caller, "record_security_event", {
      p_actor_id: patient.id,
      p_action: action,
      p_ip_hash: hash,
    });

  denied("a guest can't write events", await record(null, "auth.signed_in"));
  denied("a user can't forge events", await record(patient, "auth.signed_in"));
  refused(
    "an unknown event is refused",
    await record(server, "auth.made_up"),
    "invalid_event",
  );
  succeeded(
    "the server records a sign-in",
    await record(server, "auth.signed_in", "abc123"),
  );

  const { rows: logged } = await db.query(
    `select actor_role, target_id, details from public.audit_log
     where actor_id = $1 and action = 'auth.signed_in'`,
    [patient.id],
  );
  check(
    "it stores the role and a hashed IP, nothing else",
    logged[0]?.actor_role === "patient" &&
      logged[0]?.target_id === patient.id &&
      logged[0]?.details?.ip_hash === "abc123" &&
      Object.keys(logged[0]?.details ?? {}).length === 1,
  );

  section("Prescriptions in the audit log (SEC-04)");

  const doctor = await createDoctor();
  const visit = await startedVisit(doctor, patient);
  const first = issued(await issue(doctor, visit));
  const second = issued(
    await issue(doctor, visit, { p_replaces_id: first.id }),
  );
  await rpc(doctor, "cancel_prescription", {
    p_prescription_id: second.id,
    p_reason: TAG,
  });

  const { rows } = await db.query(
    `select action, actor_id, actor_role, details from public.audit_log
     where target_type = 'prescription' and target_id = any($1) order by id`,
    [[first.id, second.id]],
  );
  check(
    "issue, edit and cancel are each logged",
    rows.map((row) => row.action).join() ===
      "prescription.issued,prescription.replaced,prescription.cancelled",
    rows.map((row) => row.action).join(),
  );
  check(
    "each names the doctor who did it",
    rows.every(
      (row) => row.actor_id === doctor.id && row.actor_role === "doctor",
    ),
  );
  check(
    "no health details reach the log",
    rows.every((row) => Object.keys(row.details).length === 0),
  );
}

async function testRateLimits({ patient }) {
  section("Rate limits (AUTH-07, SEC-05)");

  const server = { role: "service_role" };
  const hit = (caller, bucket, limit = 3, seconds = 900) =>
    rpc(caller, "hit_rate_limit", {
      p_bucket: bucket,
      p_limit: limit,
      p_window_seconds: seconds,
    });
  const allowed = (result) => result.data?.[0]?.hit_rate_limit;

  denied("guests can't touch the counters", await hit(null, "x"));
  denied("users can't reset or read them", await hit(patient, "x"));
  denied(
    "the table is closed even to the secret key",
    await as(server, `select * from public.rate_limits`),
  );
  refused(
    "a limit of nothing is refused",
    await hit(server, "x", 0),
    "invalid_rate_limit",
  );

  const results = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    results.push(allowed(await hit(server, "login:one")));
  }
  check(
    "the first three pass and the rest are stopped",
    results.join() === "true,true,true,false,false",
    results.join(),
  );
  check(
    "another bucket has its own count",
    allowed(await hit(server, "login:two")) === true,
  );

  await db.query(
    `update public.rate_limits set window_start = window_start - interval '1 hour'
     where bucket = 'login:one'`,
  );
  check(
    "a new window starts fresh",
    allowed(await hit(server, "login:one")) === true,
  );
}

async function testNotifications({ patient, secondPatient }) {
  section("Notifications (NTF-01, NTF-02)");

  const doctor = await createDoctor();
  const kinds = async (userId) =>
    (
      await db.query(
        `select kind from public.notifications where user_id = $1 order by created_at, id`,
        [userId],
      )
    ).rows.map((row) => row.kind);
  const hasKind = async (userId, kind) => (await kinds(userId)).includes(kind);

  const [slot] = await slotsOf(doctor.id);
  const booked = await rpc(patient, "book_appointment", {
    p_doctor_id: doctor.id,
    p_starts_at: slot.starts_at,
  });
  check(
    "a booking tells the patient",
    await hasKind(patient.id, "appointment_booked"),
  );
  check("and the doctor", await hasKind(doctor.id, "appointment_new"));

  await rpc(patient, "cancel_appointment", {
    p_appointment_id: booked.data[0].book_appointment.id,
  });
  check(
    "a patient cancelling tells the doctor",
    await hasKind(doctor.id, "appointment_cancelled"),
  );
  check(
    "and not the patient, who already knows",
    !(await hasKind(patient.id, "appointment_cancelled")),
  );

  const later = await createAppointment(doctor, patient, { from: 500 });
  await rpc(doctor, "cancel_appointment", { p_appointment_id: later });
  check(
    "a doctor cancelling tells the patient",
    await hasKind(patient.id, "appointment_cancelled"),
  );

  const visit = await startedVisit(doctor, patient);
  const first = issued(await issue(doctor, visit));
  check(
    "a prescription tells the patient",
    await hasKind(patient.id, "prescription_issued"),
  );
  const second = issued(
    await issue(doctor, visit, { p_replaces_id: first.id }),
  );
  check("so does an edit", await hasKind(patient.id, "prescription_updated"));
  await rpc(doctor, "cancel_prescription", {
    p_prescription_id: second.id,
    p_reason: TAG,
  });
  check(
    "and a cancellation",
    await hasKind(patient.id, "prescription_cancelled"),
  );

  const { rows: links } = await db.query(
    `select href from public.notifications where user_id = $1 and kind = 'prescription_cancelled'`,
    [patient.id],
  );
  check(
    "each links to its item",
    links[0]?.href === `/patient/prescriptions/${second.id}`,
  );

  const adminUser = { ...(await createUser("admin")), aal: "aal2" };
  for (const [decision, kind] of [
    ["approved", "verification_approved"],
    ["needs_info", "verification_needs_info"],
    ["rejected", "verification_rejected"],
  ]) {
    const reviewed = await createDoctor({ status: "pending", documents: true });
    await rpc(adminUser, "admin_review_doctor", {
      p_doctor_id: reviewed.id,
      p_decision: decision,
      p_submitted_at: null,
      p_note: TAG,
    });
    check(
      `a review tells the doctor: ${kind}`,
      await hasKind(reviewed.id, kind),
    );
  }

  section("Reading them (NTF-01)");

  const mine = `select id, read_at from public.notifications`;
  const unread = async (caller) =>
    (await as(caller, mine)).data?.filter((row) => !row.read_at) ?? [];
  const before = await unread(patient);
  check("a patient reads their own", before.length >= 5);
  check(
    "another patient reads none of them",
    (await as(secondPatient, mine)).data?.length === 0,
  );
  denied("guests read nothing", await as(null, mine));
  denied(
    "users can't write them directly",
    await as(
      patient,
      `update public.notifications set read_at = now() where user_id = $1`,
      [patient.id],
    ),
  );

  const mark = (caller, id) =>
    rpc(caller, "mark_notifications_read", { p_id: id });
  denied("a guest can't mark anything read", await mark(null, before[0].id));
  await mark(secondPatient, before[0].id);
  check(
    "marking someone else's does nothing",
    (await unread(patient)).length === before.length,
  );
  succeeded("a patient marks one read", await mark(patient, before[0].id));
  check(
    "one fewer is unread",
    (await unread(patient)).length === before.length - 1,
  );
  succeeded("and then all of them", await mark(patient, null));
  check("nothing is unread", (await unread(patient)).length === 0);

  const protectedPatient = await createPatient();
  await db.query(
    `insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`,
    [protectedPatient.id],
  );
  refused(
    "a password alone can't touch a protected account's notifications",
    await mark(protectedPatient, null),
    "not_signed_in",
  );

  const { rows: published } = await db.query(
    `select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and tablename = 'notifications'`,
  );
  check("the bell gets live updates", published.length === 1);
}

async function testTimeOff({ patient }) {
  section("Doctor time off (APT-04)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const passwordOnly = { ...doctor, aal: "aal1" };
  const day = (offset) =>
    new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  const add = (caller, from, to) =>
    rpc(caller, "add_doctor_time_off", { p_starts_on: from, p_ends_on: to });
  const remove = (caller, id) =>
    rpc(caller, "remove_doctor_time_off", { p_id: id });

  denied("a guest can't take time off", await add(null, day(5), day(6)));
  refused("a patient can't", await add(patient, day(5), day(6)), "not_doctor");
  refused(
    "a doctor account with no profile can't",
    await add(await createUser("doctor"), day(5), day(6)),
    "not_doctor",
  );
  refused(
    "the end can't be before the start",
    await add(doctor, day(6), day(5)),
    "invalid_time_off",
  );
  refused(
    "it can't start in the past",
    await add(doctor, day(-3), day(2)),
    "invalid_time_off",
  );
  refused(
    "it can't run past a year",
    await add(doctor, day(2), day(400)),
    "invalid_time_off",
  );
  refused(
    "a password alone can't",
    {
      ...(await add(passwordOnly, day(5), day(6))),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );

  const slotDays = async (id) =>
    new Set(
      (await slotsOf(id)).map((slot) =>
        new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(
          slot.starts_at,
        ),
      ),
    );
  check("day 5 has slots first", (await slotDays(doctor.id)).has(day(5)));

  const booked = await createAppointment(doctor, patient, {
    from: 5 * 24 * 60,
  });
  const added = await add(doctor, day(5), day(6));
  succeeded("a doctor takes two days off", added);
  const id = added.data?.[0]?.add_doctor_time_off;

  const open = await slotDays(doctor.id);
  check("those days have no slots", !open.has(day(5)) && !open.has(day(6)));
  check("the days around them do", open.has(day(4)) && open.has(day(7)));
  check(
    "another doctor is unaffected",
    (await slotDays(otherDoctor.id)).has(day(5)),
  );
  check(
    "an existing booking stays until the doctor acts",
    (await appointmentRow(booked)).status === "booked",
  );

  refused(
    "a booking on a day off is refused",
    await rpc(patient, "book_appointment", {
      p_doctor_id: doctor.id,
      p_starts_at: new Date(`${day(5)}T07:00:00Z`),
    }),
    "slot_unavailable",
  );
  refused(
    "time off can't overlap itself",
    await add(doctor, day(6), day(8)),
    "time_off_overlap",
  );

  const read = `select id from public.doctor_time_off`;
  check(
    "a doctor reads their own",
    (await as(doctor, read)).data?.length === 1,
  );
  check(
    "another doctor doesn't",
    (await as(otherDoctor, read)).data?.length === 0,
  );
  denied("guests don't", await as(null, read));

  refused(
    "another doctor can't remove it",
    await remove(otherDoctor, id),
    "time_off_not_found",
  );
  succeeded("the doctor removes it", await remove(doctor, id));
  check("the slots return", (await slotDays(doctor.id)).has(day(5)));
}

async function reminderVisit(
  doctor,
  minutes,
  bookedHoursAgo,
  status = "booked",
) {
  const patient = await createPatient();
  const id = await createAppointment(doctor, patient, {
    from: minutes,
    status,
  });
  await db.query(
    `update public.appointments
     set created_at = now() - make_interval(hours => $2::int) where id = $1`,
    [id, bookedHoursAgo],
  );
  return { id, patient };
}

async function testReminders() {
  section("Appointment reminders (APT-05)");

  const doctor = await createDoctor();
  const server = { role: "service_role" };
  const claim = () => rpc(server, "claim_appointment_reminders");
  const visitFor = (...args) => reminderVisit(doctor, ...args);

  denied(
    "a guest can't run the job",
    await rpc(null, "claim_appointment_reminders"),
  );
  denied(
    "a user can't run it",
    await rpc(await createPatient(), "claim_appointment_reminders"),
  );
  denied(
    "the log is closed even to the secret key",
    await as(server, `select * from public.appointment_reminders`),
  );

  await claim();

  const tomorrow = await visitFor(23 * 60, 48);
  const soon = await visitFor(40 * 2, 48);
  const soonBookedLate = await visitFor(30, 0);
  const sameDay = await visitFor(5 * 60, 2);
  const farAway = await visitFor(3 * 24 * 60, 96);
  const cancelled = await visitFor(23 * 60 + 40, 48, "cancelled");

  const first = await claim();
  const of = ({ id }) =>
    first.data?.filter((row) => row.appointment_id === id).map((r) => r.kind);

  check(
    "a visit tomorrow gets the 24-hour one",
    of(tomorrow)?.join() === "24h",
  );
  check("someone who booked 5 hours ahead skips it", of(sameDay)?.length === 0);
  check("a visit 3 days off gets nothing", of(farAway)?.length === 0);
  check("a cancelled visit gets nothing", of(cancelled)?.length === 0);
  check(
    "a visit booked minutes ago gets nothing",
    of(soonBookedLate)?.length === 0,
  );
  check(
    "a visit further than an hour off isn't sent the 1-hour one",
    of(soon)?.join() === "24h",
  );
  check(
    "the row has what the email needs",
    first.data?.find((row) => row.appointment_id === tomorrow.id)
      ?.patient_email === tomorrow.patient.email,
  );

  const { rows: bell } = await db.query(
    `select kind from public.notifications
     where user_id = $1 and kind = 'appointment_reminder'`,
    [tomorrow.patient.id],
  );
  check("the bell gets it too", bell.length === 1);

  const second = await claim();
  check(
    "a second run sends nothing",
    second.data?.length === 0,
    `${second.data?.length} rows`,
  );

  await db.query(
    `update public.appointments
     set starts_at = now() + interval '5 minutes',
         ends_at = now() + interval '25 minutes'
     where id = $1`,
    [tomorrow.id],
  );
  const third = await claim();
  check(
    "the 1-hour one still goes out later",
    third.data?.length === 1 && third.data[0].kind === "1h",
  );

  await db.query(
    `update public.notifications set created_at = now() - interval '91 days'
     where user_id = $1`,
    [tomorrow.patient.id],
  );
  await claim();
  check(
    "notifications are purged after 90 days",
    (
      await db.query(`select 1 from public.notifications where user_id = $1`, [
        tomorrow.patient.id,
      ])
    ).rows.length === 0,
  );
}

async function testCurrentEmails() {
  section("Emails go to the current address (FIX-11)");

  const doctor = await createDoctor();
  const server = { role: "service_role" };
  // The patient changes their email after booking (AUTH-09).
  const changeEmail = async (user) => {
    const address = `new-${randomUUID()}@example.test`;
    await db.query(`update auth.users set email = $2 where id = $1`, [
      user.id,
      address,
    ]);
    return address;
  };

  const patient = await createPatient();
  const booked = await createAppointment(doctor, patient, { from: 120 });
  const newAddress = await changeEmail(patient);
  const cancelled = await rpc(doctor, "cancel_appointment", {
    p_appointment_id: booked,
  });
  check(
    "a cancellation goes to the patient's new address",
    cancelled.data?.[0]?.cancel_appointment?.patient_account_email ===
      newAddress,
  );
  check(
    "the address at booking stays on the appointment as history",
    (await appointmentRow(booked)).patient_email === patient.email,
  );

  const rxPatient = await createPatient();
  const visit = await startedVisit(doctor, rxPatient);
  const rxAddress = await changeEmail(rxPatient);
  const issued = await issue(doctor, visit);
  succeeded("a prescription is issued after the change", issued);
  const issuedRow = issued.data?.[0]?.issue_prescription;
  check(
    "its email goes to the new address",
    issuedRow?.patient_email === rxAddress,
  );
  const cancelledRx = await rpc(doctor, "cancel_prescription", {
    p_prescription_id: issuedRow?.id,
    p_reason: TAG,
  });
  check(
    "so does the cancellation's",
    cancelledRx.data?.[0]?.cancel_prescription?.patient_email === rxAddress,
  );

  const due = await reminderVisit(doctor, 23 * 60, 48);
  const reminderAddress = await changeEmail(due.patient);
  const claimed = await rpc(server, "claim_appointment_reminders");
  check(
    "a reminder goes to the new address",
    claimed.data?.find((row) => row.appointment_id === due.id)
      ?.patient_email === reminderAddress,
  );
  await db.query(
    `update public.appointment_reminders
     set last_attempt_at = now() - interval '11 minutes'
     where appointment_id = $1`,
    [due.id],
  );
  const retryAddress = await changeEmail(due.patient);
  const retried = await rpc(server, "claim_appointment_reminders");
  check(
    "and a retry reads the address again",
    retried.data?.find((row) => row.appointment_id === due.id)
      ?.patient_email === retryAddress,
  );
}

async function testReminderRetries() {
  section("Failed reminder emails (REL-07)");

  const server = { role: "service_role" };
  const visit = async (minutes = 23 * 60) =>
    reminderVisit(await createDoctor(), minutes, 48);
  const claimFor = async ({ id }) =>
    (await rpc(server, "claim_appointment_reminders")).data?.filter(
      (row) => row.appointment_id === id,
    ) ?? [];
  const mark = (caller, { id }) =>
    rpc(caller, "mark_appointment_reminder_emailed", {
      p_appointment_id: id,
      p_kind: "24h",
    });
  const lastTriedLongAgo = ({ id }) =>
    db.query(
      `update public.appointment_reminders
       set last_attempt_at = now() - interval '11 minutes'
       where appointment_id = $1`,
      [id],
    );

  const failed = await visit();
  check("the first run claims it", (await claimFor(failed)).length === 1);

  denied("a guest can't mark it as sent", await mark(null, failed));
  denied(
    "a user can't mark it as sent",
    await mark(await createPatient(), failed),
  );

  check(
    "a run minutes later leaves it alone",
    (await claimFor(failed)).length === 0,
  );

  await lastTriedLongAgo(failed);
  const retry = await claimFor(failed);
  check(
    "a failed email is sent again",
    retry.length === 1 &&
      retry[0].kind === "24h" &&
      retry[0].patient_email === failed.patient.email,
  );
  check(
    "an overlapping run can't send it twice",
    (await claimFor(failed)).length === 0,
  );

  const { rows: bell } = await db.query(
    `select 1 from public.notifications
     where user_id = $1 and kind = 'appointment_reminder'`,
    [failed.patient.id],
  );
  check("a retry rings the bell only once", bell.length === 1);

  await lastTriedLongAgo(failed);
  check("the third try goes out", (await claimFor(failed)).length === 1);
  await lastTriedLongAgo(failed);
  check("retries stop after 3 attempts", (await claimFor(failed)).length === 0);

  const sent = await visit();
  await claimFor(sent);
  succeeded("the job marks it as sent", await mark(server, sent));
  await lastTriedLongAgo(sent);
  check("a sent email isn't retried", (await claimFor(sent)).length === 0);

  const cancelled = await visit();
  await claimFor(cancelled);
  await db.query(
    `update public.appointments set status = 'cancelled' where id = $1`,
    [cancelled.id],
  );
  await lastTriedLongAgo(cancelled);
  check(
    "a cancelled visit isn't retried",
    (await claimFor(cancelled)).length === 0,
  );

  const past = await visit();
  await claimFor(past);
  await db.query(
    `update public.appointments
     set starts_at = now() - interval '2 hours',
         ends_at = now() - interval '90 minutes'
     where id = $1`,
    [past.id],
  );
  await lastTriedLongAgo(past);
  check("a past visit isn't retried", (await claimFor(past)).length === 0);

  const close = await visit();
  await claimFor(close);
  await db.query(
    `update public.appointments
     set starts_at = now() + interval '30 minutes',
         ends_at = now() + interval '50 minutes'
     where id = $1`,
    [close.id],
  );
  await lastTriedLongAgo(close);
  check(
    "inside the last hour only the 1-hour one goes out",
    (await claimFor(close)).map((row) => row.kind).join() === "1h",
  );
}

async function testReminderSchedule() {
  section("Starting reminders from the database (REL-07)");

  const { rows: jobs } = await db.query(
    `select schedule, command from cron.job where jobname = 'appointment-reminders'`,
  );
  check(
    "the job runs every 15 minutes",
    jobs.length === 1 && jobs[0].schedule === "*/15 * * * *",
  );

  const runJob = () => db.query(jobs[0].command);
  const requests = async () =>
    (await db.query(`select * from net.requests`)).rows;
  const addSecret = (name, value) =>
    db.query(`insert into vault.decrypted_secrets values ($1, $2)`, [
      name,
      value,
    ]);

  denied(
    "a guest can't start it",
    await rpc(null, "request_appointment_reminders", {}, "private"),
  );
  denied(
    "a user can't start it",
    await rpc(
      await createPatient(),
      "request_appointment_reminders",
      {},
      "private",
    ),
  );

  await runJob();
  check("without secrets, no request is made", (await requests()).length === 0);

  await addSecret("reminders_site_url", "https://medease.example/");
  await runJob();
  check(
    "half the secrets still make no request",
    (await requests()).length === 0,
  );

  await addSecret("reminders_cron_secret", "test-cron-value");
  await runJob();
  const made = await requests();
  check("with secrets, one request is made", made.length === 1);
  check(
    "it calls the reminders route",
    made[0]?.url === "https://medease.example/api/cron/appointment-reminders",
    made[0]?.url,
  );
  check(
    "it sends the secret as a bearer token",
    made[0]?.headers.Authorization === "Bearer test-cron-value",
  );
  check(
    "it waits long enough for email",
    made[0]?.timeout_milliseconds === 120000,
  );
}

async function testReminderUpgrade() {
  section("Upgrading reminders that were already sent (REL-07)");

  const older = await createOlderDatabase(
    "20261101150000_notifications_time_off.sql",
  );
  const id = randomUUID();

  // The row is all this test needs, so skip the appointment behind it.
  await older.db.exec(`set session_replication_role = replica`);
  await older.db.query(
    `insert into public.appointment_reminders (appointment_id, kind, sent_at)
     values ($1, '24h', now() - interval '1 day')`,
    [id],
  );
  await older.db.exec(`set session_replication_role = origin`);

  await older.upgrade();

  const { rows } = await older.db.query(
    `select emailed_at = sent_at as sent, attempts
     from public.appointment_reminders where appointment_id = $1`,
    [id],
  );
  check(
    "old reminders count as sent, so nobody hears again",
    rows[0]?.sent === true && rows[0]?.attempts === 0,
  );
}

// A zone where it's about noon right now, so a reminder's hour can't cross midnight
// whenever these tests run. Etc/GMT names have the sign reversed.
function middayZone() {
  const hoursAhead = 12 - new Date().getUTCHours();
  return {
    zone: `Etc/GMT${hoursAhead >= 0 ? "-" : "+"}${Math.abs(hoursAhead)}`,
    // "HH:MM" on that zone's clock, some minutes from now.
    clock: (minutes) =>
      new Date(Date.now() + hoursAhead * 60 * MINUTE + minutes * MINUTE)
        .toISOString()
        .slice(11, 16),
  };
}

async function testMedicineReminderSettings() {
  section("Medicine reminder settings (MED-02)");

  const patient = await createPatient();
  const other = await createPatient();
  const doctor = await createDoctor();
  const server = { role: "service_role" };
  const settings = (fields = {}) => ({
    p_enabled: true,
    p_morning: "07:30",
    p_afternoon: "13:00",
    p_night: "22:00",
    p_timezone: "Asia/Dubai",
    ...fields,
  });
  const save = (caller, fields) =>
    rpc(caller, "save_medicine_reminders", settings(fields));
  const rowOf = async ({ id }) =>
    (
      await db.query(
        `select * from public.medicine_reminder_settings where patient_id = $1`,
        [id],
      )
    ).rows[0];

  denied("a guest can't save", await save(null));
  refused("a doctor can't save", await save(doctor), "not_patient");
  refused(
    "the morning has to come before the afternoon",
    await save(patient, { p_morning: "15:00" }),
    "invalid_reminder_times",
  );
  refused(
    "the afternoon has to come before the night",
    await save(patient, { p_night: "13:00" }),
    "invalid_reminder_times",
  );
  refused(
    "a missing time is refused",
    await save(patient, { p_night: null }),
    "invalid_reminder_times",
  );
  refused(
    "a zone that doesn't exist is refused",
    await save(patient, { p_timezone: "Mars/Olympus" }),
    "invalid_timezone",
  );
  check("nothing was saved by those", !(await rowOf(patient)));

  succeeded("a patient saves their settings", await save(patient));
  const saved = await rowOf(patient);
  check(
    "the settings are stored",
    saved?.enabled === true &&
      saved?.morning_time === "07:30:00" &&
      saved?.afternoon_time === "13:00:00" &&
      saved?.night_time === "22:00:00" &&
      saved?.timezone === "Asia/Dubai",
  );

  succeeded(
    "saving again changes the same row",
    await save(patient, { p_enabled: false, p_night: "23:15" }),
  );
  const changed = await rowOf(patient);
  check(
    "the change holds and the unsubscribe link keeps working",
    changed?.enabled === false &&
      changed?.night_time === "23:15:00" &&
      changed?.unsubscribe_token === saved?.unsubscribe_token,
  );

  await save(other);
  const rows = async (caller) =>
    (
      await as(
        caller,
        `select patient_id from public.medicine_reminder_settings`,
      )
    ).data ?? [];
  const seen = await rows(patient);
  check(
    "a patient reads only their own",
    seen.length === 1 && seen[0].patient_id === patient.id,
  );
  check("a doctor reads none", (await rows(doctor)).length === 0);
  denied(
    "a guest reads nothing",
    await as(null, `select 1 from public.medicine_reminder_settings`),
  );
  denied(
    "a patient can't write the table directly",
    await as(
      patient,
      `update public.medicine_reminder_settings set enabled = true`,
    ),
  );

  await db.query(
    `insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`,
    [patient.id],
  );
  check(
    "with an app paired, a password alone reads nothing",
    (await rows(patient)).length === 0,
  );
  check(
    "with the second factor they read it",
    (await rows({ ...patient, aal: "aal2" })).length === 1,
  );
  refused(
    "and a password alone can't save",
    {
      ...(await save(patient)),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );
  succeeded(
    "with the second factor they can",
    await save({ ...patient, aal: "aal2" }),
  );

  const token = saved?.unsubscribe_token;
  const unsubscribe = (caller, value) =>
    rpc(caller, "unsubscribe_medicine_reminders", { p_token: value });

  denied("a guest can't call it directly", await unsubscribe(null, token));
  denied("nor can a patient", await unsubscribe(other, token));

  const unknown = await unsubscribe(server, randomUUID());
  check(
    "an unknown token changes nothing",
    unknown.data?.[0]?.unsubscribe_medicine_reminders === false &&
      (await rowOf(patient))?.enabled === true,
  );
  const done = await unsubscribe(server, token);
  check(
    "the emailed link turns reminders off without signing in",
    done.data?.[0]?.unsubscribe_medicine_reminders === true &&
      (await rowOf(patient))?.enabled === false,
  );
  check("and nobody else's", (await rowOf(other))?.enabled === true);
}

async function testNotificationPreferences() {
  section("Email settings (PRO-05, NTF-07)");

  const patient = await createPatient();
  const other = await createPatient();
  const doctor = await createDoctor();
  const lab = await createUser("lab");
  const server = { role: "service_role" };
  const save = (caller, enabled, channel = "email") =>
    rpc(caller, "save_notification_preferences", {
      p_channel: channel,
      p_enabled: enabled,
    });
  const settingsOf = async ({ id }) =>
    Object.fromEntries(
      (
        await db.query(
          `select category, enabled from public.notification_preferences
           where user_id = $1 and channel = 'email'`,
          [id],
        )
      ).rows.map((row) => [row.category, row.enabled]),
    );
  const wanted = async (caller, { id }, category) =>
    rpc(caller, "email_wanted", { p_user_id: id, p_category: category });
  const isWanted = async (user, category) =>
    (await wanted(server, user, category)).data?.[0]?.email_wanted;

  denied("a guest can't save", await save(null, []));
  refused(
    "a lab has nothing to choose yet",
    await save(lab, []),
    "no_notification_settings",
  );
  refused(
    "only email can be set",
    await save(patient, [], "sms"),
    "invalid_channel",
  );
  refused(
    "a patient can't set a doctor's category",
    await save(patient, ["doctor_bookings"]),
    "invalid_category",
  );
  refused(
    "a missing list is refused",
    await save(patient, null),
    "invalid_category",
  );
  check(
    "nothing was saved by those",
    Object.keys(await settingsOf(patient)).length === 0,
  );
  check(
    "with nothing saved, every email is on",
    (await isWanted(patient, "appointment_reminders")) === true &&
      (await isWanted(patient, "prescriptions")) === true,
  );

  succeeded(
    "a patient turns reminder emails off",
    await save(patient, ["prescriptions"]),
  );
  const saved = await settingsOf(patient);
  check(
    "each of their categories is stored",
    saved.appointment_reminders === false &&
      saved.prescriptions === true &&
      !("doctor_bookings" in saved),
  );
  check(
    "the secret key sees which emails they want",
    (await isWanted(patient, "appointment_reminders")) === false &&
      (await isWanted(patient, "prescriptions")) === true,
  );

  succeeded(
    "saving again changes the same rows",
    await save(patient, ["appointment_reminders"]),
  );
  const changed = await settingsOf(patient);
  check(
    "the change holds",
    changed.appointment_reminders === true && changed.prescriptions === false,
  );

  succeeded("a doctor turns booking emails off", await save(doctor, []));
  check(
    "and only their own",
    (await isWanted(doctor, "doctor_bookings")) === false &&
      (await isWanted(other, "prescriptions")) === true,
  );

  denied(
    "a guest can't ask who wants email",
    await wanted(null, patient, "prescriptions"),
  );
  denied("nor can a patient", await wanted(other, patient, "prescriptions"));

  await save(other, []);
  const rows = async (caller) =>
    (
      await as(
        caller,
        `select distinct user_id from public.notification_preferences`,
      )
    ).data ?? [];
  const seen = await rows(patient);
  check(
    "a user reads only their own",
    seen.length === 1 && seen[0].user_id === patient.id,
  );
  const doctorSees = await rows(doctor);
  check(
    "a doctor reads no patient's",
    doctorSees.length === 1 && doctorSees[0].user_id === doctor.id,
  );
  denied(
    "a guest reads nothing",
    await as(null, `select 1 from public.notification_preferences`),
  );
  denied(
    "a user can't write the table directly",
    await as(
      patient,
      `update public.notification_preferences set enabled = true`,
    ),
  );
  denied(
    "nor can the secret key",
    await as(server, `select 1 from public.notification_preferences`),
  );
  refused(
    "a doctor with only a password can't change them",
    {
      ...(await save({ ...doctor, aal: "aal1" }, ["doctor_bookings"])),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );
  check(
    "and nothing changed",
    (await isWanted(doctor, "doctor_bookings")) === false,
  );

  section("Reminder emails that were turned off (PRO-05)");

  const claimFor = async ({ id }) =>
    (await rpc(server, "claim_appointment_reminders")).data?.filter(
      (row) => row.appointment_id === id,
    ) ?? [];
  const retryLater = ({ id }) =>
    db.query(
      `update public.appointment_reminders
       set last_attempt_at = now() - interval '11 minutes'
       where appointment_id = $1 and last_attempt_at is not null`,
      [id],
    );

  const quiet = await reminderVisit(await createDoctor(), 23 * 60, 48);
  await save(quiet.patient, ["prescriptions"]);
  check("no email is claimed", (await claimFor(quiet)).length === 0);
  const { rows: bell } = await db.query(
    `select 1 from public.notifications
     where user_id = $1 and kind = 'appointment_reminder'`,
    [quiet.patient.id],
  );
  check("the bell still gets it", bell.length === 1);

  // What 20261102090000_reminder_schedule.sql does when it's run again.
  await db.query(
    `update public.appointment_reminders set emailed_at = sent_at
     where emailed_at is null and attempts = 0`,
  );
  const { rows: skipped } = await db.query(
    `select emailed_at, email_skipped from public.appointment_reminders
     where appointment_id = $1`,
    [quiet.id],
  );
  check(
    "it's marked skipped, and re-running the older migration doesn't mark it sent",
    skipped.length === 1 &&
      skipped[0].email_skipped === true &&
      skipped[0].emailed_at === null,
  );

  await save(quiet.patient, ["appointment_reminders", "prescriptions"]);
  await retryLater(quiet);
  check(
    "turning emails back on doesn't send a reminder that was skipped",
    (await claimFor(quiet)).length === 0,
  );

  const failed = await reminderVisit(await createDoctor(), 23 * 60, 48);
  check(
    "a reminder is claimed while on",
    (await claimFor(failed)).length === 1,
  );
  await save(failed.patient, []);
  await retryLater(failed);
  check(
    "a failed one isn't retried once turned off",
    (await claimFor(failed)).length === 0,
  );
  await save(failed.patient, ["appointment_reminders"]);
  await retryLater(failed);
  check(
    "and is retried if turned on again",
    (await claimFor(failed)).length === 1,
  );
}

async function testMessaging() {
  section("Starting a conversation (MSG-01)");

  const DAY_MINUTES = 24 * 60;
  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const patient = await createPatient();
  const lapsed = await createPatient();
  const stranger = await createPatient();
  const lab = await createUser("lab");

  // A visit 3 days ago, one 8 days ago, and a booking that was cancelled.
  await createAppointment(doctor, patient, {
    from: -3 * DAY_MINUTES,
    status: "completed",
  });
  await createAppointment(doctor, lapsed, {
    from: -8 * DAY_MINUTES,
    status: "completed",
  });
  await createAppointment(otherDoctor, patient, {
    from: 2 * DAY_MINUTES,
    status: "cancelled",
  });

  const open = (caller, otherId) =>
    rpc(caller, "open_conversation", { p_other_id: otherId });
  const opened = (result) => result.data?.[0]?.open_conversation;
  const send = (caller, conversationId, body) =>
    rpc(caller, "send_message", {
      p_conversation_id: conversationId,
      p_body: body,
    });
  const conversations = async (caller, id = null) =>
    (await rpc(caller, "get_conversations", { p_conversation_id: id })).data ??
    [];
  const window = (caller, conversationId, action) =>
    rpc(caller, "set_message_window", {
      p_conversation_id: conversationId,
      p_action: action,
    });

  denied("a guest can't start one", await open(null, doctor.id));
  refused("a lab can't message", await open(lab, doctor.id), "not_allowed");
  refused(
    "a patient who never booked the doctor can't",
    await open(stranger, doctor.id),
    "no_appointment",
  );
  refused(
    "nor can one whose only booking was cancelled",
    await open(patient, otherDoctor.id),
    "no_appointment",
  );

  const first = await open(patient, doctor.id);
  succeeded("a patient with a visit starts one", first);
  const conversationId = opened(first);
  check(
    "opening again finds the same conversation",
    opened(await open(patient, doctor.id)) === conversationId,
  );
  check(
    "and the doctor opening it from their side does too",
    opened(await open(doctor, patient.id)) === conversationId,
  );

  section("Sending messages (MSG-01)");

  denied("a guest can't send", await send(null, conversationId, "Hi"));
  refused(
    "someone outside the conversation can't send into it",
    await send(stranger, conversationId, "Hi"),
    "not_participant",
  );
  refused(
    "nor can another doctor",
    await send(otherDoctor, conversationId, "Hi"),
    "not_participant",
  );
  refused(
    "an empty message is refused",
    await send(patient, conversationId, "  \n "),
    "invalid_message",
  );
  refused(
    "so is one over 2000 characters",
    await send(patient, conversationId, "a".repeat(2001)),
    "invalid_message",
  );
  succeeded(
    "the patient sends one",
    await send(patient, conversationId, "  Is the dose with food?\n"),
  );
  const { rows: sent } = await db.query(
    `select m.*, c.last_message_at from public.messages m
     join public.conversations c on c.id = m.conversation_id
     where m.conversation_id = $1`,
    [conversationId],
  );
  check(
    "it's stored trimmed, from the patient to the doctor",
    sent.length === 1 &&
      sent[0].body === "Is the dose with food?" &&
      sent[0].sender_id === patient.id &&
      sent[0].recipient_id === doctor.id &&
      sent[0].read_at === null,
  );
  check(
    "and the conversation moves to the top",
    sent[0]?.last_message_at?.getTime() === sent[0]?.created_at?.getTime(),
  );
  succeeded(
    "the doctor replies",
    await send(doctor, conversationId, "Yes, after breakfast."),
  );
  succeeded(
    "2000 characters is fine",
    await send(patient, conversationId, "b".repeat(2000)),
  );

  section("Who can read them (MSG-01, MSG-02)");

  const messagesSeenBy = async (caller) =>
    (
      await as(
        caller,
        `select body from public.messages where conversation_id = $1`,
        [conversationId],
      )
    ).data ?? [];
  check(
    "the patient reads all 3",
    (await messagesSeenBy(patient)).length === 3,
  );
  check("the doctor reads all 3", (await messagesSeenBy(doctor)).length === 3);
  check(
    "another patient reads none",
    (await messagesSeenBy(stranger)).length === 0,
  );
  check(
    "another doctor reads none",
    (await messagesSeenBy(otherDoctor)).length === 0,
  );
  denied(
    "a guest reads nothing",
    await as(null, `select 1 from public.messages`),
  );
  check(
    "a doctor with only a password reads nothing",
    (await messagesSeenBy({ ...doctor, aal: "aal1" })).length === 0,
  );
  refused(
    "nor lists conversations",
    await rpc({ ...doctor, aal: "aal1" }, "get_conversations"),
    "second_factor_required",
  );
  refused(
    "nor sends",
    {
      ...(await send({ ...doctor, aal: "aal1" }, conversationId, "Hi")),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );
  denied(
    "nobody writes messages directly",
    await as(
      patient,
      `insert into public.messages (conversation_id, sender_id, recipient_id, body)
       values ($1, $2, $3, 'x')`,
      [conversationId, patient.id, doctor.id],
    ),
  );
  denied(
    "or marks them read directly",
    await as(doctor, `update public.messages set read_at = now()`),
  );
  denied(
    "or edits a conversation directly",
    await as(
      patient,
      `update public.conversations set patient_window_ends_at = null`,
    ),
  );

  const [doctorView] = await conversations(doctor);
  check(
    "the doctor's list names the patient and shows the last message",
    doctorView?.id === conversationId &&
      doctorView.other_name === "Sql Patient" &&
      doctorView.last_body === "b".repeat(2000) &&
      doctorView.last_sender_id === patient.id &&
      doctorView.unread === 2 &&
      doctorView.can_write === true,
  );
  const [patientView] = await conversations(patient, conversationId);
  check(
    "the patient's names the doctor, with 1 unread",
    patientView?.other_name === "Sql Doctor" && patientView.unread === 1,
  );
  check(
    "someone else lists nothing",
    (await conversations(stranger)).length === 0 &&
      (await conversations(stranger, conversationId)).length === 0,
  );
  check("a guest lists nothing", (await conversations(null)).length === 0);

  const read = async (caller, id = conversationId) =>
    (await rpc(caller, "mark_conversation_read", { p_conversation_id: id }))
      .data?.[0]?.mark_conversation_read;
  check("someone else can't mark them read", (await read(stranger)) === 0);
  check("the doctor reads the patient's 2", (await read(doctor)) === 2);
  check("reading again marks nothing", (await read(doctor)) === 0);
  const { rows: receipts } = await db.query(
    `select sender_id, read_at from public.messages where conversation_id = $1`,
    [conversationId],
  );
  check(
    "only the messages to the doctor are read",
    receipts.every((row) =>
      row.sender_id === patient.id
        ? row.read_at !== null
        : row.read_at === null,
    ),
  );
  check(
    "and the doctor's unread count is 0",
    (await conversations(doctor))[0]?.unread === 0,
  );

  section("Messaging window (MSG-04)");

  const lapsedId = opened(await open(lapsed, doctor.id));
  check("a patient whose visit was 8 days ago can still open it", !!lapsedId);
  refused(
    "but can't write",
    await send(lapsed, lapsedId, "Hello?"),
    "window_closed",
  );
  check(
    "and the list says so",
    (await conversations(lapsed))[0]?.can_write === false,
  );
  succeeded(
    "the doctor can still write to them",
    await send(doctor, lapsedId, "How are you feeling?"),
  );

  refused(
    "a patient can't change the window",
    await window(patient, conversationId, "close"),
    "not_doctor",
  );
  refused(
    "nor can another doctor",
    await window(otherDoctor, conversationId, "close"),
    "not_doctor",
  );
  refused(
    "only extend or close",
    await window(doctor, conversationId, "forever"),
    "invalid_action",
  );
  refused(
    "a missing action is refused",
    await window(doctor, conversationId, null),
    "invalid_action",
  );

  succeeded(
    "the doctor closes it",
    await window(doctor, conversationId, "close"),
  );
  refused(
    "and the patient can't write",
    await send(patient, conversationId, "One more thing"),
    "window_closed",
  );

  const extended = await window(doctor, lapsedId, "extend");
  const endsAt = extended.data?.[0]?.set_message_window;
  const days = (endsAt - Date.now()) / DAY;
  check(
    "extending a lapsed window gives 7 days from now",
    days > 6.99 && days <= 7,
    `${days.toFixed(3)} days`,
  );
  succeeded(
    "and the patient can write again",
    await send(lapsed, lapsedId, "Thank you"),
  );
  const again = (await window(doctor, lapsedId, "extend")).data?.[0]
    ?.set_message_window;
  check(
    "extending again adds 7 more days",
    Math.abs((again - endsAt) / DAY - 7) < 0.001,
  );

  await createAppointment(doctor, patient, { from: 5 * DAY_MINUTES });
  check(
    "a new booking reopens a window the doctor closed",
    (
      await db.query(
        `select patient_window_ends_at from public.conversations where id = $1`,
        [conversationId],
      )
    ).rows[0]?.patient_window_ends_at === null,
  );
  succeeded(
    "so the patient can write before the visit",
    await send(patient, conversationId, "See you then"),
  );
  check(
    "but a booking doesn't shorten a longer extension",
    await (async () => {
      await createAppointment(doctor, lapsed, { from: 6 * DAY_MINUTES });
      const { rows } = await db.query(
        `select patient_window_ends_at from public.conversations where id = $1`,
        [lapsedId],
      );
      return rows[0]?.patient_window_ends_at?.getTime() === again?.getTime();
    })(),
  );

  // Closed two hours ago, with a visit already booked: once the visit happens,
  // the patient gets their usual 7 days, though no new booking was made.
  const booked = await createPatient();
  const bookedDoctor = await createDoctor();
  await createAppointment(bookedDoctor, booked, {
    from: -3 * DAY_MINUTES,
    status: "completed",
  });
  const upcoming = await createAppointment(bookedDoctor, booked, {
    from: 2 * DAY_MINUTES,
  });
  const bookedId = opened(await open(booked, bookedDoctor.id));
  await window(bookedDoctor, bookedId, "close");
  await db.query(
    `update public.conversations
     set patient_window_ends_at = now() - interval '2 hours',
         patient_window_set_at = now() - interval '2 hours'
     where id = $1`,
    [bookedId],
  );
  refused(
    "closing holds while a visit booked earlier is still ahead",
    await send(booked, bookedId, "Hello"),
    "window_closed",
  );
  await db.query(
    `update public.appointments
     set starts_at = now() - interval '1 hour',
         ends_at = now() - interval '30 minutes',
         status = 'completed'
     where id = $1`,
    [upcoming],
  );
  succeeded(
    "once that visit has happened, the patient can write again",
    await send(booked, bookedId, "Thanks for today"),
  );
  const reopenedEnd = (await conversations(booked, bookedId))[0]
    ?.patient_window_ends_at;
  check(
    "for 7 days after it",
    Math.abs((new Date(reopenedEnd) - Date.now()) / DAY - 7) < 0.05,
  );

  check(
    "the list returns only the newest conversations asked for",
    (await rpc(doctor, "get_conversations", { p_limit: 1 })).data?.length === 1,
  );

  const formerDoctor = await createDoctor();
  const former = await createPatient();
  const formerVisit = await createAppointment(formerDoctor, former, {
    from: 3 * DAY_MINUTES,
  });
  const formerId = opened(await open(former, formerDoctor.id));
  await db.query(
    `update public.appointments set status = 'cancelled' where id = $1`,
    [formerVisit],
  );
  refused(
    "once every booking is cancelled, nobody can write",
    await send(formerDoctor, formerId, "Hello"),
    "no_appointment",
  );

  section("Live delivery (MSG-02)");

  const { rows: published } = await db.query(
    `select tablename from pg_publication_tables
     where pubname = 'supabase_realtime' and tablename = 'messages'`,
  );
  check(
    "messages go out by Broadcast, not Postgres Changes",
    published.length === 0,
  );

  const events = async (userId) =>
    (
      await db.query(
        `select event, payload, private from realtime.messages
         where topic = $1 order by id`,
        [`user:${userId}`],
      )
    ).rows;
  const liveDoctor = await createDoctor();
  const livePatient = await createPatient();
  await createAppointment(liveDoctor, livePatient, { from: DAY_MINUTES });
  const liveId = opened(await open(livePatient, liveDoctor.id));
  await db.query(`delete from realtime.messages`);
  const liveSent = await send(livePatient, liveId, "Live hello");
  const liveMessageId = liveSent.data?.[0]?.id;
  const [toDoctor] = await events(liveDoctor.id);
  const [toPatient] = await events(livePatient.id);
  check(
    "a sent message goes to both people's private channels",
    toDoctor?.event === "message" &&
      toDoctor.private === true &&
      toDoctor.payload.id === liveMessageId &&
      toDoctor.payload.body === "Live hello" &&
      toDoctor.payload.recipient_id === liveDoctor.id &&
      toPatient?.payload.id === liveMessageId,
  );
  check(
    "and to nobody else",
    (await db.query(`select count(*)::int as n from realtime.messages`)).rows[0]
      .n === 2,
  );

  await db.query(`delete from realtime.messages`);
  await read(liveDoctor, liveId);
  const [receiptToPatient] = await events(livePatient.id);
  const [receiptToDoctor] = await events(liveDoctor.id);
  check(
    "reading sends one receipt to both, with how many were read",
    receiptToPatient?.event === "read" &&
      receiptToPatient.payload.conversation_id === liveId &&
      receiptToPatient.payload.reader_id === liveDoctor.id &&
      receiptToPatient.payload.count === 1 &&
      receiptToDoctor?.event === "read",
  );
  await db.query(`delete from realtime.messages`);
  await read(liveDoctor, liveId);
  check(
    "reading with nothing new sends nothing",
    (await db.query(`select count(*)::int as n from realtime.messages`)).rows[0]
      .n === 0,
  );

  await send(liveDoctor, liveId, "Live reply");
  const listen = async (caller, topic) => {
    await db.query(`select set_config('realtime.topic', $1, false)`, [topic]);
    const result = await as(
      caller,
      `select count(*)::int as n from realtime.messages`,
    );
    await db.query(`select set_config('realtime.topic', '', false)`);
    return result.data?.[0]?.n ?? 0;
  };
  check(
    "a person can join their own channel",
    (await listen(livePatient, `user:${livePatient.id}`)) > 0,
  );
  check(
    "but not someone else's",
    (await listen(stranger, `user:${livePatient.id}`)) === 0 &&
      (await listen(liveDoctor, `user:${livePatient.id}`)) === 0,
  );
  check(
    "a doctor with only a password can't join their own",
    (await listen({ ...liveDoctor, aal: "aal1" }, `user:${liveDoctor.id}`)) ===
      0,
  );
  await db.query(`select set_config('realtime.topic', $1, false)`, [
    `user:${livePatient.id}`,
  ]);
  const spoof = await as(
    livePatient,
    `insert into realtime.messages (topic, extension) values ($1, 'broadcast')`,
    [`user:${livePatient.id}`],
  );
  await db.query(`select set_config('realtime.topic', '', false)`);
  denied("nobody can send on these channels from the browser", spoof);
}

async function testMedicineReminders() {
  section("Medicine reminders (MED-01)");

  const server = { role: "service_role" };
  const { zone, clock } = middayZone();
  const claim = () => rpc(server, "claim_medicine_reminders");
  const claimedFor = async ({ id }) =>
    (await claim()).data?.filter((row) => row.patient_id === id) ?? [];

  // A patient with reminders on whose morning dose was due `minutesAgo`. The other
  // two dose times are far off, so only that one can match.
  const remindedPatient = async (minutesAgo = 5, fields = {}) => {
    const patient = await createPatient();
    await db.query(
      `insert into public.medicine_reminder_settings (
         patient_id, enabled, timezone, morning_time, afternoon_time, night_time
       ) values ($1, $2, $3, $4, $5, '23:30')`,
      [patient.id, fields.enabled ?? true, zone, clock(-minutesAgo), "23:00"],
    );
    return patient;
  };

  // A prescription issued `daysAgo`. A new doctor each time, so visits can't overlap.
  const prescribe = async (patient, items = [medicine()], daysAgo = 0) => {
    const doctor = await createDoctor();
    const visit = await startedVisit(doctor, patient);
    const result = await issue(doctor, visit, { p_items: items });
    const id = issued(result)?.id;
    await db.query(
      `update public.prescriptions
       set issued_at = issued_at - make_interval(days => $2::int) where id = $1`,
      [id, daysAgo],
    );
    return { doctor, visit, id };
  };

  const remindedFor = async (items, daysAgo) => {
    const patient = await remindedPatient();
    await prescribe(patient, items, daysAgo);
    return (await claimedFor(patient)).length;
  };

  denied(
    "a guest can't run the job",
    await rpc(null, "claim_medicine_reminders"),
  );
  denied(
    "a user can't run it",
    await rpc(await createPatient(), "claim_medicine_reminders"),
  );
  const mark = (caller, row) =>
    rpc(caller, "mark_medicine_reminder_emailed", {
      p_patient_id: row.patient_id,
      p_local_date: row.local_date,
      p_dose_time: row.dose_time,
    });
  denied(
    "a user can't mark one as sent",
    await mark(await createPatient(), {
      patient_id: randomUUID(),
      local_date: "2026-01-01",
      dose_time: "morning",
    }),
  );
  denied(
    "the log is closed even to the secret key",
    await as(server, `select * from public.medicine_reminders`),
  );

  await claim();

  const patient = await remindedPatient();
  await prescribe(patient, [medicine(), medicine({ medicine: "Paracetamol" })]);
  const first = await claimedFor(patient);
  check("two medicines at one time make one reminder", first.length === 1);
  check(
    "it's for the dose time that's due",
    first[0]?.dose_time === "morning",
    first[0]?.dose_time,
  );
  check(
    "it carries what the email needs and no medicines",
    first[0]?.patient_name === "Sql" &&
      first[0]?.patient_email === patient.email &&
      Boolean(first[0]?.unsubscribe_token) &&
      Object.keys(first[0] ?? {})
        .sort()
        .join() ===
        "dose_time,local_date,patient_email,patient_id,patient_name,unsubscribe_token",
  );
  check("the next run sends nothing", (await claimedFor(patient)).length === 0);

  check(
    "a medicine for another time of day doesn't count",
    (await remindedFor([medicine({ dose_times: ["night"] })])) === 0,
  );
  check(
    "a medicine taken only when needed never reminds",
    (await remindedFor([
      medicine({ frequency: "as_needed", dose_times: [] }),
    ])) === 0,
  );
  check("the first day of a course reminds", (await remindedFor()) === 1);
  check(
    "the last day of a course reminds",
    (await remindedFor([medicine({ duration_days: 5 })], 4)) === 1,
  );
  check(
    "the day after a course ends doesn't",
    (await remindedFor([medicine({ duration_days: 5 })], 5)) === 0,
  );
  check(
    "an ongoing medicine keeps reminding",
    (await remindedFor([medicine({ duration_days: null })], 200)) === 1,
  );
  const weekly = [medicine({ frequency: "weekly", duration_days: 60 })];
  check(
    "a weekly medicine reminds on its day",
    (await remindedFor(weekly, 14)) === 1,
  );
  check("and not on the others", (await remindedFor(weekly, 3)) === 0);

  const cancelled = await remindedPatient();
  const toCancel = await prescribe(cancelled);
  await rpc(toCancel.doctor, "cancel_prescription", {
    p_prescription_id: toCancel.id,
    p_reason: TAG,
  });
  check(
    "a cancelled prescription doesn't remind",
    (await claimedFor(cancelled)).length === 0,
  );

  const replaced = await remindedPatient();
  const toReplace = await prescribe(replaced);
  await issue(toReplace.doctor, toReplace.visit, {
    p_items: [medicine({ dose_times: ["night"] })],
    p_replaces_id: toReplace.id,
  });
  check(
    "only the newest version of a prescription counts",
    (await claimedFor(replaced)).length === 0,
  );

  const off = await remindedPatient(5, { enabled: false });
  await prescribe(off);
  check(
    "reminders stay off until turned on",
    (await claimedFor(off)).length === 0,
  );

  const early = await remindedPatient(-10);
  await prescribe(early);
  check(
    "nothing goes out before the time",
    (await claimedFor(early)).length === 0,
  );

  const late = await remindedPatient(61);
  await prescribe(late);
  check(
    "a reminder over an hour late is dropped",
    (await claimedFor(late)).length === 0,
  );

  const unconfirmed = await remindedPatient();
  await prescribe(unconfirmed);
  await db.query(
    `update auth.users set email_confirmed_at = null where id = $1`,
    [unconfirmed.id],
  );
  check(
    "an unconfirmed email address gets nothing",
    (await claimedFor(unconfirmed)).length === 0,
  );

  const noRow = await createPatient();
  await prescribe(noRow);
  check(
    "a patient who never opened settings gets nothing",
    (await claimedFor(noRow)).length === 0,
  );

  // Retries --------------------------------------------------------------------

  const rewind = (who, fields) =>
    db.query(
      `update public.medicine_reminders
       set last_attempt_at = last_attempt_at - interval '11 minutes' ${fields ?? ""}
       where patient_id = $1`,
      [who.id],
    );
  const logOf = async (who) =>
    (
      await db.query(
        `select * from public.medicine_reminders where patient_id = $1`,
        [who.id],
      )
    ).rows;

  const failing = await remindedPatient();
  await prescribe(failing);
  const [failed] = await claimedFor(failing);
  check(
    "a failed email isn't retried straight away",
    (await claimedFor(failing)).length === 0,
  );
  await rewind(failing);
  check(
    "it's sent again 10 minutes later",
    (await claimedFor(failing)).length === 1,
  );
  await rewind(failing);
  check("and a third time", (await claimedFor(failing)).length === 1);
  await rewind(failing);
  check("then it stops", (await claimedFor(failing)).length === 0);
  check(
    "and it's still one reminder",
    (await logOf(failing)).length === 1 &&
      (await logOf(failing))[0].attempts === 3 &&
      failed?.dose_time === "morning",
  );

  const delivered = await remindedPatient();
  await prescribe(delivered);
  const [sent] = await claimedFor(delivered);
  succeeded("the route marks a sent email", await mark(server, sent));
  await rewind(delivered);
  check(
    "a sent email isn't sent again",
    (await claimedFor(delivered)).length === 0,
  );

  const stopped = await remindedPatient();
  const stoppedRx = await prescribe(stopped);
  await claimedFor(stopped);
  await rpc(stoppedRx.doctor, "cancel_prescription", {
    p_prescription_id: stoppedRx.id,
    p_reason: TAG,
  });
  await rewind(stopped);
  check(
    "a retry stops if the prescription is cancelled meanwhile",
    (await claimedFor(stopped)).length === 0,
  );

  const unsubscribed = await remindedPatient();
  await prescribe(unsubscribed);
  await claimedFor(unsubscribed);
  await db.query(
    `update public.medicine_reminder_settings set enabled = false where patient_id = $1`,
    [unsubscribed.id],
  );
  await rewind(unsubscribed);
  check(
    "a retry stops if the patient turns reminders off",
    (await claimedFor(unsubscribed)).length === 0,
  );

  const stale = await remindedPatient();
  await prescribe(stale);
  await claimedFor(stale);
  await rewind(stale, ", scheduled_for = scheduled_for - interval '1 hour'");
  check(
    "a retry stops once the hour has passed",
    (await claimedFor(stale)).length === 0,
  );

  // Housekeeping ---------------------------------------------------------------

  const old = await remindedPatient(5, { enabled: false });
  await db.query(
    `insert into public.medicine_reminders (patient_id, local_date, dose_time, scheduled_for, sent_at)
     values ($1, '2020-01-01', 'night', now() - interval '91 days', now() - interval '91 days'),
            ($1, '2020-01-02', 'night', now() - interval '89 days', now() - interval '89 days')`,
    [old.id],
  );
  await claim();
  check(
    "the send log is kept for 90 days",
    (await logOf(old)).map((row) => row.dose_time).length === 1,
  );

  await db.query(`delete from auth.users where id = $1`, [delivered.id]);
  check(
    "deleting an account removes its reminders",
    (await logOf(delivered)).length === 0,
  );

  // The job --------------------------------------------------------------------

  const { rows: jobs } = await db.query(
    `select schedule, command from cron.job where jobname = 'medicine-reminders'`,
  );
  check(
    "the job runs every 15 minutes",
    jobs.length === 1 && jobs[0].schedule === "*/15 * * * *",
  );
  denied(
    "a user can't start it",
    await rpc(
      await createPatient(),
      "request_medicine_reminders",
      {},
      "private",
    ),
  );
  denied(
    "nor can they ask what's due",
    await rpc(
      await createPatient(),
      "has_dose_due",
      { p_patient_id: randomUUID(), p_dose_time: "morning" },
      "private",
    ),
  );

  await db.query(`delete from net.requests`);
  await db.query(jobs[0].command);
  const { rows: made } = await db.query(`select * from net.requests`);
  check(
    "it calls the medicine reminders route with the shared secrets",
    made.length === 1 &&
      made[0].url === "https://medease.example/api/cron/medicine-reminders" &&
      made[0].headers.Authorization === "Bearer test-cron-value" &&
      made[0].timeout_milliseconds === 120000,
    made[0]?.url,
  );

  await db.query(`delete from net.requests`);
  await db.query(`delete from vault.decrypted_secrets`);
  await db.query(jobs[0].command);
  check(
    "without secrets, no request is made",
    (await db.query(`select 1 from net.requests`)).rows.length === 0,
  );
}

// The rules that must hold for everything in the schema, including tables and
// functions that don't exist yet.
async function testLabPayments() {
  section("Paying online for a lab booking (PAY-07)");

  const patient = await createPatient();
  const secondPatient = await createPatient();
  const lab = await createLab({ status: "approved" });
  const secretKey = { role: "service_role" };
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const cbc = idOf(
    await rpc(lab, "save_lab_test", {
      p_test_type_id: "cbc",
      p_price: 900,
      p_turnaround_hours: 24,
      p_home_collection: true,
      p_preparation: null,
      p_listed: true,
    }),
  );
  await rpc(lab, "save_lab_service_area", {
    p_id: null,
    p_city: "Lahore",
    p_fee: 0,
    p_note: null,
  });
  await rpc(lab, "save_lab_collection_schedule", {
    p_ranges: JSON.stringify(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        start: "00:00",
        end: "23:00",
      })),
    ),
    p_slot_minutes: 60,
    p_capacity: 1,
    p_notice_hours: 1,
    p_free_above: null,
    p_accepting: true,
  });
  const address = async (caller) =>
    idOf(
      await rpc(caller, "save_patient_address", {
        p_id: null,
        p_label: "Home",
        p_street_address: "House 1, Street 2",
        p_area: "Model Town",
        p_city: "Lahore",
        p_contact_phone: "+923001234567",
      }),
    );
  const homeAddress = await address(patient);
  const otherAddress = await address(secondPatient);
  check(
    "the fixtures are in place",
    [cbc, homeAddress, otherAddress].every(Boolean),
  );

  const tomorrow = new Date(Date.now() + DAY).toLocaleDateString("en-CA", {
    timeZone: "Asia/Karachi",
  });
  const book = (caller, fields = {}) =>
    rpc(caller, "book_lab_test", {
      p_request_id: randomUUID(),
      p_lab_id: lab.id,
      p_lab_test_ids: [cbc],
      p_package_ids: [],
      p_collection: "lab",
      p_visit_date: tomorrow,
      p_slot_starts_at: null,
      p_address_id: null,
      p_care_recipient_id: null,
      p_payment_method: "online",
      ...fields,
    });
  const booking = async (id) =>
    (await db.query(`select * from public.lab_bookings where id = $1`, [id]))
      .rows[0];
  const payment = async (id) =>
    (await db.query(`select * from public.payments where id = $1`, [id]))
      .rows[0];
  const refundOf = async (paymentId) =>
    (
      await db.query(`select * from public.refunds where payment_id = $1`, [
        paymentId,
      ])
    ).rows[0];
  const notices = async (userId, kind) =>
    (
      await db.query(
        `select count(*)::int as n from public.notifications
         where user_id = $1 and kind = $2`,
        [userId, kind],
      )
    ).rows[0].n;
  const labSees = async (table, column, id) =>
    ((await as(lab, `select 1 from public.${table} where ${column} = $1`, [id]))
      .data?.length ?? 0) > 0;
  const start = (caller, bookingId, provider = "test") =>
    rpc(caller, "start_lab_payment", {
      p_booking_id: bookingId,
      p_provider: provider,
    });
  const started = (result) => result.data?.[0];
  const attach = (caller, paymentId, ref = `ref_${randomUUID()}`) =>
    rpc(caller, "attach_payment_checkout", {
      p_payment_id: paymentId,
      p_provider_ref: ref,
      p_checkout_url: `https://pay.example/${ref}`,
    });
  const event = (caller, fields = {}) =>
    rpc(caller, "record_payment_event", {
      p_provider: "test",
      p_event_id: `evt_${randomUUID()}`,
      p_type: "payment.succeeded",
      p_provider_ref: null,
      p_amount: 900,
      p_refund_id: null,
      ...fields,
    });
  const outcome = (result) => result.data?.[0]?.record_payment_event;
  // An attempt with its checkout made, as the server does.
  const checkout = async (bookingId) => {
    const attempt = started(await start(patient, bookingId));
    const ref = `ref_${randomUUID()}`;
    await attach(secretKey, attempt.payment_id, ref);
    return { id: attempt.payment_id, ref };
  };

  refused(
    "an unknown payment method is refused",
    await book(patient, { p_payment_method: "card" }),
    "invalid_booking",
  );

  const heldId = idOf(await book(patient));
  const held = await booking(heldId);
  check(
    "an online booking waits for payment, unconfirmed",
    held.status === "awaiting_payment" &&
      held.payment_method === "online" &&
      held.payment_status === "unpaid" &&
      held.confirmed_at === null,
  );
  const holdMinutes = (new Date(held.payment_due_at) - Date.now()) / MINUTE;
  check(
    "it's held for 15 minutes",
    holdMinutes > 14 && holdMinutes <= 15,
    `${holdMinutes.toFixed(1)} min`,
  );
  check(
    "nobody is told yet",
    (await notices(lab.id, "lab_booking_new")) === 0 &&
      (await notices(patient.id, "lab_booking_booked")) === 0,
  );
  check(
    "the lab can't see it, its tests or its history",
    !(await labSees("lab_bookings", "id", heldId)) &&
      !(await labSees("lab_booking_items", "booking_id", heldId)) &&
      !(await labSees("lab_booking_events", "booking_id", heldId)),
  );
  refused(
    "a held booking can't be moved to another day",
    await rpc(patient, "reschedule_lab_booking", {
      p_booking_id: heldId,
      p_visit_date: tomorrow,
      p_slot_starts_at: null,
    }),
    "not_changeable",
  );

  // A home collection hold takes the window's only place.
  const window = (
    await as(
      patient,
      `select starts_at from public.get_lab_collection_slots($1, 3) limit 1`,
      [lab.id],
    )
  ).data[0].starts_at;
  const home = (caller, addressId, fields = {}) =>
    book(caller, {
      p_collection: "home",
      p_visit_date: null,
      p_slot_starts_at: window,
      p_address_id: addressId,
      ...fields,
    });
  const homeHoldId = idOf(await home(patient, homeAddress));
  check("a home collection can be held", Boolean(homeHoldId));
  refused(
    "nobody else takes the window while the patient pays",
    await home(secondPatient, otherAddress, { p_payment_method: "cash" }),
    "slot_full",
  );

  section("Starting a payment (PAY-07)");

  refused("a lab can't start one", await start(lab, heldId), "not_patient");
  refused(
    "an unknown provider is refused",
    await start(patient, heldId, "paypal"),
    "invalid_provider",
  );
  refused(
    "another patient can't pay for it",
    await start(secondPatient, heldId),
    "booking_not_found",
  );
  const first = started(await start(patient, heldId));
  check(
    "the attempt is for the booking's total, until the hold ends",
    first?.amount === 900 &&
      new Date(first.expires_at).getTime() ===
        new Date(held.payment_due_at).getTime() &&
      first.checkout_url === null,
  );
  refused(
    "a second click while the checkout is being made waits",
    await start(patient, heldId),
    "payment_in_progress",
  );

  denied(
    "a patient can't attach a checkout",
    await attach(patient, first.payment_id),
  );
  refused(
    "a checkout needs a reference and an address",
    await rpc(secretKey, "attach_payment_checkout", {
      p_payment_id: first.payment_id,
      p_provider_ref: "",
      p_checkout_url: null,
    }),
    "invalid_checkout",
  );
  const firstRef = `ref_${randomUUID()}`;
  succeeded(
    "the server attaches the checkout",
    await attach(secretKey, first.payment_id, firstRef),
  );
  refused(
    "a checkout can't be attached twice",
    await attach(secretKey, first.payment_id),
    "payment_not_open",
  );
  const again = started(await start(patient, heldId));
  check(
    "clicking again reuses the open checkout",
    again?.payment_id === first.payment_id &&
      again.checkout_url === `https://pay.example/${firstRef}`,
  );
  check(
    "the patient reads their payment, another patient doesn't",
    (
      await as(patient, `select id from public.payments where id = $1`, [
        first.payment_id,
      ])
    ).data?.length === 1 &&
      (
        await as(
          secondPatient,
          `select id from public.payments where id = $1`,
          [first.payment_id],
        )
      ).data?.length === 0,
  );

  section("Provider events (PAY-02, PAY-07)");

  denied(
    "a patient can't report a payment",
    await event(patient, { p_provider_ref: firstRef }),
  );
  refused(
    "an unknown event type is refused",
    await event(secretKey, { p_type: "payment.maybe" }),
    "invalid_event",
  );
  refused(
    "an unknown checkout is refused",
    await event(secretKey, { p_provider_ref: "ref_nobody" }),
    "payment_not_found",
  );
  check(
    "a declined payment is recorded",
    outcome(
      await event(secretKey, {
        p_type: "payment.failed",
        p_provider_ref: firstRef,
      }),
    ) === "failed" && (await payment(first.payment_id)).status === "failed",
  );
  check(
    "the booking still waits",
    (await booking(heldId)).status === "awaiting_payment",
  );

  const second = await checkout(heldId);
  check(
    "paying again makes a new attempt",
    second.id && second.id !== first.payment_id,
  );
  await db.query(`delete from realtime.messages`);
  const paidEvent = `evt_${randomUUID()}`;
  check(
    "a successful payment confirms the booking",
    outcome(
      await event(secretKey, {
        p_event_id: paidEvent,
        p_provider_ref: second.ref,
      }),
    ) === "confirmed",
  );
  const confirmed = await booking(heldId);
  check(
    "it's booked, paid and confirmed",
    confirmed.status === "booked" &&
      confirmed.payment_status === "paid" &&
      confirmed.confirmed_at !== null &&
      (await payment(second.id)).paid_at !== null,
  );
  check(
    "now the lab sees it and both are told",
    (await labSees("lab_bookings", "id", heldId)) &&
      (await labSees("lab_booking_items", "booking_id", heldId)) &&
      (await notices(lab.id, "lab_booking_new")) === 1 &&
      (await notices(patient.id, "lab_booking_booked")) === 1,
  );
  const live = (
    await db.query(
      `select event, payload from realtime.messages where topic = $1`,
      [`user:${patient.id}`],
    )
  ).rows;
  check(
    "the patient's open page hears it, without details",
    live.some(
      (row) =>
        row.event === "lab_booking" &&
        row.payload.id === heldId &&
        row.payload.payment_status === "paid" &&
        Object.keys(row.payload).length === 3,
    ),
  );
  check(
    "the same event again does nothing",
    outcome(
      await event(secretKey, {
        p_event_id: paidEvent,
        p_provider_ref: second.ref,
      }),
    ) === "duplicate",
  );
  refused(
    "a paid booking can't be paid again",
    await start(patient, heldId),
    "already_paid",
  );
  check(
    "a decline after payment is ignored",
    outcome(
      await event(secretKey, {
        p_type: "payment.failed",
        p_provider_ref: second.ref,
      }),
    ) === "ignored" && (await payment(second.id)).status === "paid",
  );

  check(
    "the declined attempt turning out paid after all is refunded",
    outcome(await event(secretKey, { p_provider_ref: firstRef })) ===
      "refunding" &&
      (await refundOf(first.payment_id))?.reason === "duplicate_payment",
  );
  check(
    "and the booking stays paid",
    (await booking(heldId)).payment_status === "paid",
  );

  const mismatchBookingId = idOf(await book(patient));
  const mismatch = await checkout(mismatchBookingId);
  check(
    "a payment for a different amount is taken back in full",
    outcome(
      await event(secretKey, { p_provider_ref: mismatch.ref, p_amount: 1 }),
    ) === "refunding" &&
      (await payment(mismatch.id)).captured_amount === 1 &&
      (await refundOf(mismatch.id))?.amount === 1 &&
      (await refundOf(mismatch.id))?.reason === "amount_mismatch",
  );
  check(
    "and doesn't confirm the booking",
    (await booking(mismatchBookingId)).status === "awaiting_payment" &&
      !(await labSees("lab_bookings", "id", mismatchBookingId)),
  );

  const cashId = idOf(await book(patient, { p_payment_method: "cash" }));
  const cash = await booking(cashId);
  check(
    "a cash booking is confirmed at once",
    cash.status === "booked" && cash.confirmed_at !== null,
  );
  refused(
    "a cash booking isn't paid online",
    await start(patient, cashId),
    "not_awaiting_payment",
  );

  const closingId = idOf(await book(patient));
  await db.query(
    `update public.lab_bookings set payment_due_at = now() + interval '30 seconds' where id = $1`,
    [closingId],
  );
  refused(
    "with under a minute left, no new attempt starts",
    await start(patient, closingId),
    "payment_window_closed",
  );

  const triedId = idOf(await book(patient));
  await db.query(
    `insert into public.payments (patient_id, lab_booking_id, provider, amount, expires_at, status, failure_code)
     select $1, $2, 'test', 900, now() + interval '10 minutes', 'failed', 'provider_declined'
     from generate_series(1, 5)`,
    [patient.id, triedId],
  );
  refused(
    "five attempts is the most",
    await start(patient, triedId),
    "too_many_attempts",
  );

  section("Holds that lapse (PAY-07)");

  const lapsed = await checkout(homeHoldId);
  await db.query(
    `update public.lab_bookings set payment_due_at = now() - interval '3 minutes'
     where id = $1`,
    [homeHoldId],
  );
  await db.query(
    `update public.lab_bookings set payment_due_at = now() + interval '1 minute'
     where id = $1`,
    [closingId],
  );
  await db.query(`select private.expire_lab_payment_holds()`);
  const expired = await booking(homeHoldId);
  check(
    "a hold two minutes past due is cancelled by the system",
    expired.status === "cancelled" &&
      expired.cancelled_by === "system" &&
      expired.status_reason === "payment_not_completed",
  );
  check(
    "one still in time is kept",
    (await booking(closingId)).status === "awaiting_payment",
  );
  check(
    "its checkout is closed and the patient is told",
    (await payment(lapsed.id)).status === "expired" &&
      (await notices(patient.id, "lab_booking_payment_expired")) === 1,
  );
  check(
    "the lab never saw it",
    !(await labSees("lab_bookings", "id", homeHoldId)) &&
      (await notices(lab.id, "lab_booking_cancelled")) === 0,
  );
  succeeded(
    "the window is free again",
    await home(secondPatient, otherAddress, { p_payment_method: "cash" }),
  );
  check(
    "a payment that lands after the hold is refunded",
    outcome(await event(secretKey, { p_provider_ref: lapsed.ref })) ===
      "refunding" &&
      (await refundOf(lapsed.id))?.reason === "late_payment" &&
      (await booking(homeHoldId)).payment_status === "refund_pending",
  );

  const droppedId = idOf(await book(patient));
  const dropped = await checkout(droppedId);
  const droppedCancel = await rpc(patient, "cancel_lab_booking", {
    p_booking_id: droppedId,
    p_reason: "booked_by_mistake",
    p_note: null,
  });
  check(
    "the patient can drop a booking before paying, with no refund to send",
    droppedCancel.data?.[0]?.cancel_lab_booking === false,
  );
  check(
    "its checkout closes and the lab isn't told",
    (await payment(dropped.id)).status === "expired" &&
      (await notices(lab.id, "lab_booking_cancelled")) === 0,
  );

  section("Refunds (PAY-07, PAY-04)");

  const patientCancelId = idOf(await book(patient));
  const patientPaid = await checkout(patientCancelId);
  await event(secretKey, { p_provider_ref: patientPaid.ref });
  const paidCancel = await rpc(patient, "cancel_lab_booking", {
    p_booking_id: patientCancelId,
    p_reason: "no_longer_needed",
    p_note: null,
  });
  check(
    "a paid booking the patient cancels is refunded in full",
    paidCancel.data?.[0]?.cancel_lab_booking === true &&
      (await booking(patientCancelId)).payment_status === "refund_pending" &&
      (await refundOf(patientPaid.id))?.amount === 900 &&
      (await refundOf(patientPaid.id))?.reason === "booking_cancelled",
  );

  const labCancelId = idOf(await book(patient));
  const labPaid = await checkout(labCancelId);
  await event(secretKey, { p_provider_ref: labPaid.ref });
  await rpc(lab, "move_lab_booking", {
    p_booking_id: labCancelId,
    p_from_status: "booked",
    p_to_status: "cancelled",
    p_reason: "test_unavailable",
    p_note: null,
  });
  check(
    "so is one the lab cancels",
    (await booking(labCancelId)).payment_status === "refund_pending" &&
      (await refundOf(labPaid.id))?.status === "pending",
  );

  denied(
    "a patient can't claim refunds",
    await rpc(patient, "claim_refunds", { p_provider: "test" }),
  );
  check(
    "a worker only claims its own provider's refunds",
    (await rpc(secretKey, "claim_refunds", { p_provider: "other" })).data
      .length === 0,
  );
  const claimed = (
    await rpc(secretKey, "claim_refunds", { p_provider: "test", p_limit: 50 })
  ).data;
  const claimedIds = new Set(claimed.map((row) => row.refund_id));
  const patientRefund = await refundOf(patientPaid.id);
  const labRefund = await refundOf(labPaid.id);
  check(
    "the worker claims what's due, with the provider's reference",
    claimedIds.has(patientRefund.id) &&
      claimedIds.has(labRefund.id) &&
      claimed.find((row) => row.refund_id === labRefund.id)?.payment_ref ===
        labPaid.ref,
  );
  check(
    "a second worker gets none of them",
    !(await rpc(secretKey, "claim_refunds", { p_provider: "test" })).data.some(
      (row) => claimedIds.has(row.refund_id),
    ),
  );
  check(
    "and the next try is booked",
    labRefund.attempts === 1 &&
      new Date(labRefund.next_attempt_at) > Date.now(),
  );

  const result = (caller, refundId, fields = {}) =>
    rpc(caller, "record_refund_result", {
      p_refund_id: refundId,
      p_outcome: "succeeded",
      p_provider_ref: "rf_1",
      p_error: null,
      ...fields,
    });
  denied(
    "a patient can't report a refund",
    await result(patient, labRefund.id),
  );
  refused(
    "an unknown outcome is refused",
    await result(secretKey, labRefund.id, { p_outcome: "maybe" }),
    "invalid_outcome",
  );
  refused(
    "an unknown refund is refused",
    await result(secretKey, randomUUID()),
    "refund_not_found",
  );
  await result(secretKey, labRefund.id, {
    p_outcome: "error",
    p_error: "timeout",
  });
  check(
    "a failed try waits for the next",
    (await refundOf(labPaid.id)).status === "pending" &&
      (await refundOf(labPaid.id)).last_error === "timeout",
  );
  succeeded(
    "a refund that went through",
    await result(secretKey, labRefund.id),
  );
  check(
    "settles the refund, payment and booking, and tells the patient",
    (await refundOf(labPaid.id)).status === "succeeded" &&
      (await payment(labPaid.id)).status === "refunded" &&
      (await payment(labPaid.id)).refunded_amount === 900 &&
      (await booking(labCancelId)).payment_status === "refunded" &&
      (await notices(patient.id, "lab_booking_refunded")) === 1,
  );

  await db.query(`update public.refunds set attempts = 5 where id = $1`, [
    patientRefund.id,
  ]);
  await result(secretKey, patientRefund.id, { p_outcome: "error" });
  check(
    "after the fifth failed try it's left for an admin",
    (await refundOf(patientPaid.id)).status === "failed" &&
      (await booking(patientCancelId)).payment_status === "refund_pending",
  );
  await result(secretKey, patientRefund.id);
  check(
    "but a success reported after all still settles it",
    (await refundOf(patientPaid.id)).status === "succeeded" &&
      (await booking(patientCancelId)).payment_status === "refunded",
  );

  const mismatchRefund = await refundOf(mismatch.id);
  await db.query(
    `update public.refunds set attempts = 5, next_attempt_at = now() - interval '1 minute' where id = $1`,
    [mismatchRefund.id],
  );
  await rpc(secretKey, "claim_refunds", { p_provider: "test" });
  check(
    "a fifth try that never reported back is marked failed",
    (await refundOf(mismatch.id)).status === "failed" &&
      (await refundOf(mismatch.id)).last_error === "no_answer",
  );

  const lateRefund = await refundOf(lapsed.id);
  await result(secretKey, lateRefund.id, { p_outcome: "submitted" });
  check(
    "a refund the provider accepted waits a day for its webhook",
    (await refundOf(lapsed.id)).status === "submitted" &&
      new Date((await refundOf(lapsed.id)).next_attempt_at) >
        Date.now() + 23 * 3600 * 1000,
  );
  refused(
    "a refund event needs a refund we made",
    await event(secretKey, {
      p_type: "refund.succeeded",
      p_refund_id: randomUUID(),
    }),
    "refund_not_found",
  );
  refused(
    "a refund event for a different amount is refused",
    await event(secretKey, {
      p_type: "refund.succeeded",
      p_refund_id: lateRefund.id,
      p_amount: 5,
    }),
    "amount_mismatch",
  );
  check(
    "its webhook completes it",
    outcome(
      await event(secretKey, {
        p_type: "refund.succeeded",
        p_refund_id: lateRefund.id,
      }),
    ) === "refunded" &&
      (await booking(homeHoldId)).payment_status === "refunded",
  );

  const duplicateRefund = await refundOf(first.payment_id);
  check(
    "a refund the provider turns down is left for an admin",
    outcome(
      await event(secretKey, {
        p_type: "refund.failed",
        p_refund_id: duplicateRefund.id,
      }),
    ) === "refund_failed" &&
      (await refundOf(first.payment_id)).status === "failed",
  );

  section("Reconciling and schedules (PAY-02)");

  const quietId = idOf(await book(patient));
  const quiet = await checkout(quietId);
  await db.query(
    `update public.payments set expires_at = now() - interval '11 minutes' where id = $1`,
    [quiet.id],
  );
  denied(
    "a patient can't claim payments to check",
    await rpc(patient, "claim_payments_to_reconcile"),
  );
  const toCheck = (await rpc(secretKey, "claim_payments_to_reconcile")).data;
  check(
    "an attempt long past expiry is checked with the provider",
    toCheck.some(
      (row) => row.payment_id === quiet.id && row.provider_ref === quiet.ref,
    ),
  );
  check(
    "once",
    !(await rpc(secretKey, "claim_payments_to_reconcile")).data.some(
      (row) => row.payment_id === quiet.id,
    ),
  );

  const { rows: jobs } = await db.query(
    `select jobname, schedule, command from cron.job
     where jobname in ('lab-payment-holds', 'payments') order by jobname`,
  );
  check(
    "holds are released every minute and payments run every 5",
    jobs.map((job) => `${job.jobname}:${job.schedule}`).join() ===
      "lab-payment-holds:* * * * *,payments:*/5 * * * *",
  );
  await db.query(`delete from vault.decrypted_secrets`);
  await db.query(
    `insert into vault.decrypted_secrets values
       ('reminders_site_url', 'https://medease.example/'),
       ('reminders_cron_secret', 'test-cron-value')`,
  );
  await db.query(jobs[1].command);
  const request = (
    await db.query(
      `select * from net.requests where url like '%/api/cron/payments'`,
    )
  ).rows[0];
  check(
    "the payments job calls its route with the cron secret",
    request?.url === "https://medease.example/api/cron/payments" &&
      request.headers.Authorization === "Bearer test-cron-value",
  );
  await db.query(`delete from vault.decrypted_secrets`);
  denied(
    "a user can't release holds",
    await rpc(patient, "expire_lab_payment_holds", {}, "private"),
  );
}

async function testSchemaRules() {
  section("Rules for the whole schema (SEC-01)");

  const { rows: tables } = await db.query(`
    select c.relname as name, c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  `);
  const unprotected = tables.filter((table) => !table.rls).map((t) => t.name);
  check(
    "every table has row level security on",
    unprotected.length === 0,
    unprotected.join(", "),
  );

  const { rows: functions } = await db.query(`
    select
      p.proname as name,
      p.prosecdef as definer,
      p.proconfig as config,
      has_function_privilege('anon', p.oid, 'execute') as guest,
      pg_get_function_result(p.oid) = 'trigger' as is_trigger
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prokind = 'f'
  `);

  const loose = functions
    .filter(
      (fn) =>
        fn.definer &&
        !fn.config?.some((setting) => setting.startsWith("search_path=")),
    )
    .map((fn) => fn.name);
  check(
    "every SECURITY DEFINER function pins its search_path",
    loose.length === 0,
    loose.join(", "),
  );

  // Guests browse doctors and see consent versions; everything else needs an
  // account. has_confirmed_email is read by the public directory view.
  const guestAllowed = new Set([
    "get_doctor_slots",
    "has_confirmed_email",
    ...globalGuestFunctions,
  ]);
  const exposed = functions
    .filter((fn) => fn.guest && !fn.is_trigger && !guestAllowed.has(fn.name))
    .map((fn) => fn.name);
  check(
    "guests can call only the public functions",
    exposed.length === 0,
    exposed.join(", "),
  );

  const guestTables = new Set([
    "doctor_availability",
    "doctor_directory",
    "lab_directory",
    "lab_test_types",
    "lab_test_offers",
    "lab_test_catalog",
    "lab_package_offers",
    "lab_collection_areas",
    "lab_directory_branches",
    "lab_directory_branch_hours",
    "lab_directory_accreditations",
    ...globalGuestTables,
  ]);
  const { rows: readable } = await db.query(`
    select c.relname as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v')
      and has_table_privilege('anon', c.oid, 'select')
  `);
  const leaked = readable
    .map((table) => table.name)
    .filter((name) => !guestTables.has(name));
  check(
    "guests can read only public tables",
    leaked.length === 0,
    leaked.join(", "),
  );

  // Views count as well: a simple one passes a write to the table behind it,
  // and as its owner, so row level security never sees it.
  const { rows: writable } = await db.query(`
    select r.role, c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) r (role)
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
      and (has_table_privilege(r.role, c.oid, 'delete')
        or has_table_privilege(r.role, c.oid, 'truncate')
        or has_any_column_privilege(r.role, c.oid, 'insert')
        or has_any_column_privilege(r.role, c.oid, 'update'))
  `);
  const writes = writable.map(({ role, name }) => `${role} ${name}`);
  check(
    "the only direct write is a doctor's own profile",
    writes.join(", ") === "authenticated doctor_profiles",
    writes.join(", "),
  );
  const { rows: columns } = await db.query(`
    select a.attname as name
    from pg_attribute a
    where a.attrelid = 'public.doctor_profiles'::regclass
      and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('authenticated', a.attrelid, a.attnum, 'update')
    order by a.attname
  `);
  check(
    "and only its unverified fields",
    columns.map(({ name }) => name).join(" ") ===
      "age bio city clinic_address experience_years first_name gender last_name phone specialization",
    columns.map(({ name }) => name).join(" "),
  );

  const doctor = await createDoctor();
  const lab = await createLab({ status: "approved" });
  const signedIn = await createPatient();
  for (const [who, caller] of [
    ["a guest", null],
    ["a patient", signedIn],
    ["a doctor", doctor],
  ]) {
    denied(
      `${who} can't change a doctor through the directory`,
      await as(
        caller,
        `update public.doctor_directory set consultation_fee = 1 where id = $1`,
        [doctor.id],
      ),
    );
    denied(
      `${who} can't delete a doctor through the directory`,
      await as(caller, `delete from public.doctor_directory where id = $1`, [
        doctor.id,
      ]),
    );
    denied(
      `${who} can't delete a lab through the directory`,
      await as(caller, `delete from public.lab_directory where id = $1`, [
        lab.id,
      ]),
    );
  }

  await db.exec(`
    create table public.sql_test_new (id int);
    create view public.sql_test_new_view as select id from public.sql_test_new;
  `);
  const { rows: fresh } = await db.query(`
    select c.relname from pg_class c, (values ('anon'), ('authenticated')) r (role)
    where c.relname in ('sql_test_new', 'sql_test_new_view')
      and has_table_privilege(r.role, c.oid, 'select, insert, update, delete')
  `);
  check("a new table or view starts closed", fresh.length === 0);
  await db.exec(`
    drop view public.sql_test_new_view;
    drop table public.sql_test_new;
  `);
}

async function testLabStaff({ patient }) {
  section("Lab staff accounts (LAB-07)");

  const server = { role: "service_role" };
  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  const passwordOnly = { ...lab, aal: "aal1" };
  const inCaller = (result) => ({ ...result, fn: "lab_caller" });
  // A brand new account, as the invite action creates it.
  const newAccount = () => createUser("lab", { confirmed: false });
  const add = (caller, userId, role) =>
    rpc(caller, "add_lab_staff", { p_user_id: userId, p_role: role });
  const setRole = (caller, userId, role) =>
    rpc(caller, "set_lab_staff_role", { p_user_id: userId, p_role: role });
  const remove = (caller, userId) =>
    rpc(caller, "remove_lab_staff", { p_user_id: userId });
  const accept = (caller, userId) =>
    rpc(caller, "accept_lab_invite", { p_user_id: userId });
  const memberRow = async (userId) =>
    (
      await db.query(`select * from public.lab_members where user_id = $1`, [
        userId,
      ])
    ).rows[0];
  const labOf = async (caller) =>
    (await as(caller, `select private.current_lab_id() as id`)).data?.[0]?.id;
  const can = async (caller, permission) =>
    (await as(caller, `select private.lab_can($1) as ok`, [permission]))
      .data?.[0]?.ok;
  const saveTest = (caller) =>
    rpc(caller, "save_lab_test", {
      p_test_type_id: "cbc",
      p_price: 1000,
      p_turnaround_hours: 24,
      p_home_collection: false,
    });
  const moveTo = (caller, status) =>
    rpc(caller, "move_lab_booking", {
      p_booking_id: randomUUID(),
      p_from_status: "booked",
      p_to_status: status,
    });
  async function activeStaff(role) {
    const user = await newAccount();
    succeeded(`the admin invites a ${role}`, await add(lab, user.id, role));
    succeeded("the invitation is accepted", await accept(server, user.id));
    return user;
  }

  const owner = await memberRow(lab.id);
  check(
    "the account that registered the lab is its admin",
    owner?.role === "admin" && owner.status === "active",
  );
  check("the admin's lab is their own", (await labOf(lab)) === lab.id);

  section("Inviting (LAB-07)");
  const invited = await newAccount();
  refused(
    "a patient can't invite",
    await add(patient, invited.id, "collector"),
    "not_lab",
  );
  denied("a guest can't invite", await add(null, invited.id, "collector"));
  refused(
    "an admin without two-factor can't",
    await add(passwordOnly, invited.id, "collector"),
    "second_factor_required",
  );
  refused(
    "nobody is invited as a second admin",
    await add(lab, invited.id, "admin"),
    "invalid_role",
  );
  refused(
    "an account in use can't be claimed",
    await add(lab, otherLab.id, "collector"),
    "invalid_user",
  );
  refused(
    "a patient's account can't be claimed",
    await add(lab, patient.id, "collector"),
    "invalid_user",
  );
  const stale = await newAccount();
  await db.query(
    `update auth.users set created_at = now() - interval '11 minutes' where id = $1`,
    [stale.id],
  );
  refused(
    "an account made earlier can't be claimed",
    await add(lab, stale.id, "collector"),
    "invalid_user",
  );
  succeeded(
    "the admin invites someone",
    await add(lab, invited.id, "collector"),
  );
  const invitedRow = await memberRow(invited.id);
  check(
    "they wait as invited, filed under the lab",
    invitedRow?.status === "invited" &&
      invitedRow.lab_id === lab.id &&
      invitedRow.invited_by === lab.id,
  );
  refused(
    "the same account can't be added twice",
    await add(otherLab, invited.id, "collector"),
    "invalid_user",
  );
  refused(
    "an invited person can't act for the lab yet",
    inCaller(await moveTo(invited, "sample_collected")),
    "not_lab",
  );
  check("an invited person has no lab yet", (await labOf(invited)) === null);
  denied(
    "nobody writes members directly",
    await as(
      lab,
      `insert into public.lab_members (user_id, lab_id, role, status) values ($1, $2, 'collector', 'active')`,
      [(await newAccount()).id, lab.id],
    ),
  );

  denied(
    "a lab can't accept an invitation itself",
    await accept(invited, invited.id),
  );
  succeeded(
    "the invitation link activates them",
    await accept(server, invited.id),
  );
  refused(
    "an invitation is accepted once",
    await accept(server, invited.id),
    "invite_not_found",
  );
  check(
    "once accepted they belong to the lab",
    (await labOf(invited)) === lab.id &&
      (await memberRow(invited.id)).activated_at !== null,
  );

  const crowded = await createLab({ status: "approved" });
  await db.query(
    `with people as (
       insert into auth.users (email, raw_app_meta_data)
       select gen_random_uuid() || '@example.invalid', '{"role":"lab"}'
       from generate_series(1, 50)
       returning id
     )
     insert into public.lab_members (user_id, lab_id, role, status, activated_at)
     select id, $1, 'collector', 'active', now() from people`,
    [crowded.id],
  );
  refused(
    "a lab holds 50 people besides the admin",
    await add(crowded, (await newAccount()).id, "collector"),
    "staff_limit",
  );

  section("What each role can do (LAB-07)");
  const collector = invited;
  const frontDesk = await activeStaff("front_desk");
  const pathologist = await activeStaff("pathologist");

  refused(
    "a collector can't change the catalog",
    inCaller(await saveTest(collector)),
    "not_permitted",
  );
  refused(
    "a collector can't cancel a booking",
    await moveTo(collector, "cancelled"),
    "not_permitted",
  );
  refused(
    "a collector gets as far as finding the booking to collect",
    await moveTo(collector, "sample_collected"),
    "booking_not_found",
  );
  refused(
    "a front desk can cancel (no such booking here)",
    await moveTo(frontDesk, "cancelled"),
    "booking_not_found",
  );
  refused(
    "a front desk can't move a sample into processing",
    await moveTo(frontDesk, "processing"),
    "not_permitted",
  );
  refused(
    "a pathologist can move one into processing (no such booking here)",
    await moveTo(pathologist, "processing"),
    "booking_not_found",
  );
  refused(
    "a pathologist can't cancel",
    await moveTo(pathologist, "cancelled"),
    "not_permitted",
  );
  refused(
    "a collector can't publish a report",
    await rpc(collector, "publish_lab_report", {
      p_booking_id: randomUUID(),
      p_path: "x.pdf",
    }),
    "not_permitted",
  );
  refused(
    "a pathologist can publish (no such booking here)",
    await rpc(pathologist, "publish_lab_report", {
      p_booking_id: randomUUID(),
      p_path: "x.pdf",
    }),
    "booking_not_found",
  );
  check(
    "front desk and pathologists open reports, collectors don't",
    (await can(frontDesk, "reports.view")) === true &&
      (await can(pathologist, "reports.view")) === true &&
      (await can(collector, "reports.view")) === false,
  );
  check(
    "only the admin manages staff",
    (await can(lab, "staff")) === true &&
      (await can(frontDesk, "staff")) === false,
  );
  check(
    "an unknown role or permission allows nothing",
    (
      await db.query(
        `select private.lab_role_can('nobody', 'bookings.view')
           or private.lab_role_can('admin', null) as ok`,
      )
    ).rows[0].ok === false,
  );
  refused(
    "staff can't list the lab's people",
    inCaller(await rpc(frontDesk, "get_lab_staff")),
    "not_permitted",
  );

  const readsProfile = async (caller) =>
    (
      await as(caller, `select id from public.lab_profiles where id = $1`, [
        lab.id,
      ])
    ).data?.length === 1;
  const membership = async (caller) =>
    (await rpc(caller, "get_lab_membership")).data?.[0];
  check(
    "staff don't read the lab's profile row (licence, review note)",
    !(await readsProfile(frontDesk)) && (await readsProfile(lab)),
  );
  const deskMembership = await membership(frontDesk);
  check(
    "staff get their lab's name and their role from their membership",
    deskMembership?.lab_id === lab.id &&
      deskMembership.role === "front_desk" &&
      deskMembership.status === "active" &&
      typeof deskMembership.lab_name === "string",
  );
  check(
    "someone with no lab has no membership",
    (await membership(patient)) === undefined,
  );

  await db.query(
    `select private.notify_lab($1, 'lab_booking_new', '/lab/bookings')`,
    [lab.id],
  );
  const noticesFor = async (userId) =>
    Number(
      (
        await db.query(
          `select count(*) from public.notifications where user_id = $1 and kind = 'lab_booking_new'`,
          [userId],
        )
      ).rows[0].count,
    );
  check(
    "booking notices reach the admin, front desk and collectors only",
    (await noticesFor(lab.id)) === 1 &&
      (await noticesFor(frontDesk.id)) === 1 &&
      (await noticesFor(collector.id)) === 1 &&
      (await noticesFor(pathologist.id)) === 0,
  );

  const staffList = (await rpc(lab, "get_lab_staff")).data ?? [];
  check(
    "the admin lists the lab's people, admin first",
    staffList.length === 4 &&
      staffList[0].user_id === lab.id &&
      staffList.every((row) => row.status === "active"),
  );

  section("Changing roles and removing (LAB-07)");
  refused(
    "staff can't change roles",
    inCaller(await setRole(frontDesk, collector.id, "pathologist")),
    "not_permitted",
  );
  refused(
    "an admin without two-factor can't",
    await setRole(passwordOnly, collector.id, "pathologist"),
    "second_factor_required",
  );
  refused(
    "nobody is made admin",
    await setRole(lab, collector.id, "admin"),
    "invalid_role",
  );
  refused(
    "the admin's own role is fixed",
    await setRole(lab, lab.id, "collector"),
    "member_not_found",
  );
  refused(
    "another lab's people are out of reach",
    await setRole(otherLab, collector.id, "pathologist"),
    "member_not_found",
  );
  succeeded(
    "the admin makes the collector a pathologist",
    await setRole(lab, collector.id, "pathologist"),
  );
  check(
    "the new role applies straight away",
    (await can(collector, "reports.view")) === true,
  );

  refused(
    "an admin without two-factor can't remove anyone",
    await remove(passwordOnly, frontDesk.id),
    "second_factor_required",
  );
  refused(
    "the admin can't be removed",
    await remove(lab, lab.id),
    "member_not_found",
  );
  refused(
    "another lab can't remove them",
    await remove(otherLab, frontDesk.id),
    "member_not_found",
  );
  await db.query(
    `insert into public.auth_tokens (user_id, purpose, token_hash, expires_at)
     values ($1, 'lab_invite', $2, now() + interval '7 days')`,
    [frontDesk.id, randomUUID()],
  );
  const removed = await remove(lab, frontDesk.id);
  check(
    "removing returns how far they had got",
    removed.data?.[0]?.remove_lab_staff === "active",
    removed.error?.message ?? "",
  );
  const removedRow = await memberRow(frontDesk.id);
  check(
    "the row stays, marked removed with who and when",
    removedRow.status === "removed" &&
      removedRow.removed_by === lab.id &&
      removedRow.removed_at !== null,
  );
  check(
    "their unused links stop working",
    Number(
      (
        await db.query(
          `select count(*) from public.auth_tokens where user_id = $1 and used_at is null`,
          [frontDesk.id],
        )
      ).rows[0].count,
    ) === 0,
  );
  check("access ends at once", (await labOf(frontDesk)) === null);
  check(
    "their membership shows removed",
    (await membership(frontDesk))?.status === "removed",
  );
  refused(
    "they can't act for the lab",
    await moveTo(frontDesk, "cancelled"),
    "not_lab",
  );
  refused(
    "nobody is removed twice",
    await remove(lab, frontDesk.id),
    "member_not_found",
  );

  const pending = await newAccount();
  succeeded("another invitation", await add(lab, pending.id, "collector"));
  const withdrawn = await remove(lab, pending.id);
  check(
    "withdrawing an invitation says it was unused",
    withdrawn.data?.[0]?.remove_lab_staff === "invited",
  );
  refused(
    "a withdrawn invitation can't be accepted",
    await accept(server, pending.id),
    "invite_not_found",
  );

  section("Inviting someone back (LAB-07)");
  const restore = (caller, email, role) =>
    rpc(caller, "restore_lab_staff", { p_email: email, p_role: role });
  const restoredId = (result) => result.data?.[0]?.restore_lab_staff ?? null;
  // They had signed in before they were removed.
  await db.query(
    `update auth.users set last_sign_in_at = now(), email = lower(email) where id = $1`,
    [frontDesk.id],
  );
  const deskEmail = (
    await db.query(`select email from auth.users where id = $1`, [frontDesk.id])
  ).rows[0].email;
  refused(
    "staff can't invite anyone back",
    inCaller(await restore(collector, deskEmail, "front_desk")),
    "not_permitted",
  );
  refused(
    "an admin without two-factor can't",
    await restore(passwordOnly, deskEmail, "front_desk"),
    "second_factor_required",
  );
  refused(
    "nobody comes back as admin",
    await restore(lab, deskEmail, "admin"),
    "invalid_role",
  );
  const elsewhere = await restore(otherLab, deskEmail, "front_desk");
  check(
    "another lab can't take over someone this lab removed",
    !elsewhere.error && restoredId(elsewhere) === null,
  );
  const stranger = await restore(
    lab,
    `nobody-${randomUUID()}@example.invalid`,
    "collector",
  );
  check(
    "an email that isn't a removed member gives nothing",
    !stranger.error && restoredId(stranger) === null,
  );
  const activeEmail = (
    await db.query(`select email from auth.users where id = $1`, [collector.id])
  ).rows[0].email;
  check(
    "a current member isn't reopened",
    restoredId(await restore(lab, activeEmail, "front_desk")) === null,
  );
  const back = await restore(lab, `  ${deskEmail.toUpperCase()} `, "collector");
  check(
    "the admin invites a removed person back by email, in any case",
    restoredId(back) === frontDesk.id,
    back.error?.message ?? "",
  );
  const backRow = await memberRow(frontDesk.id);
  check(
    "their row is an invitation again, with the new role",
    backRow.status === "invited" &&
      backRow.role === "collector" &&
      backRow.removed_at === null &&
      backRow.activated_at === null,
  );
  check(
    "they have no access until they accept",
    (await labOf(frontDesk)) === null,
  );
  const withdrawnAgain = await remove(lab, frontDesk.id);
  check(
    "withdrawing it keeps the used account (banned, not deleted)",
    withdrawnAgain.data?.[0]?.remove_lab_staff === "active",
  );
  succeeded(
    "and they can be invited back again",
    await restore(lab, deskEmail, "collector"),
  );
  succeeded("and accept", await accept(server, frontDesk.id));
  check("access returns", (await labOf(frontDesk)) === lab.id);

  const crowdedLeaver = await createUser("lab");
  await db.query(
    `insert into public.lab_members (user_id, lab_id, role, status, activated_at, removed_at)
     values ($1, $2, 'collector', 'removed', now(), now())`,
    [crowdedLeaver.id, crowded.id],
  );
  refused(
    "a full lab can't invite anyone back",
    await restore(crowded, crowdedLeaver.email, "collector"),
    "staff_limit",
  );
}

// QA-02 asks for every `raise exception` path. Read the functions as they stand
// after all migrations, and fail on any refusal no test above produced.
async function testLabCollectors({ patient }) {
  section("Assigning a collector (LAB-06)");

  const server = { role: "service_role" };
  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  async function staffOf(labUser, role) {
    const user = await createUser("lab", { confirmed: false });
    succeeded(
      `the admin adds a ${role}`,
      await rpc(labUser, "add_lab_staff", { p_user_id: user.id, p_role: role }),
    );
    succeeded(
      "they accept",
      await rpc(server, "accept_lab_invite", { p_user_id: user.id }),
    );
    return user;
  }
  const collector = await staffOf(lab, "collector");
  const secondCollector = await staffOf(lab, "collector");
  const frontDesk = await staffOf(lab, "front_desk");
  const pathologist = await staffOf(lab, "pathologist");
  const otherCollector = await staffOf(otherLab, "collector");
  const deskPasswordOnly = { ...frontDesk, aal: "aal1" };

  const selfId = (
    await db.query(
      `select id from public.care_recipients
       where account_id = $1 and relation = 'self'`,
      [patient.id],
    )
  ).rows[0].id;
  // A confirmed booking for today, written as the database owner.
  const visit = async (labUser, collection = "home", status = "booked") =>
    (
      await db.query(
        `insert into public.lab_bookings (
           request_id, patient_id, care_recipient_id, lab_id, status, collection,
           visit_date, slot_starts_at, slot_ends_at, lab_name, lab_address,
           lab_phone, patient_name, care_recipient_name, care_recipient_relation,
           street_address, area, city, contact_phone, subtotal, total, confirmed_at
         ) values (
           gen_random_uuid(), $1, $2, $3, $4, $5,
           (now() at time zone 'Asia/Karachi')::date,
           case when $5 = 'home' then now() + interval '1 hour' end,
           case when $5 = 'home' then now() + interval '2 hours' end,
           'Sql Lab', 'Lahore', '+923000000000', 'Sql Patient', 'Sql Patient',
           'self',
           case when $5 = 'home' then 'House 1' end,
           case when $5 = 'home' then 'Model Town' end,
           case when $5 = 'home' then 'Lahore' end,
           case when $5 = 'home' then '+923001234567' end,
           1000, 1000, now()
         ) returning id`,
        [patient.id, selfId, labUser.id, status, collection],
      )
    ).rows[0].id;
  const homeId = await visit(lab);
  const labVisitId = await visit(lab, "lab");
  const collectedId = await visit(lab, "home", "sample_collected");
  const otherLabHomeId = await visit(otherLab);

  const assign = (caller, bookingId, collectorId) =>
    rpc(caller, "assign_lab_collector", {
      p_booking_id: bookingId,
      p_collector_id: collectorId,
    });
  const inCaller = (result) => ({ ...result, fn: "lab_caller" });
  const assignment = async (bookingId) =>
    (
      await db.query(
        `select * from public.lab_booking_assignments where booking_id = $1`,
        [bookingId],
      )
    ).rows[0];
  const notices = async (userId, kind) =>
    Number(
      (
        await db.query(
          `select count(*) from public.notifications where user_id = $1 and kind = $2`,
          [userId, kind],
        )
      ).rows[0].count,
    );
  const sees = async (caller, bookingId) =>
    (
      await as(caller, `select id from public.lab_bookings where id = $1`, [
        bookingId,
      ])
    ).data?.length === 1;

  check(
    "a new home visit is told to the people who arrange visits, a lab visit to collectors too",
    (await notices(collector.id, "lab_booking_new")) === 1 &&
      (await notices(frontDesk.id, "lab_booking_new")) === 2 &&
      (await notices(pathologist.id, "lab_booking_new")) === 0,
  );
  const mismatched = await db
    .query(
      `insert into public.lab_booking_assignments (booking_id, lab_id, patient_id, collector_id)
       values ($1, $2, $3, $4)`,
      [otherLabHomeId, lab.id, patient.id, collector.id],
    )
    .then(
      () => false,
      (error) => error.code === "23503",
    );
  check("an assignment can't name a booking from another lab", mismatched);
  const crossLab = await db
    .query(
      `insert into public.lab_booking_assignments (booking_id, lab_id, patient_id, collector_id)
       values ($1, $2, $3, $4)`,
      [otherLabHomeId, otherLab.id, patient.id, collector.id],
    )
    .then(
      () => false,
      (error) => error.code === "23503",
    );
  check("or a collector from another lab", crossLab);

  const people = (await rpc(frontDesk, "get_lab_collectors")).data ?? [];
  check(
    "the front desk lists who can take samples, collectors first",
    people.length === 4 &&
      people[0].role === "collector" &&
      people[1].role === "collector" &&
      people.some((row) => row.user_id === lab.id) &&
      people.some((row) => row.user_id === frontDesk.id) &&
      !people.some((row) => row.user_id === pathologist.id),
  );
  refused(
    "a collector can't list them",
    inCaller(await rpc(collector, "get_lab_collectors")),
    "not_permitted",
  );

  refused(
    "a patient can't assign",
    inCaller(await assign(patient, homeId, collector.id)),
    "not_lab",
  );
  denied("a guest can't assign", await assign(null, homeId, collector.id));
  refused(
    "a collector can't assign",
    inCaller(await assign(collector, homeId, collector.id)),
    "not_permitted",
  );
  refused(
    "a pathologist can't assign",
    inCaller(await assign(pathologist, homeId, collector.id)),
    "not_permitted",
  );
  refused(
    "the front desk needs two-factor",
    await assign(deskPasswordOnly, homeId, collector.id),
    "second_factor_required",
  );
  refused(
    "an unknown booking isn't found",
    await assign(frontDesk, randomUUID(), collector.id),
    "booking_not_found",
  );
  refused(
    "another lab's booking isn't found",
    await assign(frontDesk, otherLabHomeId, collector.id),
    "booking_not_found",
  );
  refused(
    "a lab visit has no collector to assign",
    await assign(frontDesk, labVisitId, collector.id),
    "not_home_collection",
  );
  refused(
    "a visit already made can't be assigned",
    await assign(frontDesk, collectedId, collector.id),
    "not_assignable",
  );
  refused(
    "a pathologist can't be sent on a visit",
    await assign(frontDesk, homeId, pathologist.id),
    "invalid_collector",
  );
  refused(
    "another lab's collector can't be sent",
    await assign(frontDesk, homeId, otherCollector.id),
    "invalid_collector",
  );
  denied(
    "nobody writes assignments directly",
    await as(
      lab,
      `insert into public.lab_booking_assignments (booking_id, lab_id, collector_id)
       values ($1, $2, $3)`,
      [homeId, lab.id, collector.id],
    ),
  );

  succeeded(
    "the front desk assigns a collector",
    await assign(frontDesk, homeId, collector.id),
  );
  const given = await assignment(homeId);
  check(
    "the assignment records who gave it",
    given?.collector_id === collector.id && given.assigned_by === frontDesk.id,
  );
  check(
    "the collector is told",
    (await notices(collector.id, "lab_booking_assigned")) === 1,
  );
  succeeded(
    "assigning the same person again changes nothing",
    await assign(frontDesk, homeId, collector.id),
  );
  check(
    "and tells nobody twice",
    (await notices(collector.id, "lab_booking_assigned")) === 1,
  );
  succeeded(
    "the admin can assign themselves",
    await assign(lab, homeId, lab.id),
  );
  check(
    "the collector is told the visit left their list",
    (await notices(collector.id, "lab_booking_unassigned")) === 1 &&
      (await notices(lab.id, "lab_booking_assigned")) === 0,
  );
  succeeded(
    "the front desk gives it back to the collector",
    await assign(frontDesk, homeId, collector.id),
  );
  const today = (
    await db.query(
      `select (now() at time zone 'Asia/Karachi')::date::text as day`,
    )
  ).rows[0].day;
  const loadOf = async (userId, days) =>
    (await rpc(frontDesk, "get_lab_collectors", { p_days: days })).data?.find(
      (row) => row.user_id === userId,
    )?.visits;
  check(
    "the list counts each person's visits still to make on the days asked",
    (await loadOf(collector.id, [today]))?.[today] === 1 &&
      Object.keys((await loadOf(secondCollector.id, [today])) ?? { x: 1 })
        .length === 0 &&
      Object.keys((await loadOf(collector.id, [])) ?? { x: 1 }).length === 0,
  );
  refused(
    "a list asks for a page's days, not hundreds",
    await rpc(frontDesk, "get_lab_collectors", {
      p_days: Array.from({ length: 201 }, (_, index) =>
        new Date(Date.UTC(2026, 0, 1) + index * DAY).toISOString().slice(0, 10),
      ),
    }),
    "too_many_days",
  );

  section("What collectors see (LAB-06)");
  check(
    "a collector sees their own home visit and lab visits",
    (await sees(collector, homeId)) && (await sees(collector, labVisitId)),
  );
  check(
    "another collector doesn't see that home visit",
    !(await sees(secondCollector, homeId)) &&
      (await sees(secondCollector, labVisitId)),
  );
  check(
    "nobody's home visit is hidden from collectors until assigned",
    !(await sees(collector, collectedId)),
  );
  check(
    "the front desk and pathologists see every booking",
    (await sees(frontDesk, collectedId)) && (await sees(pathologist, homeId)),
  );
  const eventsSeen = async (caller) =>
    (
      await as(
        caller,
        `select id from public.lab_booking_events where booking_id = $1`,
        [homeId],
      )
    ).data?.length ?? 0;
  check(
    "a booking's history follows the booking",
    (await eventsSeen(collector)) > 0 &&
      (await eventsSeen(secondCollector)) === 0,
  );
  const assignmentsSeen = async (caller) =>
    (await as(caller, `select booking_id from public.lab_booking_assignments`))
      .data?.length ?? 0;
  check(
    "collectors read their own assignments, the front desk all, patients none",
    (await assignmentsSeen(collector)) === 1 &&
      (await assignmentsSeen(secondCollector)) === 0 &&
      (await assignmentsSeen(frontDesk)) === 1 &&
      (await assignmentsSeen(patient)) === 0,
  );
  const move = (caller, bookingId, toStatus, fields = {}) =>
    rpc(caller, "move_lab_booking", {
      p_booking_id: bookingId,
      p_from_status: "booked",
      p_to_status: toStatus,
      ...fields,
    });
  refused(
    "another collector can't collect it",
    await move(secondCollector, homeId, "sample_collected"),
    "booking_not_found",
  );
  succeeded(
    "a collector collects a lab visit",
    await move(secondCollector, labVisitId, "sample_collected"),
  );

  section("Keeping assignments true (LAB-06)");
  await db.query(
    `update public.lab_bookings
     set slot_starts_at = slot_starts_at + interval '1 day',
         slot_ends_at = slot_ends_at + interval '1 day',
         visit_date = visit_date + 1
     where id = $1`,
    [homeId],
  );
  check(
    "a new window sends the visit back to be assigned",
    (await assignment(homeId)) === undefined &&
      (await notices(collector.id, "lab_booking_unassigned")) === 2,
  );

  const cancelledId = await visit(lab);
  succeeded(
    "assigned again",
    await assign(frontDesk, cancelledId, collector.id),
  );
  succeeded(
    "the front desk cancels it",
    await move(frontDesk, cancelledId, "cancelled", {
      p_reason: "other",
      p_note: "Patient unreachable",
    }),
  );
  check(
    "the collector hears it was cancelled, and it stays on record",
    (await notices(collector.id, "lab_booking_cancelled")) === 1 &&
      (await assignment(cancelledId))?.collector_id === collector.id,
  );
  refused(
    "a cancelled visit can't be assigned",
    await assign(frontDesk, cancelledId, secondCollector.id),
    "not_assignable",
  );

  const deskVisitId = await visit(lab);
  succeeded(
    "the front desk sends themselves",
    await assign(frontDesk, deskVisitId, frontDesk.id),
  );
  succeeded(
    "the admin cancels that visit",
    await move(lab, deskVisitId, "cancelled", {
      p_reason: "other",
      p_note: "Lab closed",
    }),
  );
  check(
    "the front desk sent on it hears it was cancelled",
    (await notices(frontDesk.id, "lab_booking_cancelled")) === 1,
  );

  const redoId = await visit(lab);
  succeeded(
    "a visit for the collector",
    await assign(frontDesk, redoId, collector.id),
  );
  succeeded(
    "they collect it",
    await move(collector, redoId, "sample_collected"),
  );
  const deskRedoNotices = await notices(
    frontDesk.id,
    "lab_booking_recollection_needed",
  );
  succeeded(
    "the pathologist asks for a new sample",
    await move(pathologist, redoId, "recollection_needed", {
      p_from_status: "sample_collected",
      p_reason: "sample_haemolysed",
    }),
  );
  check(
    "the collector and the people who arrange visits are told",
    (await notices(collector.id, "lab_booking_recollection_needed")) === 1 &&
      (await notices(frontDesk.id, "lab_booking_recollection_needed")) ===
        deskRedoNotices + 1,
  );
  check(
    "it stays with the collector, to collect again",
    (await assignment(redoId))?.collector_id === collector.id &&
      (await sees(collector, redoId)),
  );

  const doneId = await visit(lab);
  const openId = await visit(lab);
  succeeded(
    "a visit for the second collector",
    await assign(frontDesk, doneId, secondCollector.id),
  );
  succeeded("and another", await assign(frontDesk, openId, secondCollector.id));
  succeeded(
    "they collect the first",
    await move(secondCollector, doneId, "sample_collected"),
  );
  succeeded(
    "the admin removes them",
    await rpc(lab, "remove_lab_staff", { p_user_id: secondCollector.id }),
  );
  check(
    "their open visit goes back; the one they made keeps their name",
    (await assignment(openId)) === undefined &&
      (await assignment(doneId))?.collector_id === secondCollector.id,
  );
  refused(
    "someone removed can't be assigned",
    await assign(frontDesk, openId, secondCollector.id),
    "invalid_collector",
  );

  succeeded(
    "a visit for the collector",
    await assign(frontDesk, openId, collector.id),
  );
  succeeded(
    "the collector becomes a pathologist",
    await rpc(lab, "set_lab_staff_role", {
      p_user_id: collector.id,
      p_role: "pathologist",
    }),
  );
  check(
    "a role that can't take samples gives the visit back",
    (await assignment(openId)) === undefined,
  );
  succeeded(
    "the front desk can send themselves",
    await assign(frontDesk, openId, frontDesk.id),
  );
  succeeded(
    "and take the assignment back",
    await assign(frontDesk, openId, null),
  );
  check("it's unassigned", (await assignment(openId)) === undefined);
}

async function testSupportTickets({ patient }) {
  section("Contact form tickets (SUP-02)");

  const service = { role: "service_role" };
  const guest = { role: "anon" };
  const email = `${randomUUID()}@example.invalid`;
  const send = (overrides = {}, caller = service) =>
    rpc(caller, "create_support_ticket", {
      p_name: "  Ali Raza ",
      p_email: ` ${email.toUpperCase()} `,
      p_subject: "A question",
      p_message: "How do I change my phone number?",
      ...overrides,
    });
  const tickets = async () =>
    (
      await db.query(
        `select * from public.support_tickets where email = $1 order by created_at`,
        [email],
      )
    ).rows;

  const created = await send();
  succeeded("the secret key creates a ticket", created);
  const reference = created.rows?.[0]?.create_support_ticket;
  check("it returns a reference", /^SUP-[0-9A-Z]{8}$/.test(reference ?? ""));
  const [row] = await tickets();
  check(
    "name and address are trimmed, the address lowercased",
    row?.name === "Ali Raza" && row.email === email,
  );
  check("a new ticket is open", row?.status === "open");
  check(
    "a second ticket gets another reference",
    (await send()).rows?.[0]?.create_support_ticket !== reference,
  );

  denied("a guest can't create one", await send({}, guest));
  denied("a patient can't create one", await send({}, patient));
  denied(
    "a patient can't read tickets",
    await as(patient, `select * from public.support_tickets`),
  );
  denied(
    "a guest can't read tickets",
    await as(guest, `select * from public.support_tickets`),
  );

  refused(
    "a blank name is refused",
    await send({ p_name: "   " }),
    "invalid_name",
  );
  refused(
    "a name over 100 characters is refused",
    await send({ p_name: "a".repeat(101) }),
    "invalid_name",
  );
  refused(
    "an address without @ is refused",
    await send({ p_email: "nobody" }),
    "invalid_email",
  );
  refused(
    "an address with a space is refused",
    await send({ p_email: "a b@example.com" }),
    "invalid_email",
  );
  refused(
    "a blank subject is refused",
    await send({ p_subject: " " }),
    "invalid_subject",
  );
  refused(
    "a subject over 150 characters is refused",
    await send({ p_subject: "s".repeat(151) }),
    "invalid_subject",
  );
  refused(
    "a message under 10 characters is refused",
    await send({ p_message: "hi" }),
    "invalid_message",
  );
  refused(
    "a message over 4000 characters is refused",
    await send({ p_message: "m".repeat(4001) }),
    "invalid_message",
  );
  check("a refused message leaves no ticket", (await tickets()).length === 2);

  for (let sent = 2; sent < 5; sent++)
    succeeded(`ticket ${sent + 1} of 5 is accepted`, await send());
  refused(
    "a sixth ticket in a day from one address is refused",
    await send(),
    "too_many_tickets",
  );
  succeeded(
    "another address is unaffected",
    await send({ p_email: `other-${email}` }),
  );
  await db.query(
    `update public.support_tickets set created_at = now() - interval '2 days' where email = $1`,
    [email],
  );
  succeeded("the cap counts the last day only", await send());

  // Retention -------------------------------------------------------------------
  await db.query(
    `update public.support_tickets set created_at = now() - interval '13 months' where email = $1 and reference = $2`,
    [email, reference],
  );
  denied(
    "a user can't run the purge",
    await rpc(patient, "purge_support_tickets", {}, "private"),
  );
  const purged = await db.query(
    `select private.purge_support_tickets() as count`,
  );
  check(
    "the purge deletes tickets older than a year",
    Number(purged.rows[0].count) >= 1,
  );
  check(
    "the old ticket is gone and a recent one stays",
    !(await tickets()).some((ticket) => ticket.reference === reference) &&
      (await tickets()).length > 0,
  );
  const { rows: jobs } = await db.query(
    `select schedule, command from cron.job where jobname = 'support-ticket-purge'`,
  );
  check("the purge runs daily", jobs[0]?.schedule === "30 3 * * *");
}

async function testSupportInbox({ patient }) {
  section("Support inbox (ADM-11)");

  const service = { role: "service_role" };
  const guest = null;
  const admin = await createUser("admin");
  const colleague = await createUser("admin");
  const doctor = await createUser("doctor");
  const noSecondFactor = { ...admin, aal: "aal1" };
  const email = `${randomUUID()}@example.invalid`;
  const open = async (subject = "A question") => {
    const result = await rpc(service, "create_support_ticket", {
      p_name: "Ali Raza",
      p_email: email,
      p_subject: subject,
      p_message: "How do I change my phone number?",
    });
    const reference = result.rows[0].create_support_ticket;
    const { rows } = await db.query(
      `select id from public.support_tickets where reference = $1`,
      [reference],
    );
    return { id: rows[0].id, reference };
  };
  const state = async (id) =>
    (
      await db.query(
        `select status, assigned_to, closed_at from public.support_tickets where id = $1`,
        [id],
      )
    ).rows[0];
  const audited = async (action, id) =>
    (
      await db.query(
        `select actor_id, details from public.audit_log where action = $1 and target_id = $2`,
        [action, id],
      )
    ).rows;
  const assign = (caller, id, assign = true) =>
    rpc(caller, "admin_assign_support_ticket", {
      p_id: id,
      p_assign: assign,
    });
  const reply = (caller, id, body = "Open Settings, then Profile.") =>
    rpc(caller, "admin_reply_support_ticket", { p_id: id, p_body: body });
  const close = (caller, id, shut = true) =>
    rpc(caller, "admin_close_support_ticket", { p_id: id, p_close: shut });

  const first = await open();
  const second = await open();
  const third = await open();
  const missing = randomUUID();

  // Who can ---------------------------------------------------------------------
  const everyCall = (caller) => [
    rpc(caller, "admin_support_counts"),
    rpc(caller, "admin_support_tickets"),
    rpc(caller, "admin_get_support_ticket", { p_id: first.id }),
    rpc(caller, "admin_support_ticket_replies", { p_id: first.id }),
    assign(caller, first.id),
    reply(caller, first.id),
    rpc(caller, "admin_mark_support_reply_emailed", { p_reply_id: missing }),
    close(caller, first.id),
  ];
  for (const [who, caller] of [
    ["a patient", patient],
    ["a doctor", doctor],
    ["an admin without the second factor", noSecondFactor],
  ]) {
    const results = await Promise.all(everyCall(caller));
    for (const result of results)
      refused(`${who} can't use ${result.fn}`, result, "not_admin");
  }
  for (const result of await Promise.all(everyCall(guest)))
    denied(`a guest can't use ${result.fn}`, result);
  denied(
    "an admin can't read the tickets table directly",
    await as(admin, `select * from public.support_tickets`),
  );
  denied(
    "an admin can't read the replies table directly",
    await as(admin, `select * from public.support_ticket_replies`),
  );

  // Reading -----------------------------------------------------------------------
  const counts = await rpc(admin, "admin_support_counts");
  succeeded("an admin reads the counts", counts);
  check(
    "the counts split open, mine, unassigned and closed",
    Number(counts.rows[0].open_count) >= 3 &&
      Number(counts.rows[0].mine_count) === 0 &&
      Number(counts.rows[0].unassigned_count) >= 3 &&
      Number(counts.rows[0].closed_count) === 0,
  );

  const list = (view, extra = {}) =>
    rpc(admin, "admin_support_tickets", { p_view: view, ...extra });
  refused(
    "an unknown view is refused",
    await list("everything"),
    "invalid_view",
  );
  const unassigned = await list("unassigned", { p_limit: 100 });
  const mineAmongUnassigned = unassigned.rows.filter(
    (row) => row.assigned_to !== null,
  );
  check(
    "unassigned lists open tickets nobody holds",
    unassigned.rows.some((row) => row.id === first.id) &&
      mineAmongUnassigned.length === 0,
  );
  const order = unassigned.rows.map((row) => row.id);
  check(
    "the longest wait comes first",
    order.indexOf(first.id) < order.indexOf(second.id) &&
      order.indexOf(second.id) < order.indexOf(third.id),
  );
  const page = await list("open", { p_limit: 2, p_offset: 0 });
  check(
    "a page holds what was asked for and says how many there are",
    page.rows.length === 2 && Number(page.rows[0].total) >= 3,
  );
  check(
    "a page size is capped",
    (await list("open", { p_limit: 100000 })).rows.length <= 100,
  );

  const one = await rpc(admin, "admin_get_support_ticket", { p_id: first.id });
  check(
    "an admin reads a ticket with its message and the sender's address",
    one.rows[0]?.message === "How do I change my phone number?" &&
      one.rows[0].email === email &&
      one.rows[0].reference === first.reference,
  );
  check(
    "an unknown ticket reads as nothing",
    (await rpc(admin, "admin_get_support_ticket", { p_id: missing })).rows
      .length === 0,
  );

  // Taking a ticket ---------------------------------------------------------------
  refused(
    "an unknown ticket can't be taken",
    await assign(admin, missing),
    "ticket_not_found",
  );
  succeeded("an admin takes a ticket", await assign(admin, first.id));
  check("it's theirs", (await state(first.id)).assigned_to === admin.id);
  check(
    "taking it is audited, with ids only",
    (await audited("support.ticket_assigned", first.id)).length === 1,
  );
  succeeded("taking it again changes nothing", await assign(admin, first.id));
  check(
    "and is not audited twice",
    (await audited("support.ticket_assigned", first.id)).length === 1,
  );
  refused(
    "another admin can't take what's held",
    await assign(colleague, first.id),
    "assigned_to_other",
  );
  const mine = await rpc(admin, "admin_support_tickets", { p_view: "mine" });
  check(
    "the ticket shows under mine, with who holds it",
    mine.rows.some(
      (row) => row.id === first.id && row.assignee_email === admin.email,
    ),
  );
  const colleagueMine = await rpc(colleague, "admin_support_tickets", {
    p_view: "mine",
  });
  check(
    "and not under a colleague's",
    !colleagueMine.rows.some((row) => row.id === first.id),
  );
  refused(
    "another admin can't close what's held",
    await close(colleague, first.id),
    "assigned_to_other",
  );
  refused(
    "another admin can't answer what's held",
    await reply(colleague, first.id),
    "assigned_to_other",
  );
  succeeded(
    "any admin can release it",
    await assign(colleague, first.id, false),
  );
  check("it's free again", (await state(first.id)).assigned_to === null);
  check(
    "releasing it is audited",
    (await audited("support.ticket_released", first.id)).length === 1,
  );
  succeeded(
    "releasing a free ticket changes nothing",
    await assign(colleague, first.id, false),
  );
  check(
    "and is not audited twice",
    (await audited("support.ticket_released", first.id)).length === 1,
  );
  refused(
    "an unknown ticket can't be released",
    await assign(admin, missing, false),
    "ticket_not_found",
  );

  // Answering -----------------------------------------------------------------------
  refused(
    "a blank reply is refused",
    await reply(admin, second.id, "   "),
    "invalid_reply",
  );
  refused(
    "a reply over 4000 characters is refused",
    await reply(admin, second.id, "r".repeat(4001)),
    "invalid_reply",
  );
  refused(
    "an unknown ticket can't be answered",
    await reply(admin, missing),
    "ticket_not_found",
  );
  check(
    "a refused reply leaves nothing behind",
    (await state(second.id)).assigned_to === null,
  );

  const sent = await reply(admin, second.id, "  Open Settings, then Profile. ");
  succeeded("an admin answers", sent);
  check(
    "the reply hands back where to send it",
    sent.rows[0].email === email && sent.rows[0].reference === second.reference,
  );
  check(
    "answering takes an unassigned ticket",
    (await state(second.id)).assigned_to === admin.id,
  );
  const replies = await rpc(admin, "admin_support_ticket_replies", {
    p_id: second.id,
  });
  check(
    "the reply is kept trimmed, by its author, not yet emailed",
    replies.rows.length === 1 &&
      replies.rows[0].body === "Open Settings, then Profile." &&
      replies.rows[0].author_id === admin.id &&
      replies.rows[0].author_email === admin.email &&
      replies.rows[0].emailed_at === null,
  );
  const [replyAudit] = await audited("support.ticket_replied", second.id);
  check(
    "it's audited without what was written",
    replyAudit?.actor_id === admin.id &&
      Object.keys(replyAudit.details).length === 0,
  );
  succeeded(
    "the admin records that the email went out",
    await rpc(admin, "admin_mark_support_reply_emailed", {
      p_reply_id: sent.rows[0].reply_id,
    }),
  );
  const delivered = (
    await rpc(admin, "admin_support_ticket_replies", { p_id: second.id })
  ).rows[0].emailed_at;
  check("the time is kept", delivered !== null);
  succeeded(
    "recording it twice changes nothing",
    await rpc(admin, "admin_mark_support_reply_emailed", {
      p_reply_id: sent.rows[0].reply_id,
    }),
  );
  check(
    "and keeps the first time",
    (
      await rpc(admin, "admin_support_ticket_replies", { p_id: second.id })
    ).rows[0].emailed_at?.getTime() === delivered?.getTime(),
  );
  refused(
    "an unknown reply can't be marked",
    await rpc(admin, "admin_mark_support_reply_emailed", {
      p_reply_id: missing,
    }),
    "reply_not_found",
  );
  const listed = await rpc(admin, "admin_support_tickets", {
    p_view: "open",
    p_limit: 100,
  });
  check(
    "the list counts replies",
    Number(listed.rows.find((row) => row.id === second.id)?.reply_count) === 1,
  );

  // Closing ---------------------------------------------------------------------------
  refused(
    "an unknown ticket can't be closed",
    await close(admin, missing),
    "ticket_not_found",
  );
  succeeded("an admin closes a ticket", await close(admin, second.id));
  const closed = await state(second.id);
  check(
    "it's closed with the time",
    closed.status === "closed" && closed.closed_at !== null,
  );
  check(
    "closing is audited",
    (await audited("support.ticket_closed", second.id)).length === 1,
  );
  succeeded("closing again changes nothing", await close(admin, second.id));
  check(
    "and is not audited twice",
    (await audited("support.ticket_closed", second.id)).length === 1,
  );
  refused(
    "a closed ticket can't be answered",
    await reply(admin, second.id),
    "ticket_closed",
  );
  refused(
    "a closed ticket can't be taken",
    await assign(colleague, second.id),
    "ticket_closed",
  );
  const inClosed = await rpc(admin, "admin_support_tickets", {
    p_view: "closed",
    p_limit: 100,
  });
  check(
    "it moves to the closed list",
    inClosed.rows.some((row) => row.id === second.id) &&
      !(
        await rpc(admin, "admin_support_tickets", {
          p_view: "open",
          p_limit: 100,
        })
      ).rows.some((row) => row.id === second.id),
  );
  succeeded("a colleague reopens it", await close(colleague, second.id, false));
  const reopened = await state(second.id);
  check(
    "it's open again, with no closing time",
    reopened.status === "open" && reopened.closed_at === null,
  );
  check(
    "reopening is audited",
    (await audited("support.ticket_reopened", second.id)).length === 1,
  );
  succeeded(
    "reopening an open ticket changes nothing",
    await close(colleague, second.id, false),
  );
  check(
    "and is not audited twice",
    (await audited("support.ticket_reopened", second.id)).length === 1,
  );
  check(
    "the earlier reply is still there",
    (await rpc(admin, "admin_support_ticket_replies", { p_id: second.id })).rows
      .length === 1,
  );

  // Retention -------------------------------------------------------------------------
  await db.query(
    `update public.support_tickets set created_at = now() - interval '13 months' where id = $1`,
    [second.id],
  );
  await db.query(`select private.purge_support_tickets()`);
  check(
    "the yearly purge takes a ticket's replies with it",
    (
      await db.query(
        `select count(*)::int as n from public.support_ticket_replies where ticket_id = $1`,
        [second.id],
      )
    ).rows[0].n === 0,
  );
}

async function testPhoneNumbers() {
  section("Phone numbers in international format (FIX-17)");

  const convert = async (value) =>
    (await db.query(`select private.to_e164($1) as e164`, [value])).rows[0]
      .e164;
  for (const [typed, expected] of [
    ["+92 300 1234567", "+923001234567"],
    ["0300-1234567", "+923001234567"],
    ["0092 300 1234567", "+923001234567"],
    ["923001234567", "+923001234567"],
    ["3001234567", "+923001234567"],
    ["(042) 1234567", "+92421234567"],
    ["+1 (650) 555-1234", "+16505551234"],
    ["12345", null],
    ["+0123456789", null],
    ["", null],
  ]) {
    check(
      `old "${typed}" becomes ${expected ?? "nothing"}`,
      (await convert(typed)) === expected,
    );
  }
  denied(
    "app users can't call the converter",
    await as(await createPatient(), `select private.to_e164('0300 1234567')`),
  );

  const patient = await createPatient();
  await db.query(
    `update public.patient_profiles
     set phone = '0300 1234567', emergency_contact_phone = '+92 301 7654321'
     where id = $1`,
    [patient.id],
  );
  const stored = (
    await db.query(
      `select phone, emergency_contact_phone from public.patient_profiles
       where id = $1`,
      [patient.id],
    )
  ).rows[0];
  check(
    "a number from an older client is saved in E.164",
    stored.phone === "+923001234567" &&
      stored.emergency_contact_phone === "+923017654321",
  );
  const write = (sql, params) =>
    db
      .query(sql, params)
      .then(() => true)
      .catch(() => false);
  check(
    "a number that can't be read is refused",
    !(await write(
      `update public.patient_profiles set phone = '12345' where id = $1`,
      [patient.id],
    )),
  );
  const doctor = await createDoctor();
  check(
    "so is a doctor's",
    !(await write(
      `update public.doctor_profiles set phone = 'call me' where id = $1`,
      [doctor.id],
    )),
  );
  const address = await rpc(patient, "save_patient_address", {
    p_id: null,
    p_label: "Home",
    p_street_address: "House 1",
    p_area: "Gulberg",
    p_city: "Lahore",
    p_landmark: null,
    p_contact_name: null,
    p_contact_phone: "0300-1234567",
    p_is_default: true,
  });
  succeeded("an address saves with a local number", address);
  const addressPhone = (
    await db.query(
      `select contact_phone from public.patient_addresses where account_id = $1`,
      [patient.id],
    )
  ).rows[0]?.contact_phone;
  check("and stores it in E.164", addressPhone === "+923001234567");
}

async function testConsents() {
  section("Consent records (AUTH-03, CMPL-02, PRV-02)");

  const server = { role: "service_role" };
  const patient = await createUser("patient", { consented: false });
  const other = await createUser("patient", { consented: false });
  const doctor = await createDoctor();
  const terms = { document: "terms", version: "1.0" };
  const telemedicine = { document: "telemedicine-consent", version: "1.0" };
  let bookings = 0;

  const accept = (caller, list) =>
    rpc(caller, "accept_consents", { p_consents: JSON.stringify(list) });
  const record = (caller, userId, list) =>
    rpc(caller, "record_consents", {
      p_user_id: userId,
      p_consents: JSON.stringify(list),
    });
  const withdraw = (caller, document) =>
    rpc(caller, "withdraw_consent", { p_document: document });
  const inSaveConsents = (result) => ({ ...result, fn: "save_consents" });
  const rowsFor = async (userId) =>
    (
      await db.query(
        `select document, version, withdrawn_at from public.user_consents
         where user_id = $1 order by id`,
        [userId],
      )
    ).rows;
  const auditFor = async (userId, action) =>
    (
      await db.query(
        `select actor_id, actor_role, details from public.audit_log
         where target_id = $1 and action = $2`,
        [userId, action],
      )
    ).rows;
  const book = (user) =>
    createAppointment(doctor, user, { from: 120 + ++bookings * 60 }).then(
      () => ({}),
      (error) => ({ error, fn: "require_telemedicine_consent" }),
    );

  denied("a guest can't accept", await accept(null, [terms]));
  denied(
    "a guest can't withdraw",
    await withdraw(null, "telemedicine-consent"),
  );
  denied(
    "a guest can't record a consent",
    await record(null, patient.id, [terms]),
  );
  denied(
    "a user can't record a consent for someone",
    await record(other, patient.id, [terms]),
  );
  denied(
    "a user can't write the table directly",
    await as(
      patient,
      `insert into public.user_consents (user_id, document, version)
       values ($1, 'terms', '1.0')`,
      [patient.id],
    ),
  );
  denied(
    "a user can't clear a withdrawal directly",
    await as(patient, `update public.user_consents set withdrawn_at = null`),
  );

  refused(
    "an empty list is refused",
    inSaveConsents(await accept(patient, [])),
    "invalid_consent",
  );
  refused(
    "an unknown document is refused",
    inSaveConsents(
      await accept(patient, [{ document: "made-up", version: "1.0" }]),
    ),
    "invalid_consent",
  );
  refused(
    "a malformed version is refused",
    inSaveConsents(
      await accept(patient, [{ document: "terms", version: "latest" }]),
    ),
    "invalid_consent",
  );
  refused(
    "an entry with no version is refused",
    inSaveConsents(await accept(patient, [{ document: "terms" }])),
    "invalid_consent",
  );
  check("refused lists save nothing", (await rowsFor(patient.id)).length === 0);

  // AI-04: the assistant's notice is accepted once, on its own.
  const aiUser = await createUser("patient");
  succeeded(
    "a patient accepts the AI assistant notice",
    await accept(aiUser, [{ document: "ai-assistant-notice", version: "1.0" }]),
  );
  check(
    "the AI notice is recorded with its version",
    (await rowsFor(aiUser.id)).some(
      (row) =>
        row.document === "ai-assistant-notice" &&
        row.version === "1.0" &&
        row.withdrawn_at === null,
    ),
  );
  check(
    "accepting the AI notice is audited",
    (await auditFor(aiUser.id, "consent.accepted")).some(
      (row) => row.details.document === "ai-assistant-notice",
    ),
  );
  refused(
    "the AI notice can't be withdrawn on its own",
    await withdraw(aiUser, "ai-assistant-notice"),
    "not_withdrawable",
  );

  refused("booking needs the consent", await book(patient), "consent_required");
  refused(
    "nothing to withdraw yet",
    await withdraw(patient, "telemedicine-consent"),
    "not_consented",
  );

  succeeded(
    "the server records consent at sign-up",
    await record(server, other.id, [terms]),
  );
  const [signUpAudit] = await auditFor(other.id, "consent.accepted");
  check(
    "sign-up consent is logged against the account",
    signUpAudit?.actor_id === other.id &&
      signUpAudit?.actor_role === "patient" &&
      signUpAudit?.details.document === "terms" &&
      signUpAudit?.details.version === "1.0",
    JSON.stringify(signUpAudit),
  );

  succeeded(
    "a person accepts documents",
    await accept(patient, [terms, telemedicine]),
  );
  check("both are stored", (await rowsFor(patient.id)).length === 2);
  succeeded("accepting again is harmless", await accept(patient, [terms]));
  check(
    "accepting again adds no row or log entry",
    (await rowsFor(patient.id)).length === 2 &&
      (await auditFor(patient.id, "consent.accepted")).length === 2,
  );
  succeeded(
    "a new version is a new row",
    await accept(patient, [{ document: "terms", version: "1.1" }]),
  );
  check(
    "the earlier version stays on record",
    (await rowsFor(patient.id)).filter((row) => row.document === "terms")
      .length === 2,
  );

  const { data: own } = await as(
    patient,
    `select user_id from public.user_consents`,
  );
  check(
    "people read only their own consents",
    own?.length === 3 && own.every((row) => row.user_id === patient.id),
    JSON.stringify(own),
  );
  denied(
    "guests can't read consents",
    await as(null, `select id from public.user_consents`),
  );

  refused(
    "the Terms can't be withdrawn on their own",
    await withdraw(patient, "terms"),
    "not_withdrawable",
  );
  succeeded("a consented patient books", await book(patient));
  refused(
    "a booked visit has to be cancelled first",
    await withdraw(patient, "telemedicine-consent"),
    "upcoming_appointments",
  );
  check(
    "the refused withdrawal changes nothing",
    (await rowsFor(patient.id)).every((row) => row.withdrawn_at === null),
  );

  await db.query(
    `update public.appointments set status = 'cancelled' where patient_id = $1`,
    [patient.id],
  );
  succeeded(
    "with no visits booked, the consent is withdrawn",
    await withdraw(patient, "telemedicine-consent"),
  );
  const withdrawn = (await rowsFor(patient.id)).find(
    (row) => row.document === "telemedicine-consent",
  );
  check("the row is kept and marked", withdrawn?.withdrawn_at !== null);
  const [withdrawAudit] = await auditFor(patient.id, "consent.withdrawn");
  check(
    "the withdrawal is logged",
    withdrawAudit?.actor_id === patient.id &&
      withdrawAudit?.details.document === "telemedicine-consent",
    JSON.stringify(withdrawAudit),
  );
  refused(
    "a withdrawn patient can't book",
    await book(patient),
    "consent_required",
  );

  succeeded(
    "the consent can be given again",
    await accept(patient, [telemedicine]),
  );
  check(
    "giving it again adds a row",
    (await rowsFor(patient.id)).filter(
      (row) => row.document === "telemedicine-consent",
    ).length === 2,
  );
  succeeded("and booking works again", await book(patient));
}

async function testLabSamples({ patient, secondPatient }) {
  section("Sample IDs, labels and step history (LAB-16)");

  const server = { role: "service_role" };
  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  async function staffOf(labUser, role, name) {
    const user = await createUser("lab", { confirmed: false });
    await rpc(labUser, "add_lab_staff", { p_user_id: user.id, p_role: role });
    await rpc(server, "accept_lab_invite", { p_user_id: user.id });
    await db.query(
      `update auth.users set raw_user_meta_data = jsonb_build_object('full_name', $2::text)
       where id = $1`,
      [user.id, name],
    );
    return user;
  }
  const frontDesk = await staffOf(lab, "front_desk", "Desk Person");
  const collector = await staffOf(lab, "collector", "Collector One");
  const secondCollector = await staffOf(lab, "collector", "Collector Two");
  const pathologist = await staffOf(lab, "pathologist", "Path Person");
  const deskPasswordOnly = { ...frontDesk, aal: "aal1" };

  // The lab's catalog: a blood test, a urine test and a package of both.
  const testId = async (typeId) =>
    (
      await db.query(
        `insert into public.lab_tests (lab_id, test_type_id, price, turnaround_hours)
         values ($1, $2, 500, 24) returning id`,
        [lab.id, typeId],
      )
    ).rows[0].id;
  const cbc = await testId("cbc");
  const urine = await testId("urine-re");
  const packageId = (
    await db.query(
      `insert into public.lab_packages (lab_id, name, price) values ($1, 'Sql Package', 900)
       returning id`,
      [lab.id],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.lab_package_items (package_id, lab_id, lab_test_id)
     values ($1, $2, $3), ($1, $2, $4)`,
    [packageId, lab.id, cbc, urine],
  );

  const selfOf = async (person) =>
    (
      await db.query(
        `select id from public.care_recipients where account_id = $1 and relation = 'self'`,
        [person.id],
      )
    ).rows[0].id;
  // A confirmed booking for today, written as the database owner.
  const visit = async (
    labUser,
    {
      person = patient,
      collection = "lab",
      status = "booked",
      items = ["cbc"],
    } = {},
  ) => {
    const id = (
      await db.query(
        `insert into public.lab_bookings (
           request_id, patient_id, care_recipient_id, lab_id, status, collection,
           visit_date, slot_starts_at, slot_ends_at, lab_name, lab_address,
           lab_phone, patient_name, care_recipient_name, care_recipient_relation,
           street_address, area, city, contact_phone, subtotal, total, confirmed_at
         ) values (
           gen_random_uuid(), $1, $2, $3, $4, $5,
           (now() at time zone 'Asia/Karachi')::date,
           case when $5 = 'home' then now() + interval '1 hour' end,
           case when $5 = 'home' then now() + interval '2 hours' end,
           'Sql Lab', 'Lahore', '+923000000000', 'Sql Patient', 'Sql Patient',
           'self',
           case when $5 = 'home' then 'House 1' end,
           case when $5 = 'home' then 'Model Town' end,
           case when $5 = 'home' then 'Lahore' end,
           case when $5 = 'home' then '+923001234567' end,
           1000, 1000, now()
         ) returning id`,
        [person.id, await selfOf(person), labUser.id, status, collection],
      )
    ).rows[0].id;
    for (const item of items) {
      const single = item !== "package";
      await db.query(
        `insert into public.lab_booking_items (
           booking_id, lab_id, patient_id, lab_test_id, package_id, test_type_id,
           name, price, test_names
         ) values ($1, $2, $3, $4, $5, $6, $7, 500, array[$7])`,
        [
          id,
          labUser.id,
          person.id,
          single ? (item === "cbc" ? cbc : urine) : null,
          single ? null : packageId,
          single ? (item === "cbc" ? "cbc" : "urine-re") : null,
          item,
        ],
      );
    }
    return id;
  };

  const print = (caller, bookingId) =>
    rpc(caller, "prepare_lab_sample_labels", { p_booking_id: bookingId });
  const history = (caller, bookingId) =>
    rpc(caller, "get_lab_booking_history", { p_booking_id: bookingId });
  const move = (caller, id, from, to, reason = null) =>
    rpc(caller, "move_lab_booking", {
      p_booking_id: id,
      p_from_status: from,
      p_to_status: to,
      p_reason: reason,
      p_note: null,
    });
  const inCaller = (result) => ({ ...result, fn: "lab_caller" });
  const inLookup = (result) => ({ ...result, fn: "lab_booking_for" });
  const samplesOf = async (bookingId) =>
    (
      await db.query(
        `select * from public.lab_samples where booking_id = $1 order by created_at, code`,
        [bookingId],
      )
    ).rows;
  const codes = (result) => (result.data ?? []).map((row) => row.code);
  const accessionPattern = /^\d{6}-\d{4}-[BUS]$/;

  const both = await visit(lab, { items: ["cbc", "urine"] });
  const first = await print(frontDesk, both);
  succeeded("the front desk prints labels before collection", first);
  check(
    "one code per sample type, under one accession",
    first.data?.length === 2 &&
      first.data.every((row) => accessionPattern.test(row.code)) &&
      first.data[0].code.slice(0, 11) === first.data[1].code.slice(0, 11) &&
      first.data.map((row) => row.sample_type).join() === "blood,urine",
    codes(first).join(", "),
  );
  check(
    "a reprint gives the same codes",
    codes(await print(frontDesk, both)).join() === codes(first).join(),
  );
  check(
    "the printer is recorded and nothing is collected yet",
    (await samplesOf(both)).every(
      (row) => row.created_by === frontDesk.id && row.collected_at === null,
    ),
  );

  const packaged = await visit(lab, { items: ["package"] });
  const editedLater = await visit(lab, { items: ["package"] });
  // The lab drops the urine test from the package after these were booked.
  await db.query(
    `delete from public.lab_package_items where package_id = $1 and lab_test_id = $2`,
    [packageId, urine],
  );
  const fromPackage = await print(lab, packaged);
  check(
    "a package's tests decide its containers",
    fromPackage.data?.map((row) => row.sample_type).join() === "blood,urine",
  );
  check(
    "as booked, even after the lab edits the package",
    (await print(lab, editedLater)).data
      ?.map((row) => row.sample_type)
      .join() === "blood,urine",
  );
  await db.query(
    `insert into public.lab_package_items (package_id, lab_id, lab_test_id) values ($1, $2, $3)`,
    [packageId, lab.id, urine],
  );
  const [firstNumber, secondNumber] = [first, fromPackage].map((result) =>
    Number(result.data[0].code.slice(7, 11)),
  );
  // The package print came after first, with nothing between.
  check(
    "accessions count up through the lab's day",
    secondNumber === firstNumber + 1,
    `${firstNumber} then ${secondNumber}`,
  );
  const elsewhere = await visit(otherLab, { person: secondPatient });
  const otherCodes = await db.query(
    `select private.issue_lab_samples(b) from public.lab_bookings b where id = $1`,
    [elsewhere],
  );
  check(
    "another lab keeps its own count",
    !!otherCodes &&
      (await samplesOf(elsewhere))[0]?.accession.endsWith("-0001"),
  );

  // Marking collected without a print makes the codes there and then.
  const unprinted = await visit(lab);
  succeeded(
    "the collector marks a lab visit collected",
    await move(collector, unprinted, "booked", "sample_collected"),
  );
  const made = await samplesOf(unprinted);
  check(
    "collecting makes the code and records who and when",
    made.length === 1 &&
      made[0].sample_type === "blood" &&
      made[0].created_by === collector.id &&
      made[0].collected_by === collector.id &&
      made[0].collected_at !== null,
  );

  succeeded(
    "collecting keeps printed codes",
    await move(collector, both, "booked", "sample_collected"),
  );
  check(
    "and fills in the collection",
    (await samplesOf(both)).every(
      (row) =>
        row.collected_by === collector.id && row.created_by === frontDesk.id,
    ),
  );
  check(
    "a collected sample still reprints",
    codes(await print(collector, both)).join() === codes(first).join(),
  );
  succeeded(
    "the pathologist asks for a new sample",
    await move(
      pathologist,
      both,
      "sample_collected",
      "recollection_needed",
      "sample_haemolysed",
    ),
  );
  const retired = await samplesOf(both);
  check(
    "the old containers are rejected with who and why",
    retired.length === 2 &&
      retired.every(
        (row) =>
          row.rejected_by === pathologist.id &&
          row.rejection_reason === "sample_haemolysed",
      ),
  );
  const again = await print(frontDesk, both);
  check(
    "the next print starts a new accession",
    again.data?.length === 2 &&
      !codes(again).some((code) => codes(first).includes(code)),
  );
  check(
    "the rejected codes stay on record",
    (await samplesOf(both)).length === 4,
  );

  // Who may print, and what.
  refused(
    "a patient can't print labels",
    inCaller(await print(patient, both)),
    "not_lab",
  );
  denied("a guest can't print labels", await print(null, both));
  refused(
    "a pathologist doesn't take samples, so doesn't print",
    inCaller(await print(pathologist, both)),
    "not_permitted",
  );
  refused(
    "printing needs two-factor",
    await print(deskPasswordOnly, both),
    "second_factor_required",
  );
  refused(
    "an unknown booking isn't found",
    inLookup(await print(frontDesk, randomUUID())),
    "booking_not_found",
  );
  refused(
    "another lab's booking isn't found",
    inLookup(await print(frontDesk, elsewhere)),
    "booking_not_found",
  );
  const home = await visit(lab, { collection: "home" });
  succeeded(
    "the front desk sends the collector",
    await rpc(frontDesk, "assign_lab_collector", {
      p_booking_id: home,
      p_collector_id: collector.id,
    }),
  );
  refused(
    "another collector can't print someone else's home visit",
    inLookup(await print(secondCollector, home)),
    "booking_not_found",
  );
  succeeded("the assigned collector can", await print(collector, home));
  const cancelled = await visit(lab);
  await move(frontDesk, cancelled, "booked", "cancelled", "patient_request");
  refused(
    "a cancelled booking has no labels",
    await print(frontDesk, cancelled),
    "not_printable",
  );
  check("and gets no codes", (await samplesOf(cancelled)).length === 0);
  const printedThenCancelled = await visit(lab);
  await print(frontDesk, printedThenCancelled);
  await move(
    frontDesk,
    printedThenCancelled,
    "booked",
    "cancelled",
    "patient_request",
  );
  check(
    "cancelling retires codes printed ahead",
    (await samplesOf(printedThenCancelled)).every(
      (row) =>
        row.rejected_at !== null &&
        row.rejected_by === frontDesk.id &&
        row.rejection_reason === "patient_request",
    ),
  );
  // Collected before codes existed: the first print makes them.
  const older = await visit(lab, { status: "processing" });
  check(
    "a booking already in the lab gets codes on its first print",
    codes(await print(frontDesk, older)).length === 1,
  );

  // Reading samples.
  const readAs = async (caller, bookingId) =>
    (
      await as(
        caller,
        `select code from public.lab_samples where booking_id = $1`,
        [bookingId],
      )
    ).data ?? [];
  check(
    "the lab's people read a booking's samples",
    (await readAs(pathologist, both)).length === 4 &&
      (await readAs(collector, home)).length === 1,
  );
  check(
    "but not another collector's home visit, another lab's or the patient",
    (await readAs(secondCollector, home)).length === 0 &&
      (await readAs(otherLab, both)).length === 0 &&
      (await readAs(patient, both)).length === 0,
  );
  check(
    "reading needs two-factor",
    (await readAs(deskPasswordOnly, both)).length === 0,
  );
  denied(
    "nobody writes samples directly",
    await as(
      lab,
      `update public.lab_samples set rejected_at = now() where booking_id = $1`,
      [both],
    ),
  );
  denied(
    "or the counters",
    await as(lab, `select * from public.lab_accession_counters`),
  );

  // History with names.
  const steps = await history(frontDesk, both);
  succeeded("the front desk reads a booking's history", steps);
  const rows = steps.data ?? [];
  const step = (status) => rows.find((row) => row.status === status);
  check(
    "each step names who took it",
    step("booked")?.actor === "system" &&
      step("sample_collected")?.actor === "staff" &&
      step("sample_collected")?.actor_name === "Collector One" &&
      step("sample_collected")?.actor_role === "collector" &&
      step("recollection_needed")?.actor_name === "Path Person" &&
      step("recollection_needed")?.reason === "sample_haemolysed",
    JSON.stringify(rows.map((row) => [row.status, row.actor, row.actor_name])),
  );
  check(
    "in order",
    rows.map((row) => row.status).join() ===
      "booked,sample_collected,recollection_needed",
  );
  const patientMoved = await visit(lab);
  succeeded(
    "the patient cancels a booking",
    await rpc(patient, "cancel_lab_booking", {
      p_booking_id: patientMoved,
      p_reason: "no_longer_needed",
    }),
  );
  check(
    "a patient's own step says so",
    (await history(lab, patientMoved)).data?.find(
      (row) => row.status === "cancelled",
    )?.actor === "patient",
  );
  succeeded(
    "the collector removed from the lab",
    await rpc(lab, "remove_lab_staff", { p_user_id: collector.id }),
  );
  check(
    "keeps their name on what they did",
    (await history(lab, both)).data?.find(
      (row) => row.status === "sample_collected",
    )?.actor_name === "Collector One",
  );
  refused(
    "a patient can't read the lab's history",
    inCaller(await history(patient, both)),
    "not_lab",
  );
  denied("a guest can't either", await history(null, both));
  refused(
    "the history needs two-factor",
    await history(deskPasswordOnly, both),
    "second_factor_required",
  );
  refused(
    "another collector's home visit isn't found",
    inLookup(await history(secondCollector, home)),
    "booking_not_found",
  );
  refused(
    "nor another lab's booking",
    inLookup(await history(otherLab, both)),
    "booking_not_found",
  );
}

async function testLabReportSignOff({ patient, secondPatient }) {
  section("Report sign-off (LAB-17)");

  const server = { role: "service_role" };
  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  async function staffOf(role, name) {
    const user = await createUser("lab", { confirmed: false });
    await rpc(lab, "add_lab_staff", { p_user_id: user.id, p_role: role });
    await rpc(server, "accept_lab_invite", { p_user_id: user.id });
    await db.query(
      `update auth.users set raw_user_meta_data = jsonb_build_object('full_name', $2::text)
       where id = $1`,
      [user.id, name],
    );
    return user;
  }
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const technician = await staffOf("technician", "Tech Person");
  const pathologist = await staffOf("pathologist", "Path Person");
  const secondPathologist = await staffOf("pathologist", "Second Path");
  const frontDesk = await staffOf("front_desk", "Desk Person");
  const inCaller = (result) => ({ ...result, fn: "lab_caller" });
  const can = async (caller, permission) =>
    (await as(caller, `select private.lab_can($1) as ok`, [permission]))
      .data?.[0]?.ok;

  check(
    "a lab can have technicians",
    (
      await db.query(
        `select role, status from public.lab_members where user_id = $1`,
        [technician.id],
      )
    ).rows[0]?.status === "active",
  );
  check(
    "technicians upload reports but don't sign; pathologists and the admin sign",
    (await can(technician, "reports.publish")) === true &&
      (await can(technician, "reports.sign")) === false &&
      (await can(pathologist, "reports.sign")) === true &&
      (await can(lab, "reports.sign")) === true &&
      (await can(frontDesk, "reports.sign")) === false,
  );

  // Sign-off details -----------------------------------------------------------
  const saveSigner = (caller, userId, name, title) =>
    rpc(caller, "save_lab_signer", {
      p_user_id: userId,
      p_name: name,
      p_title: title,
    });
  refused(
    "only the admin sets sign-off details",
    inCaller(await saveSigner(pathologist, pathologist.id, "Dr Path", "MBBS")),
    "not_permitted",
  );
  refused(
    "the admin needs two-factor",
    await saveSigner(
      { ...lab, aal: "aal1" },
      pathologist.id,
      "Dr Path",
      "MBBS",
    ),
    "second_factor_required",
  );
  refused(
    "a technician can't be given sign-off details",
    await saveSigner(lab, technician.id, "Tech Person", "BSc MLT"),
    "cannot_sign",
  );
  refused(
    "nor someone from another lab",
    await saveSigner(lab, otherLab.id, "Dr Other", "MBBS"),
    "member_not_found",
  );
  refused(
    "a name needs a qualification",
    await saveSigner(lab, pathologist.id, "Dr Path", " "),
    "invalid_signer",
  );
  refused(
    "letters the report's font can't print are refused",
    await saveSigner(lab, pathologist.id, "ڈاکٹر عائشہ", "MBBS"),
    "invalid_signer",
  );
  succeeded(
    "the admin gives a pathologist their details, trimmed",
    await saveSigner(
      lab,
      pathologist.id,
      "  Dr Ayesha Khan ",
      "MBBS, FCPS (Chemical Pathology)",
    ),
  );
  const staffList = (await rpc(lab, "get_lab_staff")).data ?? [];
  check(
    "the staff list shows them",
    staffList.some(
      (row) =>
        row.user_id === pathologist.id &&
        row.signer_name === "Dr Ayesha Khan" &&
        row.signer_title === "MBBS, FCPS (Chemical Pathology)",
    ),
  );
  check(
    "saving is audited, ids only",
    (
      await db.query(
        `select details from public.audit_log
         where action = 'lab.signer_saved' and target_id = $1`,
        [pathologist.id],
      )
    ).rows[0]?.details?.cleared === false,
  );

  // A booking the lab is processing --------------------------------------------
  const selfId = (
    await db.query(
      `select id from public.care_recipients where account_id = $1 and relation = 'self'`,
      [patient.id],
    )
  ).rows[0].id;
  const processing = async () =>
    (
      await db.query(
        `insert into public.lab_bookings (
           request_id, patient_id, care_recipient_id, lab_id, status, collection,
           visit_date, lab_name, lab_address, lab_phone, patient_name,
           care_recipient_name, care_recipient_relation, subtotal, total, confirmed_at
         ) values (
           gen_random_uuid(), $1, $2, $3, 'processing', 'lab',
           (now() at time zone 'Asia/Karachi')::date, 'Sql Lab', 'Lahore',
           '+923000000000', 'Sql Patient', 'Sql Patient', 'self', 1000, 1000, now()
         ) returning id`,
        [patient.id, selfId, lab.id],
      )
    ).rows[0].id;
  const uploadPath = async (bookingId) => {
    const path = `${lab.id}/${bookingId}/${randomUUID()}.pdf`;
    await rpc(server, "mark_upload_checked", {
      p_bucket: "lab-reports",
      p_path: path,
      p_owner_id: lab.id,
    });
    return path;
  };
  const upload = async (caller, bookingId, notify = true) =>
    rpc(caller, "publish_lab_report", {
      p_booking_id: bookingId,
      p_path: await uploadPath(bookingId),
      p_notify_signers: notify,
    });
  // Signs with the caller's details as they stand, as the app stamps them,
  // unless the test passes the ones it stamped.
  const signOff = async (caller, reportId, path, stamped) => {
    const current = (
      await db.query(
        `select signer_name, signer_title from public.lab_members where user_id = $1`,
        [caller.id],
      )
    ).rows[0];
    return rpc(caller, "sign_off_lab_report", {
      p_report_id: reportId,
      p_signed_path: path,
      p_signer_name: stamped?.name ?? current?.signer_name ?? null,
      p_signer_title: stamped?.title ?? current?.signer_title ?? null,
    });
  };
  const sendBack = (caller, reportId, note) =>
    rpc(caller, "return_lab_report", { p_report_id: reportId, p_note: note });
  const reportRow = async (id) =>
    (await db.query(`select * from public.lab_reports where id = $1`, [id]))
      .rows[0];
  const statusOf = async (bookingId) =>
    (
      await db.query(`select status from public.lab_bookings where id = $1`, [
        bookingId,
      ])
    ).rows[0].status;
  const noticesOf = async (userId, kind) =>
    (
      await db.query(
        `select count(*)::int as n from public.notifications where user_id = $1 and kind = $2`,
        [userId, kind],
      )
    ).rows[0].n;
  const reportsSeen = async (caller, bookingId) =>
    (
      await as(
        caller,
        `select count(*)::int as n from public.lab_reports where booking_id = $1`,
        [bookingId],
      )
    ).data?.[0]?.n ?? 0;

  // Uploading -------------------------------------------------------------------
  const bookingId = await processing();
  const uploaded = await upload(technician, bookingId);
  succeeded("a technician uploads a report", uploaded);
  const firstId = idOf(uploaded);
  const first = await reportRow(firstId);
  check(
    "it waits for sign-off, and the booking stays in processing",
    first?.version === 1 &&
      first.released_at === null &&
      first.uploaded_by === technician.id &&
      (await statusOf(bookingId)) === "processing",
  );
  check(
    "everyone who signs is told, not the uploader or the front desk",
    (await noticesOf(pathologist.id, "lab_report_to_sign")) === 1 &&
      (await noticesOf(secondPathologist.id, "lab_report_to_sign")) === 1 &&
      (await noticesOf(lab.id, "lab_report_to_sign")) === 1 &&
      (await noticesOf(technician.id, "lab_report_to_sign")) === 0 &&
      (await noticesOf(frontDesk.id, "lab_report_to_sign")) === 0,
  );
  check(
    "the patient can't see a report waiting for sign-off; the lab can",
    (await reportsSeen(patient, bookingId)) === 0 &&
      (await reportsSeen(pathologist, bookingId)) === 1 &&
      (await reportsSeen(secondPatient, bookingId)) === 0,
  );
  check(
    "the patient isn't told anything yet",
    (await noticesOf(patient.id, "lab_booking_report_ready")) === 0,
  );

  // Refusals ----------------------------------------------------------------------
  const signedPath = await checkedSignedCopy(firstId);
  refused(
    "a technician can't sign off",
    inCaller(await signOff(technician, firstId, signedPath)),
    "not_permitted",
  );
  refused(
    "a pathologist without sign-off details can't sign",
    await signOff(secondPathologist, firstId, signedPath),
    "signer_details_missing",
  );
  refused(
    "signing needs two-factor",
    await signOff({ ...pathologist, aal: "aal1" }, firstId, signedPath),
    "second_factor_required",
  );
  refused(
    "an unknown report is refused",
    await signOff(pathologist, randomUUID(), signedPath),
    "report_not_found",
  );
  refused(
    "the unstamped upload can't be released as the signed copy",
    await signOff(pathologist, firstId, first.storage_path),
    "invalid_path",
  );
  // These two are raised by the shared check publishing also uses.
  const inClaim = (result) => ({ ...result, fn: "claim_lab_report_upload" });
  refused(
    "a copy outside the booking's folder is refused",
    inClaim(
      await signOff(
        pathologist,
        firstId,
        `${otherLab.id}/${bookingId}/${randomUUID()}.pdf`,
      ),
    ),
    "invalid_path",
  );
  refused(
    "a copy the server didn't check is refused",
    inClaim(
      await signOff(
        pathologist,
        firstId,
        `${lab.id}/${bookingId}/${randomUUID()}.pdf`,
      ),
    ),
    "upload_not_checked",
  );
  refused(
    "a technician can't send a report back",
    inCaller(await sendBack(technician, firstId, "Check page 2")),
    "not_permitted",
  );
  refused(
    "sending back needs a note",
    await sendBack(pathologist, firstId, "  "),
    "invalid_note",
  );
  refused(
    "sending back needs two-factor",
    await sendBack({ ...pathologist, aal: "aal1" }, firstId, "Check page 2"),
    "second_factor_required",
  );
  refused(
    "an unknown report can't be sent back",
    await sendBack(pathologist, randomUUID(), "Check page 2"),
    "report_not_found",
  );
  refused(
    "another lab can't send it back",
    await sendBack(otherLab, firstId, "Check page 2"),
    "report_not_found",
  );

  // Sending back ------------------------------------------------------------------
  succeeded(
    "a pathologist sends it back with a note",
    await sendBack(pathologist, firstId, " Wrong name\r\non page 2 "),
  );
  const returned = await reportRow(firstId);
  check(
    "it's set aside with the note, never released",
    returned.replaced_at !== null &&
      returned.returned_by === pathologist.id &&
      returned.return_note === "Wrong name\non page 2" &&
      returned.released_at === null,
  );
  check(
    "the uploader is told",
    (await noticesOf(technician.id, "lab_report_returned")) === 1,
  );
  check(
    "sending back is audited, ids only",
    (
      await db.query(
        `select details from public.audit_log
         where action = 'lab_report.returned' and target_id = $1`,
        [bookingId],
      )
    ).rows[0]?.details?.report_id === firstId,
  );
  refused(
    "a report sent back can't be signed",
    await signOff(pathologist, firstId, signedPath),
    "report_not_pending",
  );
  refused(
    "or sent back again",
    await sendBack(pathologist, firstId, "Again"),
    "report_not_pending",
  );

  // Signing off --------------------------------------------------------------------
  const second = await upload(technician, bookingId);
  succeeded("the technician uploads it again", second);
  const secondId = idOf(second);
  check(
    "as the booking's second version",
    (await reportRow(secondId))?.version === 2,
  );
  const stamped = await checkedSignedCopy(secondId);
  refused(
    "details changed since the stamp are refused, so the file and record agree",
    await signOff(pathologist, secondId, stamped, {
      name: "Dr Ayesha Khan",
      title: "MBBS",
    }),
    "signer_details_changed",
  );
  succeeded(
    "the pathologist signs it off",
    await signOff(pathologist, secondId, stamped),
  );
  const signed = await reportRow(secondId);
  check(
    "the stamped copy is released, the upload kept, with the signer's details",
    signed.storage_path === stamped &&
      signed.original_storage_path !== null &&
      signed.original_storage_path !== stamped &&
      signed.signed_off_by === pathologist.id &&
      signed.signer_name === "Dr Ayesha Khan" &&
      signed.signer_title === "MBBS, FCPS (Chemical Pathology)" &&
      signed.released_at !== null,
  );
  check(
    "the booking is report ready and the patient is told",
    (await statusOf(bookingId)) === "report_ready" &&
      (await noticesOf(patient.id, "lab_booking_report_ready")) === 1,
  );
  check(
    "the patient reads the signed report only, not the one sent back",
    (await reportsSeen(patient, bookingId)) === 1,
  );
  denied(
    "the patient can't read who signed it by id",
    await as(
      patient,
      `select signed_off_by from public.lab_reports where id = $1`,
      [secondId],
    ),
  );
  refused(
    "another pathologist without details can't sign it either",
    await signOff(
      secondPathologist,
      secondId,
      await checkedSignedCopy(secondId),
    ),
    "signer_details_missing",
  );
  refused(
    "a signed report can't be signed again",
    await signOff(pathologist, secondId, await checkedSignedCopy(secondId)),
    "report_not_pending",
  );
  succeeded(
    "the admin clears the pathologist's details",
    await saveSigner(lab, pathologist.id, null, null),
  );
  check(
    "a signed report keeps the details it was signed with",
    (await reportRow(secondId)).signer_name === "Dr Ayesha Khan",
  );

  const history = async (caller, id) =>
    (
      (await rpc(caller, "get_lab_booking_history", { p_booking_id: id }))
        .data ?? []
    ).filter(
      (step) => step.kind !== "status" || step.status === "report_ready",
    );
  const steps = await history(lab, bookingId);
  check(
    "the history shows each upload, the note and who signed it off",
    steps.map((step) => step.kind).join() ===
      "report_uploaded,report_returned,report_uploaded,report_signed_off" &&
      steps[0].actor_name === "Tech Person" &&
      steps[1].note === "Wrong name\non page 2" &&
      steps[1].actor_name === "Path Person" &&
      steps[3].actor_name === "Path Person" &&
      steps[3].actor_role === "pathologist",
  );

  const collector = await staffOf("collector", "Collector Person");
  const collectorSteps = await history(collector, bookingId);
  check(
    "a collector sees the report steps but not the note, which can hold results",
    collectorSteps.some((step) => step.kind === "report_returned") &&
      collectorSteps.every((step) => step.note === null),
  );

  // A report published before sign-off keeps its plain step, with no upload.
  const legacyId = await processing();
  await db.query(
    `insert into public.lab_reports (
       booking_id, lab_id, patient_id, care_recipient_id, version, storage_path,
       created_at, released_at
     ) values (
       $1::uuid, $2::uuid, $3::uuid, $4::uuid, 1,
       $2::text || '/' || $1::text || '/' || gen_random_uuid() || '.pdf',
       now() - interval '1 day', now() - interval '1 day'
     )`,
    [legacyId, lab.id, patient.id, selfId],
  );
  await db.query(
    `update public.lab_bookings set status = 'report_ready' where id = $1`,
    [legacyId],
  );
  check(
    "an earlier report reads as released, not signed off",
    (await history(lab, legacyId)).map((step) => step.kind).join() === "status",
  );

  // A signer uploading signs straight away, so nobody else is told.
  await saveSigner(lab, pathologist.id, "Dr Ayesha Khan", "MBBS");
  const ownBooking = await processing();
  const before = await noticesOf(secondPathologist.id, "lab_report_to_sign");
  const own = await upload(pathologist, ownBooking, false);
  succeeded(
    "a pathologist uploads and signs off their own",
    await signOff(pathologist, idOf(own), await checkedSignedCopy(idOf(own))),
  );
  check(
    "without telling the other signers",
    (await noticesOf(secondPathologist.id, "lab_report_to_sign")) === before,
  );

  // If that sign-off fails, the uploader tells the other signers after all.
  const ownFailed = idOf(await upload(pathologist, await processing(), false));
  const announce = (caller, reportId) =>
    rpc(caller, "announce_lab_report", { p_report_id: reportId });
  refused(
    "only the uploader announces their report",
    await announce(technician, ownFailed),
    "report_not_pending",
  );
  refused(
    "announcing needs two-factor",
    await announce({ ...pathologist, aal: "aal1" }, ownFailed),
    "second_factor_required",
  );
  refused(
    "the front desk can't announce reports",
    inCaller(await announce(frontDesk, ownFailed)),
    "not_permitted",
  );
  succeeded(
    "the uploader announces it",
    await announce(pathologist, ownFailed),
  );
  check(
    "and the other signers are told",
    (await noticesOf(secondPathologist.id, "lab_report_to_sign")) ===
      before + 1,
  );
  refused(
    "a released report isn't announced",
    await announce(pathologist, idOf(own)),
    "report_not_pending",
  );

  // Leaving processing sets a waiting report aside ------------------------------
  const redoId = await processing();
  const pendingId = idOf(await upload(technician, redoId));
  succeeded(
    "a new sample is asked for while a report waits",
    await rpc(pathologist, "move_lab_booking", {
      p_booking_id: redoId,
      p_from_status: "processing",
      p_to_status: "recollection_needed",
      p_reason: "sample_haemolysed",
      p_note: null,
    }),
  );
  const retired = await reportRow(pendingId);
  check(
    "the waiting report is set aside, not sent back",
    retired.replaced_at !== null && retired.returned_at === null,
  );
  // As if it hadn't been: the booking moved on but the report still waits.
  await db.query(
    `update public.lab_reports set replaced_at = null where id = $1`,
    [pendingId],
  );
  refused(
    "a report whose booking moved on can't be signed",
    await signOff(pathologist, pendingId, await checkedSignedCopy(pendingId)),
    "status_changed",
  );

  // Twenty versions at most.
  const busyId = await processing();
  await db.query(
    `insert into public.lab_reports (
       booking_id, lab_id, patient_id, care_recipient_id, version, storage_path, replaced_at
     )
     select $1::uuid, $2::uuid, $3::uuid, $4::uuid, v,
       $2::text || '/' || $1::text || '/' || gen_random_uuid() || '.pdf', now()
     from generate_series(1, 20) v`,
    [busyId, lab.id, patient.id, selfId],
  );
  refused(
    "a booking takes twenty uploads at most",
    await upload(technician, busyId),
    "too_many_versions",
  );

  // A role that can't sign drops the details.
  await saveSigner(lab, secondPathologist.id, "Dr Second", "MBBS");
  succeeded(
    "a pathologist is made a technician",
    await rpc(lab, "set_lab_staff_role", {
      p_user_id: secondPathologist.id,
      p_role: "technician",
    }),
  );
  check(
    "and loses their sign-off details",
    (
      await db.query(
        `select signer_name, signer_title from public.lab_members where user_id = $1`,
        [secondPathologist.id],
      )
    ).rows[0]?.signer_name === null,
  );
}

async function testLabReportCorrections({ patient, secondPatient }) {
  section("Corrected reports (LAB-18)");

  const server = { role: "service_role" };
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const doctor = await createDoctor();
  const visit = await startedVisit(doctor, patient);
  const orderId = idOf(
    await rpc(doctor, "save_lab_order", {
      p_appointment_id: visit,
      p_test_ids: ["cbc"],
      p_priority: "routine",
    }),
  );
  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  const testId = idOf(
    await rpc(lab, "save_lab_test", {
      p_test_type_id: "cbc",
      p_price: 1000,
      p_turnaround_hours: 24,
      p_home_collection: false,
      p_preparation: null,
      p_listed: true,
    }),
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  const bookingId = idOf(
    await rpc(patient, "book_lab_test", {
      p_request_id: randomUUID(),
      p_lab_id: lab.id,
      p_lab_test_ids: [testId],
      p_package_ids: [],
      p_collection: "lab",
      p_visit_date: today,
      p_slot_starts_at: null,
      p_address_id: null,
      p_care_recipient_id: null,
      p_lab_order_id: orderId,
    }),
  );
  for (const [from, to] of [
    ["booked", "sample_collected"],
    ["sample_collected", "processing"],
  ]) {
    await rpc(lab, "move_lab_booking", {
      p_booking_id: bookingId,
      p_from_status: from,
      p_to_status: to,
      p_reason: null,
      p_note: null,
    });
  }
  const checkedPath = async () => {
    const path = `${lab.id}/${bookingId}/${randomUUID()}.pdf`;
    await rpc(server, "mark_upload_checked", {
      p_bucket: "lab-reports",
      p_path: path,
      p_owner_id: lab.id,
    });
    return path;
  };
  const correct = async (caller, reason, id = bookingId) =>
    rpc(caller, "publish_lab_correction", {
      p_booking_id: id,
      p_path: await checkedPath(),
      p_reason: reason,
      p_notify_signers: true,
    });
  const reportRow = async (id) =>
    (await db.query(`select * from public.lab_reports where id = $1`, [id]))
      .rows[0];
  const noticesOf = async (userId, kind) =>
    (
      await db.query(
        `select count(*)::int as n from public.notifications where user_id = $1 and kind = $2`,
        [userId, kind],
      )
    ).rows[0].n;
  const visibleTo = async (caller) =>
    (
      (
        await as(
          caller,
          `select id from public.lab_reports where booking_id = $1 order by version`,
          [bookingId],
        )
      ).data ?? []
    ).map((row) => row.id);
  const toReview = async () =>
    (await rpc(doctor, "count_lab_results_to_review")).data?.[0]
      ?.count_lab_results_to_review;

  refused(
    "a report still being processed can't be corrected",
    await correct(lab, "Wrong units"),
    "status_changed",
  );

  const firstId = idOf(
    await rpc(lab, "publish_lab_report", {
      p_booking_id: bookingId,
      p_path: await checkedPath(),
    }),
  );
  await signOffReport(lab, firstId);
  await rpc(doctor, "review_lab_result", {
    p_booking_id: bookingId,
    p_comment: null,
  });
  check("the doctor has reviewed the first report", (await toReview()) === 0);

  refused(
    "correcting needs a second factor",
    await correct({ ...lab, aal: "aal1" }, "Wrong units"),
    "second_factor_required",
  );
  refused(
    "a correction needs a reason",
    await correct(lab, "  "),
    "invalid_reason",
  );
  refused(
    "in letters the stamp can print",
    await correct(lab, "غلط نتیجہ"),
    "invalid_reason",
  );
  refused(
    "of 200 characters or fewer",
    await correct(lab, "x".repeat(201)),
    "invalid_reason",
  );
  refused(
    "another lab can't correct it",
    await correct(otherLab, "Wrong units"),
    "booking_not_found",
  );

  const correction = await correct(
    lab,
    "  Potassium was\nentered in the wrong units ",
  );
  succeeded("the lab uploads a correction", correction);
  const correctionId = idOf(correction);
  const pending = await reportRow(correctionId);
  check(
    "it names the report it corrects and the reason, on one line, and waits for sign-off",
    pending.corrects_report_id === firstId &&
      pending.correction_reason ===
        "Potassium was entered in the wrong units" &&
      pending.version === 2 &&
      pending.released_at === null,
  );
  const status = async () =>
    (
      await db.query(`select status from public.lab_bookings where id = $1`, [
        bookingId,
      ])
    ).rows[0].status;
  check(
    "the booking stays report ready, and the patient and doctor still read only the first report",
    (await status()) === "report_ready" &&
      (await visibleTo(patient)).join() === firstId &&
      (await visibleTo(doctor)).join() === firstId &&
      (await visibleTo(secondPatient)).length === 0,
  );
  refused(
    "only one correction waits at a time",
    await correct(lab, "Another fix"),
    "report_awaiting_sign_off",
  );
  succeeded(
    "the doctor can still review while a correction waits",
    await rpc(doctor, "review_lab_result", {
      p_booking_id: bookingId,
      p_comment: "Looks fine",
    }),
  );
  check(
    "without marking the waiting correction reviewed",
    (await reportRow(correctionId)).reviewed_at === null,
  );

  succeeded(
    "a signer sends the correction back",
    await rpc(lab, "return_lab_report", {
      p_report_id: correctionId,
      p_note: "Attach the right file",
    }),
  );
  check(
    "the first report stays current and the booking report ready",
    (await reportRow(firstId)).replaced_at === null &&
      (await status()) === "report_ready",
  );

  const secondId = idOf(await correct(lab, "Potassium units corrected"));
  const patientNotices = await noticesOf(
    patient.id,
    "lab_booking_report_ready",
  );
  const doctorReady = await noticesOf(doctor.id, "lab_result_ready");
  succeeded("the correction is signed off", await signOffReport(lab, secondId));
  const released = await reportRow(secondId);
  const replaced = await reportRow(firstId);
  check(
    "it's released and the first report is marked replaced, not deleted",
    released.released_at !== null &&
      replaced.replaced_at !== null &&
      replaced.released_at !== null &&
      (await status()) === "report_ready",
  );
  check(
    "the patient and the doctor can still open both",
    (await visibleTo(patient)).join() === `${firstId},${secondId}` &&
      (await visibleTo(doctor)).join() === `${firstId},${secondId}`,
  );
  check(
    "the patient and the doctor are told it was corrected, not that it's ready",
    (await noticesOf(patient.id, "lab_booking_report_corrected")) === 1 &&
      (await noticesOf(doctor.id, "lab_result_corrected")) === 1 &&
      (await noticesOf(patient.id, "lab_booking_report_ready")) ===
        patientNotices &&
      (await noticesOf(doctor.id, "lab_result_ready")) === doctorReady,
  );
  check(
    "the corrected report is back in the doctor's inbox",
    (await toReview()) === 1,
  );
  const inboxRow = (
    await rpc(doctor, "get_lab_results_inbox", { p_reviewed: false })
  ).data?.[0];
  check(
    "with the reason and the report it replaced",
    inboxRow?.report_id === secondId &&
      inboxRow.correction_reason === "Potassium units corrected" &&
      inboxRow.previous_report_id === firstId,
  );
  const orderRow = (
    await rpc(doctor, "get_lab_order_bookings", { p_appointment_id: visit })
  ).data?.[0];
  check(
    "the visit's lab tests show the corrected report",
    orderRow?.report_id === secondId &&
      orderRow.correction_reason === "Potassium units corrected" &&
      orderRow.previous_report_id === firstId &&
      orderRow.reviewed_at === null,
  );
  const review = async () =>
    (
      await db.query(
        `select comment, commented_at from public.lab_result_reviews where booking_id = $1`,
        [bookingId],
      )
    ).rows[0];
  const before = await review();
  check(
    "the comment predates the corrected report, so the patient's screens hide it",
    before.comment === "Looks fine" &&
      new Date(before.commented_at) < new Date(released.released_at),
  );
  const commentNotices = await noticesOf(patient.id, "lab_result_comment");
  succeeded(
    "the doctor reviews the corrected report, keeping the comment",
    await rpc(doctor, "review_lab_result", {
      p_booking_id: bookingId,
      p_comment: "Looks fine",
    }),
  );
  const after = await review();
  check(
    "which dates the comment again and tells the patient",
    new Date(after.commented_at) >= new Date(released.released_at) &&
      (await noticesOf(patient.id, "lab_result_comment")) ===
        commentNotices + 1 &&
      (await reportRow(secondId)).reviewed_at !== null,
  );
  succeeded(
    "saving it again changes nothing",
    await rpc(doctor, "review_lab_result", {
      p_booking_id: bookingId,
      p_comment: "Looks fine",
    }),
  );
  check(
    "no new date or notice",
    (await review()).commented_at.getTime() === after.commented_at.getTime() &&
      (await noticesOf(patient.id, "lab_result_comment")) ===
        commentNotices + 1,
  );
  const history = (
    await rpc(lab, "get_lab_booking_history", { p_booking_id: bookingId })
  ).data;
  check(
    "the lab's history shows each correction upload, the one sent back and the release",
    history?.filter((row) => row.kind === "correction_uploaded").length === 2 &&
      history.some(
        (row) =>
          row.kind === "report_returned" &&
          row.note === "Attach the right file",
      ) &&
      history.some(
        (row) =>
          row.kind === "report_corrected" &&
          row.note === "Potassium units corrected",
      ) &&
      history.filter((row) => row.kind === "report_signed_off").length === 1,
  );
  check(
    "the correction is audited, ids only",
    (
      await db.query(
        `select details from public.audit_log
         where action = 'lab_report.corrected' and target_id = $1`,
        [bookingId],
      )
    ).rows[0]?.details?.corrects === firstId,
  );

  await db.query(`update public.lab_reports set version = 20 where id = $1`, [
    secondId,
  ]);
  refused(
    "a booking keeps at most 20 versions",
    await correct(lab, "One more fix"),
    "too_many_versions",
  );
}

async function testLabCollectorDay({ patient }) {
  section("Collector's day and cash (LAB-21)");

  const server = { role: "service_role" };
  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  async function staffOf(labUser, role) {
    const user = await createUser("lab", { confirmed: false });
    succeeded(
      `the admin adds a ${role}`,
      await rpc(labUser, "add_lab_staff", { p_user_id: user.id, p_role: role }),
    );
    succeeded(
      "they accept",
      await rpc(server, "accept_lab_invite", { p_user_id: user.id }),
    );
    return user;
  }
  const collector = await staffOf(lab, "collector");
  const secondCollector = await staffOf(lab, "collector");
  const frontDesk = await staffOf(lab, "front_desk");
  const pathologist = await staffOf(lab, "pathologist");
  const otherCollector = await staffOf(otherLab, "collector");

  const selfId = (
    await db.query(
      `select id from public.care_recipients
       where account_id = $1 and relation = 'self'`,
      [patient.id],
    )
  ).rows[0].id;
  // A confirmed booking, written as the database owner: cash unless online,
  // today unless `daysAhead`.
  const visit = async (
    labUser,
    {
      collection = "home",
      status = "booked",
      online = false,
      daysAhead = 0,
    } = {},
  ) =>
    (
      await db.query(
        `insert into public.lab_bookings (
           request_id, patient_id, care_recipient_id, lab_id, status, collection,
           visit_date, slot_starts_at, slot_ends_at, lab_name, lab_address,
           lab_phone, patient_name, care_recipient_name, care_recipient_relation,
           street_address, area, city, contact_phone, subtotal, total, confirmed_at,
           payment_method, payment_status, payment_due_at
         ) values (
           gen_random_uuid(), $1, $2, $3, $4, $5,
           (now() at time zone 'Asia/Karachi')::date + $7::int,
           case when $5 = 'home' then now() + make_interval(days => $7::int, hours => 1) end,
           case when $5 = 'home' then now() + make_interval(days => $7::int, hours => 2) end,
           'Sql Lab', 'Lahore', '+923000000000', 'Sql Patient', 'Sql Patient',
           'self',
           case when $5 = 'home' then 'House 1' end,
           case when $5 = 'home' then 'Model Town' end,
           case when $5 = 'home' then 'Lahore' end,
           case when $5 = 'home' then '+923001234567' end,
           1200, 1200, now(),
           case when $6 then 'online' else 'cash' end,
           case when $6 then 'paid' else 'unpaid' end,
           case when $6 then now() end
         ) returning id`,
        [patient.id, selfId, labUser.id, status, collection, online, daysAhead],
      )
    ).rows[0].id;
  const assign = (bookingId, collectorId) =>
    rpc(lab, "assign_lab_collector", {
      p_booking_id: bookingId,
      p_collector_id: collectorId,
    });
  const booking = async (id) =>
    (await db.query(`select * from public.lab_bookings where id = $1`, [id]))
      .rows[0];
  const cashRow = async (id) =>
    (
      await db.query(
        `select * from public.lab_cash_payments where booking_id = $1`,
        [id],
      )
    ).rows[0];
  const collect = (caller, id, cash, from = "booked") =>
    rpc(caller, "collect_lab_booking", {
      p_booking_id: id,
      p_from_status: from,
      p_cash_amount: cash,
    });
  const recordCash = (caller, id, amount = 1200) =>
    rpc(caller, "record_lab_cash", { p_booking_id: id, p_amount: amount });
  // Raised by the private helper both functions share.
  const inPrivate = (result) => ({ ...result, fn: "record_lab_cash" });

  const cashHome = await visit(lab);
  const onlineHome = await visit(lab, { online: true });
  const secondHome = await visit(lab);
  const tomorrowHome = await visit(lab, { daysAhead: 1 });
  const labVisit = await visit(lab, { collection: "lab" });
  const cancelled = await visit(lab, { collection: "lab" });
  succeeded(
    "the lab cancels a visit",
    await rpc(lab, "move_lab_booking", {
      p_booking_id: cancelled,
      p_from_status: "booked",
      p_to_status: "cancelled",
      p_reason: "patient_request",
    }),
  );
  const otherLabVisit = await visit(otherLab, { collection: "lab" });
  for (const [id, person] of [
    [cashHome, collector],
    [onlineHome, collector],
    [tomorrowHome, collector],
    [secondHome, secondCollector],
  ])
    succeeded(
      "the front desk's admin assigns a visit",
      await assign(id, person.id),
    );

  // Collecting with the cash
  refused(
    "collecting needs a second factor",
    await collect({ ...collector, aal: "aal1" }, cashHome, 1200),
    "second_factor_required",
  );
  refused(
    "a pathologist can't collect",
    { ...(await collect(pathologist, cashHome, 1200)), fn: "lab_caller" },
    "not_permitted",
  );
  refused(
    "a collector can't collect another collector's home visit",
    { ...(await collect(collector, secondHome, 1200)), fn: "lab_booking_for" },
    "booking_not_found",
  );
  refused(
    "the amount must be the booking's total",
    inPrivate(await collect(collector, cashHome, 1000)),
    "amount_changed",
  );
  check(
    "a refused amount leaves the sample uncollected too",
    (await booking(cashHome)).status === "booked" && !(await cashRow(cashHome)),
  );
  refused(
    "a visit isn't collected before its day",
    {
      ...(await collect(collector, tomorrowHome, 1200)),
      fn: "move_lab_booking",
    },
    "too_early",
  );
  succeeded(
    "the collector collects and takes the cash in one step",
    await collect(collector, cashHome, 1200),
  );
  {
    const row = await booking(cashHome);
    const cash = await cashRow(cashHome);
    check(
      "the booking is collected and paid, and the cash is theirs on today's date",
      row.status === "sample_collected" &&
        row.payment_status === "paid" &&
        cash?.amount === 1200 &&
        cash.received_by === collector.id,
    );
  }
  refused(
    "cash can't be taken twice",
    await recordCash(collector, cashHome),
    "already_paid",
  );
  refused(
    "an online booking has no cash to take",
    inPrivate(await collect(collector, onlineHome, 1200)),
    "not_cash",
  );
  check(
    "a refused cash step undoes the collection",
    (await booking(onlineHome)).status === "booked",
  );
  succeeded(
    "an online visit is collected with no cash",
    await collect(collector, onlineHome, null),
  );

  // Cash at the counter
  refused(
    "recording cash needs a second factor",
    await recordCash({ ...frontDesk, aal: "aal1" }, labVisit),
    "second_factor_required",
  );
  refused(
    "recording cash needs a booking",
    await recordCash(frontDesk, null),
    "booking_not_found",
  );
  refused(
    "a cancelled booking takes no cash",
    await recordCash(frontDesk, cancelled),
    "not_payable",
  );
  refused(
    "another lab's booking isn't found",
    { ...(await recordCash(frontDesk, otherLabVisit)), fn: "lab_booking_for" },
    "booking_not_found",
  );
  refused(
    "another lab's collector can't record this lab's cash",
    { ...(await recordCash(otherCollector, labVisit)), fn: "lab_booking_for" },
    "booking_not_found",
  );
  succeeded(
    "the front desk records cash for a lab visit before the sample",
    await recordCash(frontDesk, labVisit),
  );
  check(
    "the lab visit is paid and still booked",
    (await booking(labVisit)).payment_status === "paid" &&
      (await booking(labVisit)).status === "booked",
  );
  denied(
    "nobody writes cash rows directly",
    await as(
      frontDesk,
      `insert into public.lab_cash_payments (booking_id, lab_id, amount, received_day)
       values ($1, $2, 1, current_date)`,
      [secondHome, lab.id],
    ),
  );

  // Who reads cash
  const cashSeen = async (caller) =>
    (await as(caller, `select booking_id from public.lab_cash_payments`, []))
      .data?.length ?? -1;
  check(
    "a collector reads their own cash, the front desk all of it, the patient none",
    (await cashSeen(collector)) === 1 &&
      (await cashSeen(secondCollector)) === 0 &&
      (await cashSeen(frontDesk)) === 2 &&
      (await cashSeen(patient)) === 0,
  );
  check(
    "the second factor guards cash rows",
    (await cashSeen({ ...frontDesk, aal: "aal1" })) === 0,
  );

  // The day's summary
  const today = (
    await db.query(
      `select (now() at time zone 'Asia/Karachi')::date::text as d`,
    )
  ).rows[0].d;
  const summary = (caller, day = today) =>
    rpc(caller, "get_lab_cash_summary", { p_day: day });
  refused(
    "the summary needs a second factor",
    await summary({ ...collector, aal: "aal1" }),
    "second_factor_required",
  );
  refused(
    "the summary needs a day",
    await summary(collector, null),
    "invalid_day",
  );
  refused(
    "a pathologist has no cash summary",
    { ...(await summary(pathologist)), fn: "lab_caller" },
    "not_permitted",
  );
  {
    const { data } = await summary(collector);
    check(
      "a collector sees only their own line: 2 visits, 2 collected, Rs 1,200 cash",
      data?.length === 1 &&
        data[0].user_id === collector.id &&
        data[0].visits === 2 &&
        data[0].collected === 2 &&
        data[0].cash_count === 1 &&
        Number(data[0].cash_total) === 1200,
      JSON.stringify(data),
    );
  }
  {
    const { data } = await summary(frontDesk);
    const line = (id) => data?.find((row) => row.user_id === id);
    check(
      "the front desk sees everyone, counter cash included",
      data?.length === 3 &&
        line(secondCollector.id)?.visits === 1 &&
        line(secondCollector.id)?.collected === 0 &&
        line(frontDesk.id)?.cash_count === 1 &&
        line(frontDesk.id)?.visits === 0 &&
        line(collector.id)?.full_name !== undefined,
      JSON.stringify(data),
    );
  }

  // History
  const { data: history } = await rpc(lab, "get_lab_booking_history", {
    p_booking_id: cashHome,
  });
  const cashStep = history?.find((step) => step.kind === "cash_received");
  check(
    "the booking's history shows who took the cash and how much",
    cashStep?.note === "1200" &&
      cashStep.actor === "staff" &&
      cashStep.actor_role === "collector",
    JSON.stringify(cashStep),
  );
  await db.query(`delete from auth.users where id = $1`, [frontDesk.id]);
  const { data: afterDelete } = await rpc(lab, "get_lab_booking_history", {
    p_booking_id: labVisit,
  });
  const orphan = afterDelete?.find((step) => step.kind === "cash_received");
  check(
    "a deleted account keeps the cash, shown as a former staff member",
    (await cashRow(labVisit))?.received_by === null &&
      orphan?.actor === "staff" &&
      orphan.actor_name === null,
    JSON.stringify(orphan),
  );

  // Money records outlive the patient's account.
  const before = (await summary(lab)).data;
  await db.query(`delete from auth.users where id = $1`, [patient.id]);
  const after = (await summary(lab)).data;
  const total = (rows) =>
    (rows ?? []).reduce((sum, row) => sum + Number(row.cash_total), 0);
  check(
    "a patient deleting their account leaves the lab's cash records",
    Number(
      (
        await db.query(
          `select count(*) from public.lab_cash_payments where lab_id = $1`,
          [lab.id],
        )
      ).rows[0].count,
    ) === 2 &&
      total(before) === 2400 &&
      total(after) === 2400,
    `${total(before)} -> ${total(after)}`,
  );
}

async function testLabTurnaround({ patient }) {
  section("Turnaround (LAB-19)");

  const server = { role: "service_role" };
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const lab = await createLab({ status: "approved" });
  const collector = await createUser("lab", { confirmed: false });
  await rpc(lab, "add_lab_staff", {
    p_user_id: collector.id,
    p_role: "collector",
  });
  await rpc(server, "accept_lab_invite", { p_user_id: collector.id });

  const testOf = async (typeId, hours) =>
    (
      await db.query(
        `insert into public.lab_tests (lab_id, test_type_id, price, turnaround_hours)
         values ($1, $2, 500, $3) returning id`,
        [lab.id, typeId, hours],
      )
    ).rows[0].id;
  const cbc = await testOf("cbc", 24);
  const urine = await testOf("urine-re", 72);
  const packageId = (
    await db.query(
      `insert into public.lab_packages (lab_id, name, price) values ($1, 'Tat Package', 900)
       returning id`,
      [lab.id],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.lab_package_items (package_id, lab_id, lab_test_id)
     values ($1, $2, $3)`,
    [packageId, lab.id, urine],
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  const booked = await rpc(patient, "book_lab_test", {
    p_request_id: randomUUID(),
    p_lab_id: lab.id,
    p_lab_test_ids: [cbc],
    p_package_ids: [packageId],
    p_collection: "lab",
    p_visit_date: today,
    p_slot_starts_at: null,
    p_address_id: null,
    p_care_recipient_id: null,
    p_lab_order_id: null,
  });
  succeeded("the patient books a test and a package", booked);
  const bookingId = idOf(booked);

  const items = async () =>
    (
      await db.query(
        `select package_id is not null as package, turnaround_hours
         from public.lab_booking_items where booking_id = $1 order by 1`,
        [bookingId],
      )
    ).rows;
  const clock = async () =>
    (
      await db.query(
        `select turnaround_started_at, report_due_at, reported_at,
                extract(epoch from report_due_at - turnaround_started_at) / 3600 as hours
         from public.lab_bookings where id = $1`,
        [bookingId],
      )
    ).rows[0];
  const move = (from, to, reason = null) =>
    rpc(lab, "move_lab_booking", {
      p_booking_id: bookingId,
      p_from_status: from,
      p_to_status: to,
      p_reason: reason,
      p_note: null,
    });

  const kept = await items();
  check(
    "each item keeps its promised hours: the test's, the package's slowest",
    kept[0]?.turnaround_hours === 24 && kept[1]?.turnaround_hours === 72,
    JSON.stringify(kept),
  );
  await db.query(
    `update public.lab_tests set turnaround_hours = 6 where id = any($1)`,
    [[cbc, urine]],
  );
  check(
    "a later catalog change doesn't change a booking's promise",
    (await items()).every((item) => item.turnaround_hours >= 24),
  );
  check(
    "no clock runs before the sample is taken",
    (await clock()).report_due_at === null,
  );

  await move("booked", "sample_collected");
  let now = await clock();
  check(
    "collecting starts the clock at the slowest item",
    now.turnaround_started_at !== null && Number(now.hours) === 72,
    String(now.hours),
  );
  const seen = await as(
    patient,
    `select report_due_at from public.lab_bookings where id = $1`,
    [bookingId],
  );
  check(
    "the patient reads when to expect the report",
    seen.data?.[0]?.report_due_at !== null &&
      seen.data?.[0]?.report_due_at !== undefined,
  );
  denied(
    "the lab can't move the due time itself",
    await as(
      lab,
      `update public.lab_bookings set report_due_at = now() + interval '900 hours'
       where id = $1`,
      [bookingId],
    ),
  );

  await move("sample_collected", "recollection_needed", "sample_clotted");
  now = await clock();
  check(
    "asking for a new sample stops the clock",
    now.report_due_at === null && now.turnaround_started_at === null,
  );
  await move("recollection_needed", "sample_collected");
  check("the new sample starts it again", Number((await clock()).hours) === 72);
  await move("sample_collected", "processing");

  const summary = async (caller = lab, days = 30) =>
    rpc(caller, "get_lab_turnaround", { p_days: days });
  refused(
    "a patient can't read a lab's record",
    await summary(patient),
    "not_lab",
  );
  refused(
    "a collector can't read the lab's record",
    await summary(collector),
    "not_permitted",
  );
  refused(
    "the record needs a second factor",
    await summary({ ...lab, aal: "aal1" }),
    "second_factor_required",
  );
  check(
    "nothing is overdue while within the promise",
    (await summary()).data?.[0]?.overdue === 0,
  );
  await db.query(
    `update public.lab_bookings
     set turnaround_started_at = now() - interval '80 hours',
         report_due_at = now() - interval '8 hours'
     where id = $1`,
    [bookingId],
  );
  check(
    "a sample past its promise counts as overdue",
    (await summary()).data?.[0]?.overdue === 1,
  );

  const path = `${lab.id}/${bookingId}/${randomUUID()}.pdf`;
  await rpc(server, "mark_upload_checked", {
    p_bucket: "lab-reports",
    p_path: path,
    p_owner_id: lab.id,
  });
  const reportId = idOf(
    await rpc(lab, "publish_lab_report", {
      p_booking_id: bookingId,
      p_path: path,
    }),
  );
  check(
    "a report waiting for sign-off isn't released yet",
    (await clock()).reported_at === null,
  );
  await signOffReport(lab, reportId);
  now = await clock();
  check("releasing the report records when", now.reported_at !== null);

  const record = (await summary()).data?.[0];
  check(
    "the record counts the late report and its hours",
    record?.overdue === 0 &&
      record?.reported === 1 &&
      record?.timed === 1 &&
      record?.on_time === 0 &&
      Number(record?.median_hours) >= 79,
    JSON.stringify(record),
  );
  await db.query(
    `update public.lab_bookings set report_due_at = now() + interval '1 hour'
     where id = $1`,
    [bookingId],
  );
  check(
    "a report before its due time counts as on time",
    (await summary()).data?.[0]?.on_time === 1,
  );
  check(
    "the record's window is bounded",
    (await summary(lab, 100000)).data?.[0]?.reported === 1,
  );
}

async function testLabOverview({ patient }) {
  section("Lab overview (LAB-09)");

  const server = { role: "service_role" };
  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  async function staffOf(labUser, role) {
    const user = await createUser("lab", { confirmed: false });
    await rpc(labUser, "add_lab_staff", { p_user_id: user.id, p_role: role });
    await rpc(server, "accept_lab_invite", { p_user_id: user.id });
    return user;
  }
  const collector = await staffOf(lab, "collector");
  const technician = await staffOf(lab, "technician");
  const frontDesk = await staffOf(lab, "front_desk");

  const selfId = (
    await db.query(
      `select id from public.care_recipients
       where account_id = $1 and relation = 'self'`,
      [patient.id],
    )
  ).rows[0].id;
  const visit = async (
    labUser,
    {
      collection = "lab",
      status = "booked",
      daysAhead = 0,
      confirmed = true,
    } = {},
  ) =>
    (
      await db.query(
        `insert into public.lab_bookings (
           request_id, patient_id, care_recipient_id, lab_id, status, collection,
           visit_date, slot_starts_at, slot_ends_at, lab_name, lab_address,
           lab_phone, patient_name, care_recipient_name, care_recipient_relation,
           street_address, area, city, contact_phone, subtotal, total, confirmed_at,
           payment_method, payment_status, payment_due_at
         ) values (
           gen_random_uuid(), $1, $2, $3, $4, $5,
           (now() at time zone 'Asia/Karachi')::date + $6::int,
           case when $5 = 'home' then now() + make_interval(days => $6::int, hours => 1) end,
           case when $5 = 'home' then now() + make_interval(days => $6::int, hours => 2) end,
           'Sql Lab', 'Lahore', '+923000000000', 'Sql Patient', 'Sql Patient',
           'self',
           case when $5 = 'home' then 'House 1' end,
           case when $5 = 'home' then 'Model Town' end,
           case when $5 = 'home' then 'Lahore' end,
           case when $5 = 'home' then '+923001234567' end,
           1200, 1200, case when $7 then now() end,
           case when $7 then 'cash' else 'online' end, 'unpaid',
           case when $7 then null else now() + interval '15 minutes' end
         ) returning id`,
        [
          patient.id,
          selfId,
          labUser.id,
          status,
          collection,
          daysAhead,
          confirmed,
        ],
      )
    ).rows[0].id;
  const move = (id, from, to, reason = null) =>
    rpc(lab, "move_lab_booking", {
      p_booking_id: id,
      p_from_status: from,
      p_to_status: to,
      p_reason: reason,
      p_note: null,
    });

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  const overview = async (caller = lab, day = today) =>
    rpc(caller, "get_lab_overview", { p_day: day });

  refused(
    "a patient can't read a lab's overview",
    { ...(await overview(patient)), fn: "lab_caller" },
    "not_lab",
  );
  refused(
    "the overview needs a second factor",
    await overview({ ...lab, aal: "aal1" }),
    "second_factor_required",
  );
  refused("the overview needs a day", await overview(lab, null), "invalid_day");
  const empty = (await overview()).data?.[0];
  check(
    "a new lab's overview is empty",
    empty?.to_collect === 0 &&
      empty?.in_lab === 0 &&
      empty?.unassigned === 0 &&
      empty?.to_sign === 0 &&
      Array.isArray(empty?.day_counts) &&
      empty.day_counts.length === 0,
    JSON.stringify(empty),
  );

  await visit(lab);
  const cancelled = await visit(lab);
  succeeded(
    "the lab cancels a visit",
    await move(cancelled, "booked", "cancelled", "patient_request"),
  );
  await visit(lab, { collection: "home" });
  const assignedHome = await visit(lab, { collection: "home" });
  succeeded(
    "the lab sends the collector on a home visit",
    await rpc(lab, "assign_lab_collector", {
      p_booking_id: assignedHome,
      p_collector_id: collector.id,
    }),
  );
  await visit(lab, { collection: "home", daysAhead: 1 });
  // Held while the patient pays online.
  await visit(lab, { status: "awaiting_payment", confirmed: false });
  const inLab = await visit(lab, { status: "sample_collected", daysAhead: -1 });
  const redo = await visit(lab, { status: "sample_collected", daysAhead: -1 });
  succeeded(
    "the lab asks for a new sample",
    await move(
      redo,
      "sample_collected",
      "recollection_needed",
      "sample_clotted",
    ),
  );
  await visit(otherLab);
  await visit(otherLab, { status: "processing" });

  const count = (row, collection, status) =>
    row?.day_counts?.find(
      (entry) => entry.collection === collection && entry.status === status,
    )?.count ?? 0;
  const all = (await overview()).data?.[0];
  check(
    "the day counts each kind of visit by status",
    count(all, "lab", "booked") === 1 &&
      count(all, "lab", "cancelled") === 1 &&
      count(all, "home", "booked") === 2,
    JSON.stringify(all?.day_counts),
  );
  check(
    "a booking held for payment isn't counted",
    all?.day_counts?.reduce((sum, entry) => sum + entry.count, 0) === 4,
  );
  check(
    "open lists count every day, and only this lab",
    all?.to_collect === 5 &&
      all?.recollection_needed === 1 &&
      all?.in_lab === 1,
    JSON.stringify(all),
  );
  check(
    "home visits today with nobody sent are counted",
    all?.unassigned === 1,
  );

  const mine = (await overview(collector)).data?.[0];
  check(
    "a collector counts lab visits and only their own home visits",
    count(mine, "lab", "booked") === 1 &&
      count(mine, "home", "booked") === 1 &&
      mine?.to_collect === 3,
    JSON.stringify(mine),
  );
  check(
    "a collector doesn't see assignments, reports or overdue samples",
    mine?.unassigned === null &&
      mine?.to_sign === null &&
      mine?.overdue === null,
  );
  check("nothing is overdue yet", all?.overdue === 0);
  await db.query(
    `update public.lab_bookings
     set turnaround_started_at = now() - interval '30 hours',
         report_due_at = now() - interval '6 hours'
     where id = $1`,
    [inLab],
  );
  check(
    "a sample past its promised time counts as overdue",
    (await overview()).data?.[0]?.overdue === 1,
  );
  check(
    "the front desk sees what's unassigned",
    (await overview(frontDesk)).data?.[0]?.unassigned === 1,
  );
  check(
    "a technician sees reports but not assignments",
    (await overview(technician)).data?.[0]?.unassigned === null &&
      (await overview(technician)).data?.[0]?.to_sign === 0,
  );
  check(
    "another day counts that day's visits",
    count(
      (
        await overview(
          lab,
          new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10),
        )
      ).data?.[0],
      "home",
      "booked",
    ) === 1,
  );

  succeeded(
    "the lab starts processing",
    await move(inLab, "sample_collected", "processing"),
  );
  const path = `${lab.id}/${inLab}/${randomUUID()}.pdf`;
  await rpc(server, "mark_upload_checked", {
    p_bucket: "lab-reports",
    p_path: path,
    p_owner_id: lab.id,
  });
  succeeded(
    "a technician uploads a report",
    await rpc(technician, "publish_lab_report", {
      p_booking_id: inLab,
      p_path: path,
    }),
  );
  const waiting = (await overview()).data?.[0];
  check(
    "a report waiting for sign-off is counted, with when it came",
    waiting?.to_sign === 1 && waiting?.oldest_to_sign_at !== null,
    JSON.stringify(waiting),
  );
  check(
    "another lab's overview stays its own",
    (await overview(otherLab)).data?.[0]?.to_sign === 0 &&
      (await overview(otherLab)).data?.[0]?.in_lab === 1,
  );
}

async function testLabReportVerification({ patient, secondPatient }) {
  section("Verifying lab reports (LAB-12)");

  const server = { role: "service_role" };
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const answer = (result) => result.data?.[0]?.verify_document ?? null;
  const verify = (caller, code) =>
    rpc(caller, "verify_document", { p_code: code });
  const lab = await createLab({ status: "approved" });
  const testId = idOf(
    await rpc(lab, "save_lab_test", {
      p_test_type_id: "cbc",
      p_price: 1000,
      p_turnaround_hours: 24,
      p_home_collection: false,
      p_preparation: null,
      p_listed: true,
    }),
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  const bookingId = idOf(
    await rpc(patient, "book_lab_test", {
      p_request_id: randomUUID(),
      p_lab_id: lab.id,
      p_lab_test_ids: [testId],
      p_package_ids: [],
      p_collection: "lab",
      p_visit_date: today,
      p_slot_starts_at: null,
      p_address_id: null,
      p_care_recipient_id: null,
      p_lab_order_id: null,
    }),
  );
  for (const [from, to] of [
    ["booked", "sample_collected"],
    ["sample_collected", "processing"],
  ]) {
    await rpc(lab, "move_lab_booking", {
      p_booking_id: bookingId,
      p_from_status: from,
      p_to_status: to,
      p_reason: null,
      p_note: null,
    });
  }
  const checkedPath = async () => {
    const path = `${lab.id}/${bookingId}/${randomUUID()}.pdf`;
    await rpc(server, "mark_upload_checked", {
      p_bucket: "lab-reports",
      p_path: path,
      p_owner_id: lab.id,
    });
    return path;
  };
  const codeOf = async (caller, id) =>
    (
      await as(
        caller,
        `select verification_code from public.lab_reports where id = $1`,
        [id],
      )
    ).data?.[0]?.verification_code ?? null;

  const firstId = idOf(
    await rpc(lab, "publish_lab_report", {
      p_booking_id: bookingId,
      p_path: await checkedPath(),
    }),
  );
  const firstCode = await codeOf(lab, firstId);
  check(
    "an uploaded report gets a 12-character code the lab can read to stamp",
    /^[0-9A-HJKMNP-TV-Z]{12}$/.test(firstCode ?? ""),
    firstCode,
  );
  check(
    "a report waiting for sign-off isn't found",
    answer(await verify(server, firstCode)) === null,
  );

  await signOffReport(lab, firstId);
  denied(
    "a guest can't call the check directly",
    await verify(null, firstCode),
  );
  denied("nor can the patient", await verify(patient, firstCode));

  const found = answer(await verify(server, firstCode.toLowerCase()));
  check(
    "once released the server finds it as current",
    found?.kind === "lab_report" &&
      found?.status === "active" &&
      found?.is_correction === false,
    found,
  );
  check(
    "with the lab, signer, initials and tests booked",
    found?.lab_name === "Sql Lab" &&
      found?.signer_name === "Dr Sql Signer" &&
      /^[A-Z]\./.test(found?.patient_initials ?? "") &&
      Array.isArray(found?.tests) &&
      found.tests.length === 1 &&
      typeof found?.issued_at === "string",
    found,
  );
  check(
    "and no result, file, name or reason",
    ![
      "storage_path",
      "correction_reason",
      "care_recipient_name",
      "patient_name",
    ].some((key) => key in (found ?? {})),
  );
  check(
    "the patient reads the code printed on their report",
    (await codeOf(patient, firstId)) === firstCode,
  );
  check(
    "another patient doesn't",
    (await codeOf(secondPatient, firstId)) === null,
  );

  const correctionId = idOf(
    await rpc(lab, "publish_lab_correction", {
      p_booking_id: bookingId,
      p_path: await checkedPath(),
      p_reason: "Wrong units",
      p_notify_signers: true,
    }),
  );
  const correctionCode = await codeOf(lab, correctionId);
  check(
    "a correction gets its own code",
    correctionCode && correctionCode !== firstCode,
  );
  check(
    "the first report stays current while the correction waits",
    answer(await verify(server, firstCode))?.status === "active",
  );
  await signOffReport(lab, correctionId);
  check(
    "after release the first report shows as replaced",
    answer(await verify(server, firstCode))?.status === "replaced",
  );
  const corrected = answer(await verify(server, correctionCode));
  check(
    "and the correction as current, marked as a correction",
    corrected?.status === "active" && corrected?.is_correction === true,
    corrected,
  );

  const duplicate = await db
    .query(
      `update public.lab_reports set verification_code = $1 where id = $2`,
      [firstCode, correctionId],
    )
    .then(
      () => null,
      (error) => error,
    );
  check(
    "codes are unique",
    duplicate?.constraint === "lab_reports_verification_code_key",
    duplicate?.message,
  );
}

async function testDocumentVerification({ patient, secondPatient }) {
  section("Verifying prescriptions (RX-03)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const verify = (caller, code) =>
    rpc(caller, "verify_document", { p_code: code });
  const answer = (result) => result.data?.[0]?.verify_document ?? null;
  const service = { role: "service_role" };
  const dashed = (code) => code.replace(/(.{4})(?=.)/g, "$1-");

  const visit = await startedVisit(doctor, patient);
  const first = issued(await issue(doctor, visit));
  const firstCode = first?.verification_code;
  check(
    "a prescription gets a 12-character code",
    /^[0-9A-HJKMNP-TV-Z]{12}$/.test(firstCode ?? ""),
    firstCode,
  );

  denied(
    "a guest can't call the check directly",
    await verify(null, firstCode),
  );
  denied("nor can a signed-in user", await verify(secondPatient, firstCode));

  const found = answer(await verify(service, dashed(firstCode).toLowerCase()));
  check(
    "the server finds it, dashed and in lower case",
    found?.kind === "prescription" && found?.status === "active",
  );
  check(
    "with the doctor, license, initials and medicines",
    found?.doctor_license === TAG &&
      found?.patient_initials === "S." &&
      found?.medicines?.length === 1 &&
      found.medicines[0].medicine === medicine().medicine,
    JSON.stringify(found),
  );
  check(
    "and nothing private",
    ![
      "diagnosis",
      "advice",
      "patient_name",
      "care_recipient_name",
      "cancellation_reason",
    ].some((key) => key in (found ?? {})) &&
      !("dose" in (found?.medicines?.[0] ?? {})),
  );
  const misread = firstCode.replaceAll("1", "I").replaceAll("0", "O");
  check(
    "I, L and O read as 1, 1 and 0",
    answer(await verify(service, misread))?.kind === "prescription",
  );
  check(
    "a code that isn't one finds nothing",
    answer(await verify(service, "not a code")) === null &&
      answer(await verify(service, "ZZZZ-ZZZZ-ZZZZ")) === null &&
      answer(await verify(service, null)) === null,
  );

  const second = issued(
    await issue(doctor, visit, { p_replaces_id: first.id }),
  );
  check(
    "a new version gets its own code",
    second?.verification_code && second.verification_code !== firstCode,
  );
  check(
    "and the old code shows it was replaced",
    answer(await verify(service, firstCode))?.status === "replaced",
  );
  succeeded(
    "the doctor cancels the new version",
    await rpc(doctor, "cancel_prescription", {
      p_prescription_id: second.id,
      p_reason: "Wrong patient",
    }),
  );
  check(
    "and its code shows it was cancelled",
    answer(await verify(service, second.verification_code))?.status ===
      "cancelled",
  );
  denied(
    "nobody changes a code directly",
    await as(
      doctor,
      `update public.prescriptions set verification_code = 'AAAAAAAAAAAA' where id = $1`,
      [first.id],
    ),
  );

  section("Medical certificates (RX-05)");

  const certVisit = await startedVisit(doctor, patient, {
    from: -120,
    to: -90,
  });
  const visitDay = (
    await db.query(
      `select (starts_at at time zone timezone)::date::text as day
       from public.appointments where id = $1`,
      [certVisit],
    )
  ).rows[0].day;
  const addDays = (days) =>
    new Date(Date.parse(visitDay) + days * DAY).toISOString().slice(0, 10);
  const give = (caller, appointmentId, fields = {}) =>
    rpc(caller, "issue_medical_certificate", {
      p_appointment_id: appointmentId,
      p_kind: "sick_leave",
      p_starts_on: visitDay,
      p_ends_on: addDays(2),
      ...fields,
    });
  const certificatesOf = async (appointmentId) =>
    (
      await db.query(
        `select *, starts_on::text as starts, ends_on::text as ends,
           assessed_on::text as assessed
         from public.medical_certificates where appointment_id = $1
         order by issued_at`,
        [appointmentId],
      )
    ).rows;
  const kinds = async (userId) =>
    (
      await db.query(
        `select kind, href from public.notifications
         where user_id = $1 and kind like 'medical_certificate%' order by created_at, id`,
        [userId],
      )
    ).rows;

  denied("a guest can't issue one", await give(null, certVisit));
  refused(
    "a patient can't issue one",
    await give(patient, certVisit),
    "not_doctor",
  );
  refused(
    "another doctor can't",
    await give(otherDoctor, certVisit),
    "appointment_not_found",
  );
  refused(
    "a visit that hasn't started can't have one",
    await give(doctor, await createAppointment(doctor, patient, { from: 600 })),
    "certificate_not_started",
  );
  refused(
    "a cancelled visit can't have one",
    await give(
      doctor,
      await createAppointment(doctor, patient, {
        from: -700,
        to: -670,
        status: "cancelled",
      }),
    ),
    "appointment_cancelled",
  );
  refused(
    "a no-show can't have one",
    await give(
      doctor,
      await createAppointment(doctor, patient, {
        from: -800,
        to: -770,
        status: "no_show",
      }),
    ),
    "appointment_no_show",
  );
  refused(
    "the window closes 14 days after the visit",
    await give(
      doctor,
      await createAppointment(doctor, patient, {
        from: -16 * 24 * 60 - 437,
        to: -16 * 24 * 60 + 30,
      }),
    ),
    "certificate_window_closed",
  );

  const invalid = {
    "an unknown kind": { p_kind: "holiday" },
    "sick leave with no end": { p_ends_on: null },
    "sick leave starting more than 3 days before the visit": {
      p_starts_on: addDays(-4),
    },
    "sick leave starting after the visit": { p_starts_on: addDays(1) },
    "sick leave ending before it starts": { p_ends_on: addDays(-1) },
    "sick leave longer than 14 days": { p_ends_on: addDays(14) },
    "fitness before the visit": {
      p_kind: "fitness",
      p_starts_on: addDays(-1),
      p_ends_on: null,
    },
    "fitness more than 14 days out": {
      p_kind: "fitness",
      p_starts_on: addDays(15),
      p_ends_on: null,
    },
    "fitness with an end date": { p_kind: "fitness" },
    "an overlong remark": { p_remark: "r".repeat(301) },
  };
  for (const [label, fields] of Object.entries(invalid)) {
    refused(
      `${label} is refused`,
      await give(doctor, certVisit, fields),
      "invalid_certificate",
    );
  }
  check(
    "nothing was saved by refusals",
    (await certificatesOf(certVisit)).length === 0,
  );

  succeeded(
    "the doctor issues 14 days of sick leave from 3 days before",
    await give(doctor, certVisit, {
      p_starts_on: addDays(-3),
      p_ends_on: addDays(10),
      p_remark: "  Rest at home.  ",
    }),
  );
  const [certificate] = await certificatesOf(certVisit);
  check(
    "it names the visit day, the person and the doctor",
    certificate?.assessed === visitDay &&
      certificate?.starts === addDays(-3) &&
      certificate?.ends === addDays(10) &&
      certificate?.remark === "Rest at home." &&
      certificate?.doctor_license === TAG &&
      certificate?.care_recipient_relation === "self" &&
      /^[0-9A-HJKMNP-TV-Z]{12}$/.test(certificate?.verification_code ?? ""),
  );
  refused(
    "a second one waits until the first is cancelled",
    await give(doctor, certVisit, {
      p_kind: "fitness",
      p_starts_on: addDays(11),
      p_ends_on: null,
    }),
    "certificate_exists",
  );
  check(
    "the patient is told, with a link to it",
    (await kinds(patient.id)).map((row) => `${row.kind} ${row.href}`).join() ===
      `medical_certificate_issued /patient/certificates/${certificate.id}`,
  );

  const checked = answer(await verify(service, certificate.verification_code));
  check(
    "its code checks out, with the dates and no remark",
    checked?.kind === "certificate" &&
      checked?.status === "active" &&
      checked?.certificate_kind === "sick_leave" &&
      checked?.starts_on === addDays(-3) &&
      checked?.ends_on === addDays(10) &&
      checked?.assessed_on === visitDay &&
      checked?.patient_initials === "S." &&
      !("remark" in checked),
    JSON.stringify(checked),
  );

  const outcome = (status) =>
    rpc(doctor, "set_appointment_outcome", {
      p_appointment_id: certVisit,
      p_status: status,
    });
  refused(
    "a visit with a certificate can't be a no-show",
    await outcome("no_show"),
    "has_certificate",
  );

  const cancelCertificate = (caller, id, reason = "Wrong dates") =>
    rpc(caller, "cancel_medical_certificate", {
      p_certificate_id: id,
      p_reason: reason,
    });
  refused(
    "another doctor can't cancel it",
    await cancelCertificate(otherDoctor, certificate.id),
    "certificate_not_found",
  );
  refused(
    "a patient can't cancel it",
    await cancelCertificate(patient, certificate.id),
    "certificate_not_found",
  );
  refused(
    "cancelling needs a reason",
    await cancelCertificate(doctor, certificate.id, "   "),
    "reason_required",
  );
  succeeded(
    "the doctor cancels it",
    await cancelCertificate(doctor, certificate.id),
  );
  refused(
    "a cancelled one can't be cancelled again",
    await cancelCertificate(doctor, certificate.id),
    "certificate_not_active",
  );
  check(
    "its code now shows it was cancelled",
    answer(await verify(service, certificate.verification_code))?.status ===
      "cancelled",
  );
  check(
    "the patient is told",
    (await kinds(patient.id)).map((row) => row.kind).join() ===
      "medical_certificate_issued,medical_certificate_cancelled",
  );
  succeeded(
    "then a fitness certificate can be issued",
    await give(doctor, certVisit, {
      p_kind: "fitness",
      p_starts_on: addDays(14),
      p_ends_on: null,
    }),
  );
  const { rows: trail } = await db.query(
    `select action, actor_id from public.audit_log
     where target_type = 'medical_certificate' and target_id = $1 order by id`,
    [certificate.id],
  );
  check(
    "the audit log has the issue and the cancellation, by the doctor",
    trail.map((row) => row.action).join() ===
      "medical_certificate.issued,medical_certificate.cancelled" &&
      trail.every((row) => row.actor_id === doctor.id),
  );

  const read = async (caller) =>
    (await as(caller, `select id from public.medical_certificates`)).data
      ?.length ?? 0;
  check("the patient reads their certificates", (await read(patient)) === 2);
  check("the doctor reads them", (await read(doctor)) === 2);
  check("another patient reads nothing", (await read(secondPatient)) === 0);
  check("another doctor reads nothing", (await read(otherDoctor)) === 0);
  check(
    "a doctor with only a password reads nothing",
    (await read({ ...doctor, aal: "aal1" })) === 0,
  );
  refused(
    "a doctor with only a password can't issue one",
    {
      ...(await give({ ...doctor, aal: "aal1" }, visit)),
      fn: "require_second_factor",
    },
    "second_factor_required",
  );
  denied(
    "nobody writes the table directly",
    await as(
      doctor,
      `update public.medical_certificates set ends_on = null where appointment_id = $1`,
      [certVisit],
    ),
  );
}

async function testLabProfile({ patient }) {
  section("Lab details (LAB-14)");

  const lab = await createLab({ status: "approved" });
  const otherLab = await createLab({ status: "approved" });
  const pendingLab = await createLab();
  const passwordOnly = { ...lab, aal: "aal1" };
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const inLock = (result) => ({ ...result, fn: "lock_profile_lab" });
  const inTrigger = (result) => ({ ...result, fn: "check_lab_visit_branch" });
  const details = (caller, fields = {}) =>
    rpc(caller, "save_lab_details", {
      p_lab_name: "Sql Lab",
      p_contact_person: "Sql Person",
      p_phone: "+923002222222",
      p_about: "Open since 1990.",
      ...fields,
    });
  const labRow = async (id) =>
    (await db.query(`select * from public.lab_profiles where id = $1`, [id]))
      .rows[0];
  const listed = async (id) =>
    (await db.query(`select 1 from public.lab_directory where id = $1`, [id]))
      .rowCount === 1;

  succeeded("a lab saves its contact details", await details(lab));
  const saved = await labRow(lab.id);
  check(
    "the phone and about are stored",
    saved.phone === "+923002222222" && saved.about === "Open since 1990.",
  );
  refused(
    "an approved lab can't rename itself",
    await details(lab, { p_lab_name: "Another Lab" }),
    "name_locked",
  );
  succeeded(
    "a lab under review can",
    await details(pendingLab, { p_lab_name: "Renamed Lab" }),
  );
  refused(
    "a phone too short is refused",
    await details(lab, { p_phone: "12" }),
    "invalid_lab_details",
  );
  refused(
    "a password-only session can't edit",
    inLock(await details(passwordOnly)),
    "second_factor_required",
  );
  denied(
    "nobody edits the profile directly",
    await as(
      lab,
      `update public.lab_profiles set phone = '+923001111111' where id = $1`,
      [lab.id],
    ),
  );

  section("Branches (LAB-14)");

  const week = (start, end, days = [0, 1, 2, 3, 4, 5, 6]) =>
    JSON.stringify(days.map((weekday) => ({ weekday, start, end })));
  const branch = (caller, fields = {}) =>
    rpc(caller, "save_lab_branch", {
      p_branch_id: null,
      p_name: "Gulberg",
      p_kind: "branch",
      p_street_address: "12 Main Boulevard",
      p_area: "Gulberg III",
      p_city: "Lahore",
      p_phone: null,
      p_latitude: 31.5204,
      p_longitude: 74.3587,
      p_listed: true,
      p_ranges: week("08:00", "20:00"),
      ...fields,
    });

  const newLab = await createLab();
  await db.query(
    `update public.lab_profiles set verification_status = 'approved' where id = $1`,
    [newLab.id],
  );
  check(
    "an approved lab without a branch isn't listed",
    !(await listed(newLab.id)),
  );
  const firstBranch = idOf(await branch(newLab));
  check("a lab adds a branch with its hours", Boolean(firstBranch));
  check("then it's listed", await listed(newLab.id));
  const hours = (
    await db.query(
      `select count(*)::int as n from public.lab_branch_hours where branch_id = $1`,
      [firstBranch],
    )
  ).rows[0].n;
  check("the week is stored", hours === 7);
  succeeded(
    "saving it again replaces the week",
    await branch(newLab, {
      p_branch_id: firstBranch,
      p_ranges: JSON.stringify([
        { weekday: 1, start: "08:00", end: "13:00" },
        { weekday: 1, start: "14:00", end: "20:00" },
      ]),
    }),
  );
  succeeded(
    "an unlisted branch needs no hours",
    await branch(newLab, {
      p_name: "Opening soon",
      p_listed: false,
      p_ranges: "[]",
    }),
  );
  succeeded(
    "unlisting the only listed branch",
    await branch(newLab, {
      p_branch_id: firstBranch,
      p_listed: false,
      p_ranges: "[]",
    }),
  );
  check("takes the lab off the list", !(await listed(newLab.id)));

  refused(
    "a listed branch needs hours",
    await branch(lab, { p_ranges: "[]" }),
    "no_branch_hours",
  );
  refused(
    "a time that isn't HH:MM is refused",
    await branch(lab, { p_ranges: week("8am", "20:00") }),
    "invalid_schedule",
  );
  refused(
    "a weekday out of range is refused",
    await branch(lab, {
      p_ranges: JSON.stringify([{ weekday: 9, start: "08:00", end: "09:00" }]),
    }),
    "invalid_schedule",
  );
  refused(
    "more than three ranges a day are refused",
    await branch(lab, {
      p_ranges: JSON.stringify(
        ["08", "10", "12", "14"].map((h) => ({
          weekday: 1,
          start: `${h}:00`,
          end: `${h}:30`,
        })),
      ),
    }),
    "invalid_schedule",
  );
  refused(
    "overlapping ranges are refused",
    await branch(lab, {
      p_ranges: JSON.stringify([
        { weekday: 1, start: "08:00", end: "12:00" },
        { weekday: 1, start: "11:00", end: "14:00" },
      ]),
    }),
    "overlapping_hours",
  );
  refused(
    "a city off the list is refused",
    await branch(lab, { p_city: "Atlantis" }),
    "invalid_branch_details",
  );
  refused(
    "coordinates outside Pakistan are refused",
    await branch(lab, { p_latitude: 74.3587, p_longitude: 31.5204 }),
    "invalid_branch_details",
  );
  refused(
    "a second branch with the same name is refused",
    await branch(lab, { p_name: "Main branch" }),
    "branch_name_taken",
  );
  refused(
    "another lab's branch can't be edited",
    await branch(lab, { p_branch_id: firstBranch }),
    "branch_not_found",
  );
  await db.query(
    `insert into public.lab_branches (lab_id, name, street_address, area, city, listed)
     select $1, 'Centre ' || n, 'Road', 'Area', 'Lahore', false
     from generate_series(1, 49) n`,
    [otherLab.id],
  );
  refused(
    "a lab has at most 50 branches",
    await branch(otherLab, { p_name: "One too many" }),
    "too_many_branches",
  );
  refused(
    "a password-only session can't save a branch",
    inLock(await branch(passwordOnly)),
    "second_factor_required",
  );

  const guest = null;
  const guestBranches = async (labId) =>
    (
      await as(
        guest,
        `select name from public.lab_directory_branches where lab_id = $1`,
        [labId],
      )
    ).data ?? [];
  check(
    "guests see a listed lab's listed branches",
    (await guestBranches(lab.id)).length === 1,
  );
  check(
    "but not the branches of a lab that isn't listed",
    (await guestBranches(newLab.id)).length === 0,
  );

  section("Lab visits at a branch (LAB-14)");

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
  const dayAfter = (date, days) =>
    new Date(Date.parse(`${date}T12:00:00Z`) + days * 864e5)
      .toISOString()
      .slice(0, 10);
  const test = idOf(
    await rpc(lab, "save_lab_test", {
      p_test_type_id: "cbc",
      p_price: 900,
      p_turnaround_hours: 24,
      p_home_collection: true,
      p_preparation: null,
      p_listed: true,
    }),
  );
  const book = (fields = {}) =>
    rpc(patient, "book_lab_test", {
      p_request_id: randomUUID(),
      p_lab_id: lab.id,
      p_lab_test_ids: [test],
      p_package_ids: [],
      p_collection: "lab",
      p_visit_date: today,
      p_slot_starts_at: null,
      p_address_id: null,
      p_care_recipient_id: null,
      ...fields,
    });

  const onlyBranch = (
    await db.query(`select id from public.lab_branches where lab_id = $1`, [
      lab.id,
    ])
  ).rows[0].id;
  const single = idOf(await book());
  const singleRow = (
    await db.query(`select * from public.lab_bookings where id = $1`, [single])
  ).rows[0];
  check(
    "with one branch the visit goes there without asking",
    singleRow?.branch_id === onlyBranch &&
      singleRow.branch_name === "Main branch" &&
      singleRow.lab_address === "1 Mall Road, Gulberg, Lahore",
  );

  // A second branch open only on the day after tomorrow's weekday.
  const openDay = dayAfter(today, 2);
  const second = idOf(
    await branch(lab, {
      p_name: "DHA",
      p_phone: "+92421234567",
      p_ranges: week("09:00", "17:00", [weekdayOf(openDay)]),
    }),
  );
  refused(
    "with two branches the patient must pick one",
    inTrigger(await book()),
    "branch_required",
  );
  refused(
    "a day the branch is closed is refused",
    inTrigger(
      await book({ p_branch_id: second, p_visit_date: dayAfter(today, 3) }),
    ),
    "branch_closed",
  );
  refused(
    "another lab's branch is refused",
    inTrigger(await book({ p_branch_id: firstBranch })),
    "invalid_branch",
  );
  const atSecond = idOf(
    await book({ p_branch_id: second, p_visit_date: openDay }),
  );
  const secondRow = (
    await db.query(`select * from public.lab_bookings where id = $1`, [
      atSecond,
    ])
  ).rows[0];
  check(
    "a visit at the chosen branch keeps its name, address and phone",
    secondRow?.branch_name === "DHA" &&
      secondRow.lab_address === "12 Main Boulevard, Gulberg III, Lahore" &&
      secondRow.lab_phone === "+92421234567",
  );
  refused(
    "moving it to a day the branch is closed is refused",
    inTrigger(
      await rpc(patient, "reschedule_lab_booking", {
        p_booking_id: atSecond,
        p_visit_date: dayAfter(openDay, 1),
      }),
    ),
    "branch_closed",
  );
  let homeError = null;
  try {
    await db.query(
      `update public.lab_bookings set collection = 'home', branch_id = $2 where id = $1`,
      [single, onlyBranch],
    );
  } catch (error) {
    homeError = error.message;
  }
  check(
    "a home collection can't name a branch",
    homeError === "invalid_branch",
    homeError ?? "no error",
  );

  refused(
    "a branch with visits to come can't be deleted",
    await rpc(lab, "delete_lab_branch", { p_branch_id: second }),
    "branch_has_bookings",
  );
  refused(
    "another lab's branch can't be deleted",
    await rpc(lab, "delete_lab_branch", { p_branch_id: firstBranch }),
    "branch_not_found",
  );
  const spare = idOf(
    await branch(lab, { p_name: "Spare", p_listed: false, p_ranges: "[]" }),
  );
  succeeded(
    "a branch with nothing booked is deleted",
    await rpc(lab, "delete_lab_branch", { p_branch_id: spare }),
  );
  const old = idOf(await branch(lab, { p_name: "Old" }));
  const pastVisit = idOf(
    await book({ p_branch_id: old, p_visit_date: dayAfter(today, 1) }),
  );
  await db.query(
    `update public.lab_bookings set visit_date = visit_date - 7 where id = $1`,
    [pastVisit],
  );
  succeeded(
    "a branch with only past visits is deleted",
    await rpc(lab, "delete_lab_branch", { p_branch_id: old }),
  );
  const pastRow = (
    await db.query(`select * from public.lab_bookings where id = $1`, [
      pastVisit,
    ])
  ).rows[0];
  check(
    "a past visit keeps the deleted branch's name",
    pastRow?.branch_id === null && pastRow.branch_name === "Old",
  );

  section("Accreditations (LAB-14)");

  const admin = await createUser("admin");
  const nextYear = dayAfter(today, 365);
  const accreditation = (caller, fields = {}) =>
    rpc(caller, "save_lab_accreditation", {
      p_id: null,
      p_body: "pnac",
      p_standard: "ISO 15189",
      p_certificate_number: "ml-052",
      p_valid_until: nextYear,
      ...fields,
    });
  const review = (caller, id, decision, fields = {}) =>
    rpc(caller, "admin_review_lab_accreditation", {
      p_id: id,
      p_decision: decision,
      p_updated_at: fields.updatedAt,
      p_note: fields.note ?? null,
    });
  const updatedAt = async (id) =>
    (
      await db.query(
        `select updated_at from public.lab_accreditations where id = $1`,
        [id],
      )
    ).rows[0]?.updated_at;
  const shown = async () =>
    (
      await as(
        guest,
        `select certificate_number from public.lab_directory_accreditations where lab_id = $1`,
        [lab.id],
      )
    ).data ?? [];

  const pnac = idOf(await accreditation(lab));
  check("a lab adds an accreditation", Boolean(pnac));
  check(
    "the number is stored in capitals",
    (
      await db.query(
        `select certificate_number, status from public.lab_accreditations where id = $1`,
        [pnac],
      )
    ).rows[0]?.certificate_number === "ML-052",
  );
  check("it doesn't show before review", (await shown()).length === 0);
  refused(
    "an expired one is refused",
    await accreditation(lab, { p_valid_until: dayAfter(today, -1) }),
    "accreditation_expired",
  );
  refused(
    "an unknown body is refused",
    await accreditation(lab, { p_body: "iso" }),
    "invalid_accreditation",
  );
  refused(
    "the same number twice is refused",
    await accreditation(lab, { p_certificate_number: "ML-052" }),
    "accreditation_exists",
  );
  refused(
    "another lab's accreditation can't be edited",
    await accreditation(otherLab, { p_id: pnac }),
    "accreditation_not_found",
  );
  refused(
    "or deleted",
    await rpc(otherLab, "delete_lab_accreditation", { p_id: pnac }),
    "accreditation_not_found",
  );
  await db.query(
    `insert into public.lab_accreditations (lab_id, body, standard, certificate_number, valid_until)
     select $1, 'other', 'ISO 9001', 'X-' || n, current_date + 30 from generate_series(1, 10) n`,
    [otherLab.id],
  );
  refused(
    "a lab has at most 10",
    await accreditation(otherLab),
    "too_many_accreditations",
  );

  refused(
    "only an admin reviews",
    await review(lab, pnac, "approved", { updatedAt: await updatedAt(pnac) }),
    "not_admin",
  );
  refused(
    "an unknown decision is refused",
    await review(admin, pnac, "maybe", { updatedAt: await updatedAt(pnac) }),
    "invalid_decision",
  );
  refused(
    "a rejection needs a note",
    await review(admin, pnac, "rejected", { updatedAt: await updatedAt(pnac) }),
    "note_required",
  );
  refused(
    "an unknown accreditation is refused",
    await review(admin, randomUUID(), "approved", { updatedAt: new Date() }),
    "accreditation_not_found",
  );
  refused(
    "a version the admin didn't see is refused",
    await review(admin, pnac, "approved", { updatedAt: new Date(0) }),
    "details_changed",
  );
  succeeded(
    "an admin approves it",
    await review(admin, pnac, "approved", { updatedAt: await updatedAt(pnac) }),
  );
  check("then it shows publicly", (await shown()).length === 1);
  check(
    "and the lab gets a notice",
    (
      await db.query(
        `select 1 from public.notifications where user_id = $1 and kind = 'lab_accreditation_approved'`,
        [lab.id],
      )
    ).rowCount === 1,
  );
  refused(
    "it can't be reviewed twice",
    await review(admin, pnac, "rejected", {
      updatedAt: await updatedAt(pnac),
      note: "No",
    }),
    "already_reviewed",
  );
  succeeded(
    "editing it",
    await accreditation(lab, {
      p_id: pnac,
      p_valid_until: dayAfter(today, 400),
    }),
  );
  check("sends it back for review", (await shown()).length === 0);
  succeeded(
    "a lab deletes one",
    await rpc(lab, "delete_lab_accreditation", { p_id: pnac }),
  );

  section("Setup checklist (LAB-14)");

  const setup = (await rpc(lab, "get_lab_setup")).data?.[0];
  check(
    "the checklist counts what the lab has",
    setup?.verification_status === "approved" &&
      setup.branches_with_hours === 2 &&
      setup.listed_tests === 1 &&
      setup.live === true,
    JSON.stringify(setup),
  );
  const notLive = (await rpc(newLab, "get_lab_setup")).data?.[0];
  check(
    "a lab without a listed branch isn't live",
    notLive?.live === false && notLive.branches_with_hours === 0,
    JSON.stringify(notLive),
  );
}

async function testDoctorLists({ patient, secondPatient, thirdPatient }) {
  section("The doctor's paged lists (FIX-22)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const inCaller = (result) => ({ ...result, fn: "doctor_caller" });
  const list = (caller, view, fields = {}) =>
    rpc(caller, "get_doctor_appointments", { p_view: view, ...fields });
  const ids = async (view, fields) =>
    ((await list(doctor, view, fields)).data ?? []).map((row) => row.id);
  const counts = async (caller = doctor) =>
    (await rpc(caller, "count_doctor_appointments")).data?.[0]
      ?.count_doctor_appointments;
  const patients = (caller, fields = {}) =>
    rpc(caller, "get_doctor_patients", fields);

  refused(
    "a patient can't list a doctor's appointments",
    inCaller(await list(patient, "upcoming")),
    "not_doctor",
  );
  refused(
    "the lists need a second factor",
    inCaller(await list({ ...doctor, aal: "aal1" }, "upcoming")),
    "second_factor_required",
  );
  denied("a guest can't list them", await list(null, "upcoming"));
  refused("an unknown tab", await list(doctor, "all"), "invalid_view");
  refused(
    "a cursor needs both its time and id",
    await list(doctor, "past", { p_cursor_at: new Date().toISOString() }),
    "invalid_cursor",
  );
  check(
    "a new doctor's counts are all zero",
    Object.values((await counts()) ?? { x: 1 }).every((value) => value === 0),
    JSON.stringify(await counts()),
  );

  // Two hours in the future, ten minutes in (call open), two hours ago
  // (needs an outcome), a completed and a no-show visit, a cancelled one, and
  // one with another doctor.
  const soon = await createAppointment(doctor, patient, { from: 120 });
  const later = await createAppointment(doctor, secondPatient, {
    from: 3 * 24 * 60,
  });
  const farOff = await createAppointment(doctor, thirdPatient, {
    from: 9 * 24 * 60,
  });
  const ongoing = await createAppointment(doctor, secondPatient, {
    from: -10,
  });
  const unmarked = await createAppointment(doctor, patient, { from: -120 });
  const completed = await createAppointment(doctor, patient, {
    from: -3 * 24 * 60,
    status: "completed",
  });
  const missed = await createAppointment(doctor, thirdPatient, {
    from: -2 * 24 * 60,
    status: "no_show",
  });
  const cancelled = await createAppointment(doctor, secondPatient, {
    from: -24 * 60,
    status: "cancelled",
  });
  await createAppointment(otherDoctor, patient, {
    from: -5 * 24 * 60,
    status: "completed",
  });

  const upcoming = await ids("upcoming");
  check(
    "upcoming keeps an open call and runs soonest first",
    JSON.stringify(upcoming) === JSON.stringify([ongoing, soon, later, farOff]),
  );
  check(
    "needs outcome holds a booking whose call window closed",
    JSON.stringify(await ids("needs_outcome")) === JSON.stringify([unmarked]),
  );
  check(
    "past runs newest first",
    JSON.stringify(await ids("past")) === JSON.stringify([missed, completed]),
  );
  check(
    "cancelled holds only cancelled bookings",
    JSON.stringify(await ids("cancelled")) === JSON.stringify([cancelled]),
  );
  check(
    "another doctor sees none of them",
    (await list(otherDoctor, "upcoming")).data?.length === 0,
  );

  const firstPage = (await list(doctor, "upcoming", { p_limit: 2 })).data;
  const last = firstPage.at(-1);
  check(
    "the next page starts after the cursor",
    JSON.stringify(
      await ids("upcoming", {
        p_cursor_at: last.starts_at,
        p_cursor_id: last.id,
      }),
    ) === JSON.stringify([later, farOff]),
  );
  const pastFirst = (await list(doctor, "past", { p_limit: 1 })).data[0];
  check(
    "newest-first tabs page backwards in time",
    JSON.stringify(
      await ids("past", {
        p_cursor_at: pastFirst.starts_at,
        p_cursor_id: pastFirst.id,
      }),
    ) === JSON.stringify([completed]),
  );

  // Which of the recent bookings fall today in Karachi depends on the hour.
  const karachiDay = (offsetMinutes) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(
      new Date(Date.now() + offsetMinutes * MINUTE),
    );
  const todayKey = karachiDay(0);
  const today = await ids("today");
  check(
    "today lists today's bookings in the doctor's timezone",
    [
      [ongoing, -10],
      [unmarked, -120],
      [soon, 120],
    ].every(
      ([id, offset]) =>
        today.includes(id) === (karachiDay(offset) === todayKey),
    ) &&
      !today.includes(later) &&
      !today.includes(completed),
  );

  const numbers = await counts();
  check(
    "counts match the tabs",
    numbers?.upcoming === 4 &&
      numbers.needs_outcome === 1 &&
      numbers.past === 2 &&
      numbers.cancelled === 1 &&
      numbers.next_week === 3 &&
      numbers.patients === 3,
    JSON.stringify(numbers),
  );
  refused(
    "a patient can't count them",
    inCaller(await rpc(patient, "count_doctor_appointments")),
    "not_doctor",
  );

  section("Previous visits (FIX-22)");

  const previous = async (caller, appointmentIds) =>
    Object.fromEntries(
      (
        (
          await rpc(caller, "count_previous_visits", {
            p_appointment_ids: appointmentIds,
          })
        ).data ?? []
      ).map((row) => [row.appointment_id, row.previous_visits]),
    );
  const before = await previous(doctor, [soon, unmarked, completed, later]);
  check(
    "counts completed visits with this doctor before each booking",
    before[soon] === 1 &&
      before[unmarked] === 1 &&
      before[completed] === 0 &&
      before[later] === 0,
    JSON.stringify(before),
  );
  check(
    "another doctor's bookings are left out",
    Object.keys(await previous(otherDoctor, [soon])).length === 0,
  );
  refused(
    "at most 500 bookings at a time",
    await rpc(doctor, "count_previous_visits", {
      p_appointment_ids: Array.from({ length: 501 }, () => randomUUID()),
    }),
    "too_many_appointments",
  );

  section("Patients list (FIX-22)");

  await db.query(
    `update public.appointments set patient_name = 'Zara Khan',
       care_recipient_name = 'Zara Khan', patient_phone = '+923331234567'
     where id = $1`,
    [farOff],
  );
  const all = (await patients(doctor)).data ?? [];
  check(
    "one row per patient, with the total",
    all.length === 3 && all.every((row) => row.total_count === 3),
  );
  const zara = all.find((row) => row.patient_id === thirdPatient.id);
  check(
    "name and phone come from the newest booking",
    zara?.name === "Zara Khan" && zara.phone === "+923331234567",
  );
  const first = all.find((row) => row.patient_id === patient.id);
  check(
    "visits, last and next are summarised",
    first?.completed_visits === 1 &&
      first.seen === true &&
      first.last_visit_at !== null &&
      first.next_visit_at !== null,
    JSON.stringify(first),
  );
  const found = async (query) =>
    ((await patients(doctor, { p_query: query })).data ?? []).map(
      (row) => row.patient_id,
    );
  check(
    "search matches a name",
    JSON.stringify(await found("zara")) === JSON.stringify([thirdPatient.id]),
  );
  check(
    "search matches a phone typed the local way",
    JSON.stringify(await found("0333 1234")) ===
      JSON.stringify([thirdPatient.id]),
  );
  check("search treats % as a letter", (await found("%")).length === 0);
  const pageTwo = (await patients(doctor, { p_page: 2, p_page_size: 2 })).data;
  check(
    "pages hold the rest",
    pageTwo?.length === 1 && pageTwo[0].total_count === 3,
  );
  refused(
    "a search is at most 80 characters",
    await patients(doctor, { p_query: "x".repeat(81) }),
    "query_too_long",
  );
  check(
    "another doctor lists only their own patient",
    (await patients(otherDoctor)).data?.length === 1,
  );

  section("Patients list per person (PRO-03)");

  const child = (
    await rpc(patient, "save_family_member", {
      p_id: null,
      p_first_name: "Yusuf",
      p_last_name: "Ali",
      p_relation: "child",
      p_date_of_birth: "2019-03-04",
      p_gender: "Male",
    })
  ).data?.[0]?.save_family_member;
  const childVisit = await createAppointment(doctor, patient, {
    from: -11 * 24 * 60 - 7,
    status: "completed",
  });
  await db.query(
    `update public.appointments set care_recipient_id = $2,
       care_recipient_name = 'Yusuf Ali', care_recipient_relation = 'child'
     where id = $1`,
    [childVisit, child],
  );
  const people = (await patients(doctor)).data ?? [];
  const yusuf = people.find((row) => row.care_recipient_id === child);
  check(
    "a family member is their own row",
    people.length === 4 &&
      yusuf?.patient_id === patient.id &&
      yusuf.relation === "child" &&
      yusuf.name === "Yusuf Ali" &&
      yusuf.holder_name === TAG &&
      yusuf.completed_visits === 1 &&
      yusuf.seen === true,
    JSON.stringify(yusuf),
  );
  const holder = people.find(
    (row) => row.patient_id === patient.id && row.relation === "self",
  );
  check(
    "and the account holder's own visits stay on theirs",
    holder?.completed_visits === 1 && holder.care_recipient_id !== child,
    JSON.stringify(holder),
  );
  const ofAccount = (await patients(doctor, { p_account_id: patient.id })).data;
  check(
    "one account's people",
    ofAccount?.length === 2 &&
      ofAccount.every((row) => row.patient_id === patient.id) &&
      ofAccount[0].total_count === 2,
  );
  check(
    "an account the doctor never saw gives none",
    (await patients(otherDoctor, { p_account_id: thirdPatient.id })).data
      ?.length === 0,
  );
}

async function testEveryRefusalIsTested() {
  section("Every refusal has a test (QA-02)");

  const { rows } = await db.query(`
    select p.proname as name, p.prosrc as source
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
  `);

  const missing = rows.flatMap(({ name, source }) =>
    [...source.matchAll(/raise exception '([a-z_]+)'/g)]
      .map((match) => `${name}:${match[1]}`)
      .filter((key) => !refusalsSeen.has(key)),
  );

  check(
    `all ${refusalsSeen.size} refusals are exercised`,
    missing.length === 0,
    [...new Set(missing)].join(", "),
  );
}

async function testCallWaiting({ patient, secondPatient }) {
  section("Waiting in a call and running late (CALL-06, DASH-02)");

  const doctor = await createDoctor();
  const otherDoctor = await createDoctor();
  const live = await createAppointment(doctor, patient, { from: -2, to: 28 });
  const later = await createAppointment(doctor, patient, {
    from: 120,
    to: 150,
  });
  const notices = async (userId, kind) =>
    (
      await db.query(
        `select href from public.notifications where user_id = $1 and kind = $2`,
        [userId, kind],
      )
    ).rows;

  const waiting = (caller, id = live) =>
    rpc(caller, "notify_patient_waiting", { p_appointment_id: id });
  refused(
    "a doctor can't say a patient is waiting",
    { ...(await waiting(doctor)), fn: "patient_caller" },
    "not_patient",
  );
  denied("a guest can't either", await waiting(null));
  refused(
    "another patient's appointment isn't found",
    await waiting(secondPatient),
    "not_found",
  );
  refused(
    "a call that isn't open yet can't have anyone waiting",
    await waiting(patient, later),
    "call_not_open",
  );
  const first = await waiting(patient);
  succeeded("the patient in the call tells the doctor", first);
  check(
    "the doctor gets one notice, linking to the overview",
    JSON.stringify(await notices(doctor.id, "patient_waiting")) ===
      JSON.stringify([{ href: "/doctor" }]),
  );
  const again = await waiting(patient);
  check(
    "rejoining keeps the first time and sends nothing more",
    new Date(again.data?.[0]?.notify_patient_waiting).getTime() ===
      new Date(first.data?.[0]?.notify_patient_waiting).getTime() &&
      (await notices(doctor.id, "patient_waiting")).length === 1,
  );

  const late = (caller, minutes = 10, id = live) =>
    rpc(caller, "send_running_late", {
      p_appointment_id: id,
      p_minutes: minutes,
    });
  refused(
    "a patient can't send running late",
    { ...(await late(patient)), fn: "doctor_caller" },
    "not_doctor",
  );
  denied("nor a guest", await late(null));
  refused("only the set choices", await late(doctor, 7), "invalid_minutes");
  refused(
    "another doctor's appointment isn't found",
    await late(otherDoctor),
    "not_found",
  );
  const cancelled = await createAppointment(doctor, secondPatient, {
    from: 0,
    to: 30,
    status: "cancelled",
  });
  refused(
    "a cancelled visit can't run late",
    await late(doctor, 10, cancelled),
    "not_booked",
  );
  refused(
    "two hours ahead is too early",
    await late(doctor, 10, later),
    "not_now",
  );

  await db.query(`delete from realtime.messages`);
  succeeded("the doctor sends running late", await late(doctor, 10));
  let row = await appointmentRow(live);
  check(
    "the visit keeps the message",
    row.running_late_minutes === 10 && row.running_late_at !== null,
  );
  check(
    "the patient gets a notice",
    (await notices(patient.id, "doctor_running_late")).length === 1,
  );
  const sent = async () =>
    (
      await db.query(
        `select event, payload, private from realtime.messages where topic = $1`,
        [`user:${patient.id}`],
      )
    ).rows;
  const firstSent = await sent();
  check(
    "and an open call page hears it on the patient's own channel",
    firstSent.length === 1 &&
      firstSent[0].event === "running_late" &&
      firstSent[0].private === true &&
      firstSent[0].payload.appointment_id === live &&
      firstSent[0].payload.minutes === 10,
    JSON.stringify(firstSent),
  );
  succeeded("sending again replaces it", await late(doctor, 20));
  row = await appointmentRow(live);
  check(
    "with the new minutes, no second notice, but a second live update",
    row.running_late_minutes === 20 &&
      (await notices(patient.id, "doctor_running_late")).length === 1 &&
      (await sent()).length === 2,
  );
  await db.query(
    `update public.appointments
     set running_late_at = now() - interval '6 minutes' where id = $1`,
    [live],
  );
  await late(doctor, 15);
  check(
    "after 5 minutes a new message notifies again",
    (await notices(patient.id, "doctor_running_late")).length === 2,
  );

  denied(
    "nobody writes the columns directly",
    await as(
      doctor,
      `update public.appointments set running_late_minutes = 5 where id = $1`,
      [live],
    ),
  );
  let constraintHeld = false;
  try {
    await db.query(
      `update public.appointments set running_late_minutes = 7 where id = $1`,
      [live],
    );
  } catch {
    constraintHeld = true;
  }
  check("the table refuses other minutes", constraintHeld);
}

async function testPatientTodos({ patient, secondPatient }) {
  section("The patient's to-do list (DASH-01)");

  const inCaller = (result) => ({ ...result, fn: "patient_caller" });
  const todos = (caller = patient, fields = {}) =>
    rpc(caller, "get_patient_todos", fields);
  const kinds = async (caller = patient, fields = {}) =>
    ((await todos(caller, fields)).data ?? []).map((row) => row.kind).join();
  const find = async (kind) =>
    ((await todos()).data ?? []).find((row) => row.kind === kind);

  const doctor = await createDoctor();
  refused(
    "a doctor can't read a patient's to-do list",
    inCaller(await todos(doctor)),
    "not_patient",
  );
  const paired = await createPatient();
  await db.query(
    `insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`,
    [paired.id],
  );
  refused(
    "a patient with an app paired needs the second factor",
    inCaller(await todos(paired)),
    "second_factor_required",
  );
  succeeded("with it they can", await todos({ ...paired, aal: "aal2" }));
  denied("a guest can't read one", await todos(null));

  check(
    "a new account is asked to finish its profile, and nothing else",
    (await kinds()) === "profile",
    await kinds(),
  );
  await db.query(
    `update public.patient_profiles
     set emergency_contact_name = 'Sql Contact',
       emergency_contact_phone = '+923001234567'
     where id = $1`,
    [patient.id],
  );
  check(
    "an emergency contact alone isn't a full profile",
    (await kinds()) === "profile",
  );
  await db.query(
    `update public.care_recipients
     set date_of_birth = '1990-01-01', gender = 'Female'
     where account_id = $1 and relation = 'self'`,
    [patient.id],
  );
  check("a full profile drops off the list", (await kinds()) === "");

  // A visit with tests ordered and a follow-up in a week.
  const visit = await startedVisit(doctor, patient);
  const idOf = (result) => result.data?.[0]?.[result.fn];
  const orderId = idOf(
    await rpc(doctor, "save_lab_order", {
      p_appointment_id: visit,
      p_test_ids: ["cbc", "hba1c"],
      p_priority: "urgent",
    }),
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
  }).format(new Date());
  const inDays = (days) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + days * DAY)
      .toISOString()
      .slice(0, 10);
  succeeded(
    "the doctor writes a follow-up date",
    await rpc(doctor, "save_visit_summary", {
      p_appointment_id: visit,
      p_advice: "Come back in a week",
      p_follow_up_on: inDays(7),
    }),
  );

  const order = await find("book_tests");
  check(
    "the ordered tests are on the list, urgent, with the doctor",
    order?.ref_id === orderId && order.urgent && order.label === TAG,
    JSON.stringify(order),
  );
  const followUp = await find("follow_up");
  check(
    "the follow-up is on the list, linked to the doctor",
    followUp?.ref_id === doctor.id &&
      followUp.due_on?.toISOString?.().slice(0, 10) === inDays(7),
    JSON.stringify(followUp),
  );
  check(
    "an urgent order comes before a follow-up",
    (await kinds()) === "book_tests,follow_up",
    await kinds(),
  );

  // Booking part of the order keeps it on the list; booking the rest clears it.
  const lab = await createLab({ status: "approved" });
  const addTest = async (testTypeId) =>
    idOf(
      await rpc(lab, "save_lab_test", {
        p_test_type_id: testTypeId,
        p_price: 1000,
        p_turnaround_hours: 24,
        p_home_collection: true,
        p_preparation: null,
        p_listed: true,
      }),
    );
  const cbc = await addTest("cbc");
  const hba1c = await addTest("hba1c");
  const book = (testIds, fields = {}) =>
    rpc(patient, "book_lab_test", {
      p_request_id: randomUUID(),
      p_lab_id: lab.id,
      p_lab_test_ids: testIds,
      p_package_ids: [],
      p_collection: "lab",
      p_visit_date: today,
      p_slot_starts_at: null,
      p_address_id: null,
      p_care_recipient_id: null,
      p_lab_order_id: orderId,
      ...fields,
    });
  const cbcBooking = idOf(await book([cbc]));
  check(
    "a test still to book keeps the order on the list",
    (await find("book_tests"))?.ref_id === orderId,
  );
  const hba1cBooking = idOf(await book([hba1c]));
  check(
    "booking every test clears it",
    !(await find("book_tests")) && Boolean(hba1cBooking),
  );
  await db.query(
    `update public.lab_bookings set status = 'cancelled', cancelled_by = 'patient'
     where id = $1`,
    [hba1cBooking],
  );
  check(
    "a cancelled booking puts its tests back",
    (await find("book_tests"))?.ref_id === orderId,
  );
  await db.query(
    `update public.lab_orders set status = 'cancelled', cancelled_at = now()
     where id = $1`,
    [orderId],
  );
  check("a cancelled order isn't on it", !(await find("book_tests")));

  // A later visit with the same doctor answers the follow-up.
  const later = await createAppointment(doctor, patient, { from: 3 * 24 * 60 });
  check(
    "a later visit booked clears the follow-up",
    !(await find("follow_up")),
  );
  await db.query(
    `update public.appointments set status = 'cancelled' where id = $1`,
    [later],
  );
  check(
    "cancelling it brings the follow-up back",
    Boolean(await find("follow_up")),
  );
  await db.query(
    `update public.visit_summaries set follow_up_on = $2 where appointment_id = $1`,
    [visit, inDays(30)],
  );
  check("a follow-up a month away isn't on it yet", !(await find("follow_up")));

  // A report released this week.
  const {
    rows: [report],
  } = await db.query(
    `insert into public.lab_reports (
       booking_id, lab_id, patient_id, care_recipient_id, storage_path, released_at
     )
     select id, lab_id, patient_id, care_recipient_id,
       lab_id || '/' || id || '/' || gen_random_uuid() || '.pdf', now()
     from public.lab_bookings where id = $1
     returning id`,
    [cbcBooking],
  );
  const ready = await find("report_ready");
  check(
    "a new report is on the list, with the lab",
    ready?.ref_id === report.id && ready.label === "Sql Lab",
    JSON.stringify(ready),
  );
  await db.query(
    `update public.lab_reports set released_at = now() - interval '8 days'
     where id = $1`,
    [report.id],
  );
  check("a week later it drops off", !(await find("report_ready")));

  // A lab booking held for online payment comes first.
  const held = idOf(
    await book([cbc], { p_lab_order_id: null, p_payment_method: "online" }),
  );
  await db.query(
    `update public.lab_bookings set status = 'cancelled', cancelled_by = 'patient'
     where id = $1`,
    [cbcBooking],
  );
  await db.query(
    `update public.visit_summaries set follow_up_on = $2 where appointment_id = $1`,
    [visit, inDays(-3)],
  );
  const payment = await find("payment_due");
  check(
    "a held booking is on the list with its total, before an overdue follow-up",
    payment?.ref_id === held &&
      payment.amount === 1000 &&
      (await kinds()) === "payment_due,follow_up",
    `${JSON.stringify(payment)} ${await kinds()}`,
  );
  await db.query(
    `update public.lab_bookings set payment_due_at = now() - interval '1 minute'
     where id = $1`,
    [held],
  );
  check("an expired hold isn't on it", !(await find("payment_due")));

  // One person at a time, and only the caller's own.
  const child = idOf(
    await rpc(patient, "save_family_member", {
      p_id: null,
      p_first_name: "Little",
      p_last_name: "One",
      p_relation: "child",
      p_date_of_birth: "2018-04-02",
      p_gender: "Female",
    }),
  );
  check(
    "filtered to a child, the holder's items are left out",
    (await kinds(patient, { p_care_recipient_id: child })) === "",
  );
  const self = (
    await db.query(
      `select id from public.care_recipients
       where account_id = $1 and relation = 'self'`,
      [patient.id],
    )
  ).rows[0].id;
  check(
    "filtered to the holder, theirs stay",
    (await kinds(patient, { p_care_recipient_id: self })) === "follow_up",
  );
  check(
    "another account sees none of them, even naming the person",
    (await kinds(secondPatient)) === "profile" &&
      (await kinds(secondPatient, { p_care_recipient_id: self })) === "",
  );
}

async function testAccountDeletion({ patient, secondPatient }) {
  section("Deleting an account (AUTH-05)");

  const request = (caller = patient) => rpc(caller, "request_account_deletion");
  const cancel = (caller = patient) => rpc(caller, "cancel_account_deletion");
  const service = { role: "service_role" };
  const deletionRow = async (userId = patient.id) =>
    (
      await db.query(
        `select * from public.account_deletions where user_id = $1`,
        [userId],
      )
    ).rows[0];
  const makeDue = (userId = patient.id) =>
    db.query(
      `update public.account_deletions
       set requested_at = now() - interval '15 days',
         delete_after = now() - interval '1 day'
       where user_id = $1`,
      [userId],
    );
  const count = async (sql, userId = patient.id) =>
    Number((await db.query(sql, [userId])).rows[0].count);

  const doctor = await createDoctor();
  refused(
    "a doctor can't delete their account here",
    { ...(await request(doctor)), fn: "patient_caller" },
    "not_patient",
  );
  denied("a guest can't ask", await request(null));
  for (const [fn, args] of [
    ["claim_account_deletions", {}],
    ["purge_account", { p_user_id: patient.id }],
    ["complete_account_deletion", { p_user_id: patient.id }],
  ]) {
    denied(`a patient can't call ${fn}`, await rpc(patient, fn, args));
  }

  // Bookings still to come are cancelled first.
  const upcoming = await createAppointment(doctor, patient, { from: 600 });
  refused("not with a visit still to come", await request(), "upcoming_visits");
  await db.query(
    `update public.appointments set status = 'cancelled' where id = $1`,
    [upcoming],
  );

  const lab = await createLab({ status: "approved" });
  const selfOf = async (userId) =>
    (
      await db.query(
        `select id from public.care_recipients where account_id = $1 and relation = 'self'`,
        [userId],
      )
    ).rows[0].id;
  const selfId = await selfOf(patient.id);
  const labVisit = (
    await db.query(
      `insert into public.lab_bookings (
         request_id, patient_id, care_recipient_id, lab_id, status, collection,
         visit_date, lab_name, lab_address, lab_phone, patient_name,
         care_recipient_name, care_recipient_relation, subtotal, total, confirmed_at
       ) values (
         gen_random_uuid(), $1, $2, $3, 'processing', 'lab',
         (now() at time zone 'Asia/Karachi')::date, 'Sql Lab', 'Lahore',
         '+923000000000', 'Sql Patient', 'Sql Patient', 'self', 1000, 1000, now()
       ) returning id`,
      [patient.id, selfId, lab.id],
    )
  ).rows[0].id;
  succeeded(
    "a lab visit already being processed doesn't stop it",
    await rpc(patient, "request_account_deletion"),
  );
  await db.query(`delete from public.account_deletions where user_id = $1`, [
    patient.id,
  ]);
  await db.query(
    `update public.lab_bookings set status = 'booked' where id = $1`,
    [labVisit],
  );
  refused(
    "not with a lab visit still to come",
    await request(),
    "open_lab_bookings",
  );
  await db.query(
    `update public.lab_bookings set status = 'cancelled', cancelled_by = 'patient'
     where id = $1`,
    [labVisit],
  );

  // Asking --------------------------------------------------------------------
  const asked = await request();
  succeeded("with nothing booked, a patient can ask", asked);
  const deleteAfter = new Date(asked.data?.[0]?.request_account_deletion);
  check(
    "the account goes in 14 days",
    Math.abs(deleteAfter - Date.now() - 14 * DAY) < MINUTE,
  );
  refused(
    "asking twice is refused",
    await request(),
    "deletion_already_requested",
  );
  const readBy = async (caller, userId) =>
    (
      await as(
        caller,
        `select user_id from public.account_deletions where user_id = $1`,
        [userId],
      )
    ).rows?.length ?? 0;
  check(
    "the patient can see it, another account can't",
    (await readBy(patient, patient.id)) === 1 &&
      (await readBy(secondPatient, patient.id)) === 0,
  );
  denied(
    "nobody writes the table directly",
    await as(
      patient,
      `update public.account_deletions set delete_after = now() where user_id = $1`,
      [patient.id],
    ),
  );
  check(
    "asking is audited",
    (await count(
      `select count(*) from public.audit_log
       where action = 'account.deletion_requested' and target_id = $1`,
    )) === 2,
  );

  const booking = await createAppointment(doctor, patient, { from: 900 }).then(
    () => ({ error: null }),
    (error) => ({ error }),
  );
  refused(
    "no new booking while it's scheduled",
    { ...booking, fn: "refuse_booking_during_deletion" },
    "account_deletion_pending",
  );

  // Undoing -------------------------------------------------------------------
  succeeded("the patient can undo it", await cancel());
  check("undoing removes the request", !(await deletionRow()));
  refused(
    "undoing with nothing asked is refused",
    await cancel(),
    "no_deletion_requested",
  );
  succeeded(
    "bookings work again",
    await createAppointment(doctor, patient, {
      from: 900,
    }).then(
      () => ({}),
      (error) => ({ error }),
    ),
  );
  await db.query(
    `update public.appointments set status = 'cancelled'
     where patient_id = $1 and starts_at > now()`,
    [patient.id],
  );

  // Data the purge should remove or keep ---------------------------------------
  const kept = await startedVisit(doctor, patient, { status: "completed" });
  await db.query(
    `update public.care_recipients
     set allergies = '{penicillin}', blood_group = 'A+', weight_kg = 70
     where id = $1`,
    [selfId],
  );
  const child = (
    await db.query(
      `insert into public.care_recipients (account_id, relation, first_name, last_name)
       values ($1, 'child', 'Sql', 'Child') returning id`,
      [patient.id],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.patient_documents
       (patient_id, care_recipient_id, kind, title, storage_path, content_type)
     values ($1::uuid, $2, 'other', 'Scan', $1::text || '/scan.pdf', 'application/pdf')`,
    [patient.id, selfId],
  );
  await db.query(
    `insert into private.checked_uploads (bucket, path, owner_id)
     values ('patient-documents', $1::text || '/scan.pdf', $1::uuid),
       ('patient-documents', $1::text || '/unsaved.pdf', $1::uuid)`,
    [patient.id],
  );
  const conversation = (
    await db.query(
      `insert into public.conversations (doctor_id, patient_id)
       values ($1, $2) returning id`,
      [doctor.id, patient.id],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.messages (conversation_id, sender_id, recipient_id, body)
     values ($1, $2, $3, 'Hello')`,
    [conversation, patient.id, doctor.id],
  );
  await db.query(
    `insert into public.notifications (user_id, kind, href)
     values ($1, 'appointment_booked', '/patient')`,
    [patient.id],
  );
  await db.query(
    `insert into public.patient_addresses
       (account_id, label, street_address, area, city, contact_phone)
     values ($1, 'Home', 'House 1', 'Gulberg', 'Lahore', '+923001234567')`,
    [patient.id],
  );

  // Due, then purged ------------------------------------------------------------
  succeeded("asking again", await request());
  refused(
    "the job leaves a request that isn't due",
    await rpc(service, "purge_account", { p_user_id: patient.id }),
    "deletion_not_due",
  );
  refused(
    "and won't mark it done",
    await rpc(service, "complete_account_deletion", { p_user_id: patient.id }),
    "deletion_not_due",
  );
  const claim = () => rpc(service, "claim_account_deletions");
  const claimedFor = (result) =>
    (result.data ?? []).find((row) => row.user_id === patient.id);
  check("a request that isn't due isn't claimed", !claimedFor(await claim()));

  await makeDue();
  refused(
    "once it's due it can't be undone",
    await cancel(),
    "deletion_in_progress",
  );
  const claimed = claimedFor(await claim());
  check(
    "the job claims it with every uploaded file",
    claimed?.document_paths?.length === 2 &&
      claimed.document_paths.includes(`${patient.id}/unsaved.pdf`),
    JSON.stringify(claimed?.document_paths),
  );
  check("not again within the hour", !claimedFor(await claim()));

  const purged = await rpc(service, "purge_account", { p_user_id: patient.id });
  check(
    "the job purges it, with the login still there",
    !purged.error && purged.data?.[0]?.purge_account === false,
    purged.error?.message ?? "",
  );
  await db.query(`update auth.users set deleted_at = now() where id = $1`, [
    patient.id,
  ]);
  const again = await rpc(service, "purge_account", { p_user_id: patient.id });
  check(
    "a retry after the login is gone purges again and says so",
    !again.error && again.data?.[0]?.purge_account === true,
    again.error?.message ?? "",
  );
  const gone = [
    ["patient_documents", "patient_id"],
    ["conversations", "patient_id"],
    ["notifications", "user_id"],
    ["patient_addresses", "account_id"],
    ["patient_profiles", "id"],
  ];
  for (const [table, column] of gone) {
    check(
      `${table} are removed`,
      (await count(
        `select count(*) from public.${table} where ${column} = $1`,
      )) === 0,
    );
  }
  check(
    "messages go with the conversation",
    (await count(
      `select count(*) from public.messages where sender_id = $1`,
    )) === 0,
  );
  check(
    "upload checks are removed",
    (await count(
      `select count(*) from private.checked_uploads where owner_id = $1`,
    )) === 0,
  );
  check(
    "the visit is kept",
    (await appointmentRow(kept))?.status === "completed",
  );
  const self = (
    await db.query(`select * from public.care_recipients where id = $1`, [
      selfId,
    ])
  ).rows[0];
  check(
    "the person in it stays, without the medical profile they typed in",
    self &&
      self.allergies.length === 0 &&
      self.blood_group === null &&
      self.weight_kg === null,
  );
  check(
    "a family member with no records goes",
    (await count(
      `select count(*) from public.care_recipients where id = $1`,
      child,
    )) === 0,
  );
  check(
    "consents are kept as evidence, withdrawn",
    (await count(
      `select count(*) from public.user_consents where user_id = $1`,
    )) > 0 &&
      (await count(
        `select count(*) from public.user_consents
         where user_id = $1 and withdrawn_at is null`,
      )) === 0,
  );

  succeeded(
    "the job marks it done",
    await rpc(service, "complete_account_deletion", { p_user_id: patient.id }),
  );
  check("it's recorded as done", Boolean((await deletionRow())?.completed_at));

  // A token issued before the deletion still works for up to an hour.
  const afterDeletion = (label, result) =>
    refused(
      label,
      { ...result, fn: "refuse_write_after_deletion" },
      "account_deleted",
    );
  afterDeletion(
    "a deleted account can't accept the terms again",
    await rpc(patient, "accept_consents", {
      p_consents: [{ document: "terms", version: "1.1" }],
    }),
  );
  afterDeletion(
    "or start a conversation",
    await db
      .query(
        `insert into public.conversations (doctor_id, patient_id)
         values ($1::uuid, $2::uuid)`,
        [doctor.id, patient.id],
      )
      .then(
        () => ({ error: null }),
        (error) => ({ error }),
      ),
  );
  const lateBooking = await createAppointment(doctor, patient, {
    from: 1200,
  }).then(
    () => ({ error: null }),
    (error) => ({ error }),
  );
  refused(
    "or book",
    { ...lateBooking, fn: "refuse_booking_during_deletion" },
    "account_deletion_pending",
  );
  check(
    "purging and finishing are audited",
    (await count(
      `select count(*) from public.audit_log
       where action in ('account.purged', 'account.deleted') and target_id = $1`,
    )) === 3,
  );

  // A request that keeps failing stops after five tries.
  succeeded("another patient asks", await request(secondPatient));
  await makeDue(secondPatient.id);
  await db.query(
    `update public.account_deletions set attempts = 5 where user_id = $1`,
    [secondPatient.id],
  );
  check(
    "five failed tries and it's left for a person",
    !((await claim()).data ?? []).some(
      (row) => row.user_id === secondPatient.id,
    ),
  );

  // The hourly job ---------------------------------------------------------------
  const { rows: jobs } = await db.query(
    `select schedule, command from cron.job where jobname = 'account-deletions'`,
  );
  check("the job runs hourly", jobs[0]?.schedule === "17 * * * *");
  denied(
    "a user can't start it",
    await rpc(patient, "request_account_deletions", {}, "private"),
  );
  const calls = async () =>
    Number(
      (
        await db.query(
          `select count(*) from net.requests where url like '%/api/cron/account-deletions'`,
        )
      ).rows[0].count,
    );
  const before = await calls();
  await db.query(jobs[0].command);
  const secrets = Number(
    (
      await db.query(
        `select count(*) from vault.decrypted_secrets
         where name in ('reminders_site_url', 'reminders_cron_secret')`,
      )
    ).rows[0].count,
  );
  check(
    "with nothing due it doesn't call the route",
    (await calls()) === before,
  );
  await db.query(
    `update public.account_deletions set attempts = 0, last_attempt_at = null
     where user_id = $1`,
    [secondPatient.id],
  );
  await db.query(jobs[0].command);
  check(
    "with a due request it calls the route",
    (await calls()) === before + (secrets === 2 ? 1 : 0),
    `${secrets} secrets`,
  );
}

// NTF-04: bounces, spam reports and who still gets email.
async function testEmailDelivery({ patient, secondPatient, thirdPatient }) {
  section("Email delivery (NTF-04)");

  const service = { role: "service_role" };
  const event = (
    kind,
    email,
    { id = randomUUID(), at = new Date(), ...rest } = {},
  ) =>
    rpc(
      rest.caller === undefined ? service : rest.caller,
      "record_email_event",
      {
        p_provider: "test",
        p_event_id: id,
        p_kind: kind,
        p_addresses: Array.isArray(email) ? email : [email],
        p_occurred_at: at,
      },
    );
  const isNew = (result) => result.data?.[0]?.record_email_event;
  const claim = (email, kind, caller = service) =>
    rpc(caller, "claim_email_send", { p_email: email, p_kind: kind });
  const maySend = async (email, kind) =>
    (await claim(email, kind)).data?.[0]?.claim_email_send;
  const problem = async (caller) =>
    (await rpc(caller, "get_my_email_problem")).data?.[0]
      ?.get_my_email_problem ?? null;
  const resume = (caller) => rpc(caller, "resume_my_emails");
  const age = (email, column, interval) =>
    db.query(
      `update public.email_suppressions set ${column} = now() - $2::interval
       where address_hash = private.email_hash($1)`,
      [email, interval],
    );

  for (const [who, caller] of [
    ["a guest", null],
    ["a patient", patient],
  ]) {
    denied(
      `${who} can't record an event`,
      await event("bounce", "a@b.pk", { caller }),
    );
    denied(
      `${who} can't ask about an address`,
      await claim("a@b.pk", "update", caller),
    );
    denied(
      `${who} can't give a try back`,
      await rpc(caller, "release_email_send", { p_email: "a@b.pk" }),
    );
    denied(
      `${who} can't clear a bounce`,
      await rpc(caller, "mark_email_working", { p_email: "a@b.pk" }),
    );
    for (const table of ["email_suppressions", "email_events"]) {
      denied(
        `${who} can't read ${table}`,
        await as(caller, `select * from public.${table}`),
      );
    }
  }
  denied(
    "a guest has no address to ask about",
    await rpc(null, "get_my_email_problem"),
  );
  denied("a guest can't turn emails on", await resume(null));
  denied(
    "a patient can't run the purge",
    await rpc(patient, "purge_email_events", {}, "private"),
  );

  refused(
    "an unknown event kind",
    await event("open", "a@b.pk"),
    "invalid_event",
  );
  refused("an event about nobody", await event("bounce", []), "invalid_event");
  refused(
    "an event without an id",
    await event("bounce", "a@b.pk", { id: "" }),
    "invalid_event",
  );
  refused(
    "an unknown email kind",
    await claim("a@b.pk", "promo"),
    "invalid_email_kind",
  );

  // A clean address.
  check(
    "a clean address gets updates",
    (await maySend(patient.email, "update")) === true,
  );
  check("and has no problem to show", (await problem(patient)) === null);
  succeeded(
    "turning on emails that are on does nothing",
    await resume(patient),
  );

  // A bounce.
  const id = randomUUID();
  check(
    "a bounce is recorded",
    isNew(await event("bounce", patient.email.toUpperCase(), { id })) === true,
  );
  check(
    "the same event again isn't new",
    isNew(await event("bounce", patient.email, { id })) === false,
  );
  check("the person sees it", (await problem(patient)) === "bounced");
  check("someone else doesn't", (await problem(secondPatient)) === null);
  check(
    "updates stop, whatever the case",
    (await maySend(` ${patient.email.toUpperCase()}`, "update")) === false,
  );
  check(
    "an account email still gets one try",
    (await maySend(patient.email, "account")) === true,
  );
  check(
    "and only one that day",
    (await maySend(patient.email, "account")) === false,
  );
  succeeded(
    "an email that never left gives its try back",
    await rpc(service, "release_email_send", { p_email: patient.email }),
  );
  check(
    "so the next one goes",
    (await maySend(patient.email, "account")) === true,
  );
  await age(patient.email, "retried_at", "25 hours");
  check(
    "with another the next day",
    (await maySend(patient.email, "account")) === true,
  );
  const { rows: stored } = await db.query(
    `select * from public.email_suppressions where address_hash = private.email_hash($1)`,
    [patient.email],
  );
  check(
    "only a hash of the address is stored",
    stored.length === 1 && !JSON.stringify(stored).includes("@"),
  );

  // Opening an emailed link clears it.
  succeeded(
    "an opened link clears the bounce",
    await rpc(service, "mark_email_working", { p_email: patient.email }),
  );
  check(
    "updates go out again",
    (await maySend(patient.email, "update")) === true,
  );
  await event("bounce", patient.email, {
    at: new Date(Date.now() - 60 * MINUTE),
  });
  check(
    "a late event from before then changes nothing",
    (await problem(patient)) === null,
  );
  await event("bounce", patient.email, { at: new Date(Date.now() + DAY) });
  check("a new bounce counts", (await problem(patient)) === "bounced");
  succeeded(
    "an opened link doesn't use up the day's turn",
    await resume(patient),
  );
  await event("bounce", patient.email);
  refused(
    "turning emails on again the same day",
    await resume(patient),
    "resumed_recently",
  );
  await age(patient.email, "resumed_at", "25 hours");
  succeeded("the next day it works", await resume(patient));
  check(
    "and updates go out",
    (await maySend(patient.email, "update")) === true,
  );

  // A spam report.
  await event("complaint", [secondPatient.email, thirdPatient.email]);
  check("a spam report shows", (await problem(secondPatient)) === "complained");
  check(
    "for everyone it names",
    (await problem(thirdPatient)) === "complained",
  );
  check(
    "updates stop",
    (await maySend(secondPatient.email, "update")) === false,
  );
  check(
    "a password reset never does",
    (await maySend(secondPatient.email, "account")) === true &&
      (await maySend(secondPatient.email, "account")) === true,
  );
  await rpc(service, "mark_email_working", { p_email: secondPatient.email });
  check(
    "opening a link doesn't undo it",
    (await problem(secondPatient)) === "complained",
  );
  succeeded("the person can", await resume(secondPatient));
  check(
    "and gets updates again",
    (await maySend(secondPatient.email, "update")) === true,
  );

  // Deleting the account forgets the address.
  await rpc(thirdPatient, "request_account_deletion");
  await db.query(
    `update public.account_deletions
     set requested_at = now() - interval '15 days', delete_after = now() - interval '1 day'
     where user_id = $1`,
    [thirdPatient.id],
  );
  succeeded(
    "the account is purged",
    await rpc(service, "purge_account", { p_user_id: thirdPatient.id }),
  );
  const listed = async (email) =>
    (
      await db.query(
        `select 1 from public.email_suppressions where address_hash = private.email_hash($1)`,
        [email],
      )
    ).rows.length > 0;
  check("its address is forgotten", !(await listed(thirdPatient.email)));

  // Retention.
  await event("bounce", "old@example.invalid");
  await age("old@example.invalid", "bounced_at", "200 days");
  await age(secondPatient.email, "cleared_at", "91 days");
  await db.query(
    `update public.email_events set created_at = now() - interval '91 days'`,
  );
  await event("bounce", "new@example.invalid");
  const { rows: jobs } = await db.query(
    `select command from cron.job where jobname = 'email-event-purge'`,
  );
  await db.query(jobs[0].command);
  const { rows: left } = await db.query(
    `select count(*) from public.email_events`,
  );
  check("old events go", Number(left[0].count) === 1);
  check("a cleared address goes", !(await listed(secondPatient.email)));
  check("one that still bounces stays", await listed("old@example.invalid"));
}

// Listings anyone may read: no patient is in them.
const PUBLIC_READS = new Set([
  "doctor_availability",
  "doctor_directory",
  "lab_collection_areas",
  "lab_directory",
  "lab_directory_accreditations",
  "lab_directory_branch_hours",
  "lab_directory_branches",
  "lab_package_offers",
  "lab_test_catalog",
  "lab_test_offers",
  "lab_test_types",
]);

// What an admin reviews on their own session; the rest comes from functions.
const ADMIN_READS = new Set(["lab_accreditations"]);

// PRV-03. What someone with no link to anyone can read. Runs last, when nearly
// every table holds other people's rows. A row counts as theirs if it names them.
async function testStrangersReadNothing() {
  section("A stranger reads nobody's records (PRV-03)");

  // The two tables the other groups leave empty.
  const day = (offset) =>
    new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  succeeded(
    "a doctor is away",
    await rpc(await createDoctor(), "add_doctor_time_off", {
      p_starts_on: day(30),
      p_ends_on: day(31),
    }),
  );
  await db.query(
    `insert into public.lab_accreditations
       (lab_id, body, standard, certificate_number, valid_until, status)
     values ($1, 'other', 'ISO 9001', 'STRANGER-1', current_date + 30, 'approved')`,
    [(await createLab({ status: "approved" })).id],
  );

  const { rows: relations } = await db.query(`
    select c.relname as name, r.role,
      array_agg(quote_ident(a.attname) order by a.attnum) as columns
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    cross join (values ('anon'), ('authenticated')) as r (role)
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')
      and has_column_privilege(r.role, c.oid, a.attnum, 'select')
    group by c.relname, r.role
  `);

  const visibleTo = async (caller) => {
    const role = caller ? "authenticated" : "anon";
    const visible = [];
    for (const { name, columns } of relations.filter((r) => r.role === role)) {
      const { rows, error } = await as(
        caller,
        `select count(*)::int as others from public.${name} as t
         where position($1 in row(${columns.map((column) => `t.${column}`).join(", ")})::text) = 0`,
        [caller?.id ?? "nobody"],
      );
      if (error) visible.push(`${name} failed: ${error.message}`);
      else if (rows[0].others > 0) visible.push(name);
    }
    return visible.sort();
  };
  const sees = async (label, caller, allowed) => {
    const extra = (await visibleTo(caller)).filter((n) => !allowed.has(n));
    check(label, extra.length === 0, extra.join(", "));
  };

  await sees("a guest sees only what's public", null, PUBLIC_READS);
  await sees("a new patient", await createUser("patient"), PUBLIC_READS);
  await sees("an approved doctor", await createDoctor(), PUBLIC_READS);
  await sees(
    "an approved lab",
    await createLab({ status: "approved" }),
    PUBLIC_READS,
  );
  await sees(
    "a doctor's account with no profile",
    await createUser("doctor"),
    PUBLIC_READS,
  );
  await sees(
    "a lab account with no lab",
    await createUser("lab"),
    PUBLIC_READS,
  );
  await sees(
    "an admin sees their own work, and no clinical record",
    await createUser("admin"),
    new Set([...PUBLIC_READS, ...ADMIN_READS]),
  );
  await sees(
    "an admin before two-factor sees no more than anyone",
    { ...(await createUser("admin")), aal: "aal1" },
    PUBLIC_READS,
  );

  // A table with nobody's rows in it would pass whatever its policy says.
  const readable = relations.filter((r) => r.role === "authenticated");
  const empty = [];
  for (const { name } of readable) {
    const { rows } = await db.query(`select 1 from public.${name} limit 1`);
    if (rows.length === 0) empty.push(name);
  }
  check(
    `all ${readable.length} readable tables and views had rows to hide`,
    empty.length === 0,
    empty.join(", "),
  );
}

const globalGuestFunctions = [];
const globalGuestTables = [];

// Fresh patients per group, so one group's visits can't overlap another's.
const freshPatients = async () => ({
  patient: await createPatient(),
  secondPatient: await createPatient(),
  thirdPatient: await createPatient(),
});

try {
  await testDirectory(await freshPatients());
  await testBooking(await freshPatients());
  await testCancel(await freshPatients());
  await testOutcome(await freshPatients());
  await testSchedule(await freshPatients());
  await testCalls(await freshPatients());
  await testPrescriptions(await freshPatients());
  await testVisitSummaries(await freshPatients());
  await testLabOrders(await freshPatients());
  await testPatientDocuments(await freshPatients());
  await testVerification(await freshPatients());
  await testReview(await freshPatients());
  await testSignatures(await freshPatients());
  await testPrintDetails(await freshPatients());
  await testLabVerification(await freshPatients());
  await testLabCatalog(await freshPatients());
  await testHomeCollection(await freshPatients());
  await testLabBooking(await freshPatients());
  await testCareRecipients(await freshPatients());
  await testDoctorMedicalProfiles(await freshPatients());
  await testFamilyMembers(await freshPatients());
  await testPatientAddresses(await freshPatients());
  await testPatientProfile(await freshPatients());
  await testSecondFactor(await freshPatients());
  await testRecoveryCodes(await freshPatients());
  await testSecurityAudit(await freshPatients());
  await testRateLimits(await freshPatients());
  await testNotifications(await freshPatients());
  await testTimeOff(await freshPatients());
  await testReminders();
  await testReminderRetries();
  await testCurrentEmails();
  await testReminderSchedule();
  await testMedicineReminderSettings();
  await testNotificationPreferences();
  await testMessaging();
  await testMedicineReminders();
  await testLabPayments();
  // After the catalog and booking groups, which count every lab offering a test.
  await testLabOrderResults(await freshPatients());
  await testLabResultsInbox(await freshPatients());
  await testLabStaff(await freshPatients());
  await testLabCollectors(await freshPatients());
  await testLabSamples(await freshPatients());
  await testLabReportSignOff(await freshPatients());
  await testLabReportCorrections(await freshPatients());
  await testLabCollectorDay(await freshPatients());
  await testLabTurnaround(await freshPatients());
  await testLabOverview(await freshPatients());
  await testDocumentVerification(await freshPatients());
  await testLabReportVerification(await freshPatients());
  await testLabProfile(await freshPatients());
  await testDoctorLists(await freshPatients());
  await testPatientTodos(await freshPatients());
  await testAccountDeletion(await freshPatients());
  await testCallWaiting(await freshPatients());
  await testSupportTickets(await freshPatients());
  await testSupportInbox(await freshPatients());
  await testEmailDelivery(await freshPatients());
  await testPhoneNumbers();
  await testConsents();
  await testStrangersReadNothing();
  await testUpgrade();
  await testReminderUpgrade();
  await testSchemaRules();
  await testEveryRefusalIsTested();
} catch (error) {
  failures++;
  console.log(`ABORTED: ${error.stack ?? error.message}`);
} finally {
  await db.close();
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
