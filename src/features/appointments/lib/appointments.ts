// Appointment shape shared by the patient and doctor dashboards, plus small
// pure helpers. Safe to import from client components.

import type { CareRecipientRelation } from "@/features/family/lib/relations";

export type AppointmentStatus =
  "booked" | "completed" | "cancelled" | "no_show";

export type Appointment = {
  id: string;
  doctorId: string;
  patientId: string;
  // Who the visit is for: the account holder or a family member.
  careRecipientId: string;
  // Snapshot of that person's name and relation when booked. patientName is
  // always the account holder, who books and gets the emails.
  careRecipientName: string;
  careRecipientRelation: CareRecipientRelation;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  reason: string | null;
  doctorName: string;
  doctorSpecialization: string;
  consultationFee: number;
  timezone: string;
  patientName: string;
  // The address at booking, kept as history; emails use the current one (FIX-11).
  patientEmail: string;
  patientPhone: string | null;
  cancelledBy: "patient" | "doctor" | null;
  cancellationReason: string | null;
  callStartedAt: string | null;
  callEndedAt: string | null;
  // When the visit was first marked completed or a no-show (FIX-13).
  outcomeSetAt: string | null;
  createdAt: string;
};

export type AppointmentRow = {
  id: string;
  doctor_id: string;
  patient_id: string;
  care_recipient_id: string;
  care_recipient_name: string;
  care_recipient_relation: CareRecipientRelation;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  reason: string | null;
  doctor_name: string;
  doctor_specialization: string;
  consultation_fee: number;
  timezone: string;
  patient_name: string;
  patient_email: string;
  patient_phone: string | null;
  cancelled_by: "patient" | "doctor" | null;
  cancellation_reason: string | null;
  call_started_at: string | null;
  call_ended_at: string | null;
  outcome_set_at: string | null;
  created_at: string;
};

export function toAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    doctorId: row.doctor_id,
    patientId: row.patient_id,
    careRecipientId: row.care_recipient_id,
    careRecipientName: row.care_recipient_name,
    careRecipientRelation: row.care_recipient_relation,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: row.status,
    reason: row.reason,
    doctorName: row.doctor_name,
    doctorSpecialization: row.doctor_specialization,
    consultationFee: row.consultation_fee,
    timezone: row.timezone,
    patientName: row.patient_name,
    patientEmail: row.patient_email,
    patientPhone: row.patient_phone,
    cancelledBy: row.cancelled_by,
    cancellationReason: row.cancellation_reason,
    callStartedAt: row.call_started_at,
    callEndedAt: row.call_ended_at,
    outcomeSetAt: row.outcome_set_at,
    createdAt: row.created_at,
  };
}

// Video calls open 5 minutes early and close 15 minutes after the slot ends,
// never sooner than 30 minutes after the start. Keep in sync with
// call_closes_at in the booking fixes migration.
export const CALL_WINDOW = {
  earlyMinutes: 5,
  afterEndMinutes: 15,
  minLengthMinutes: 30,
} as const;
const MINUTE_MS = 60_000;

export function getCallWindow(startsAt: string, endsAt: string) {
  const start = Date.parse(startsAt);
  return {
    opensAt: start - CALL_WINDOW.earlyMinutes * MINUTE_MS,
    closesAt: Math.max(
      Date.parse(endsAt) + CALL_WINDOW.afterEndMinutes * MINUTE_MS,
      start + CALL_WINDOW.minLengthMinutes * MINUTE_MS,
    ),
  };
}

// Not started yet (still cancellable).
export const isUpcoming = (appointment: Appointment, now = Date.now()) =>
  appointment.status === "booked" && Date.parse(appointment.startsAt) > now;

// Not started, or started but the call window is still open.
export const isActive = (appointment: Appointment, now = Date.now()) =>
  appointment.status === "booked" &&
  now < getCallWindow(appointment.startsAt, appointment.endsAt).closesAt;

// Started and the call window is open right now.
export const isInProgress = (appointment: Appointment, now = Date.now()) =>
  isActive(appointment, now) && !isUpcoming(appointment, now);

// A visit that took place: started, and not cancelled or missed. One still
// waiting for the doctor's outcome counts.
export const hasTakenPlace = (appointment: Appointment, now = Date.now()) =>
  (appointment.status === "completed" || appointment.status === "booked") &&
  Date.parse(appointment.startsAt) <= now;

// Booked but already started: waiting for the doctor to record the outcome.
export const needsOutcome = (appointment: Appointment, now = Date.now()) =>
  appointment.status === "booked" && Date.parse(appointment.startsAt) <= now;

// A completed or no-show mark can be changed for 24 hours after it was first
// set. Keep in sync with set_appointment_outcome.
export const OUTCOME_CHANGE_HOURS = 24;

export function outcomeChangeClosesAt(appointment: Appointment) {
  if (appointment.status !== "completed" && appointment.status !== "no_show") {
    return null;
  }
  if (!appointment.outcomeSetAt) return null;
  return (
    Date.parse(appointment.outcomeSetAt) + OUTCOME_CHANGE_HOURS * 60 * MINUTE_MS
  );
}

// Whether the doctor can still switch the outcome. A completed visit with a
// prescription, lab order or summary can't become a no-show.
export const canChangeOutcome = (
  appointment: Appointment,
  allowNoShow: boolean,
  now = Date.now(),
) =>
  (outcomeChangeClosesAt(appointment) ?? 0) > now &&
  (appointment.status === "no_show" || allowNoShow);

export function groupAppointments(
  appointments: Appointment[],
  now = Date.now(),
) {
  const upcoming = appointments
    .filter((item) => isActive(item, now))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const past = appointments
    .filter((item) => item.status !== "cancelled" && !isActive(item, now))
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
  const cancelled = appointments
    .filter((item) => item.status === "cancelled")
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));

  return { upcoming, past, cancelled };
}
