import "server-only";

import { cache } from "react";
import { z } from "zod";

import {
  toAppointment,
  type AppointmentRow,
} from "@/features/appointments/lib/appointments";
import { createClient } from "@/lib/supabase/server";

export const APPOINTMENT_COLUMNS =
  "id, doctor_id, patient_id, care_recipient_id, care_recipient_name, care_recipient_relation, starts_at, ends_at, status, reason, doctor_name, doctor_specialization, consultation_fee, timezone, patient_name, patient_email, patient_phone, cancelled_by, cancellation_reason, call_started_at, call_ended_at, outcome_set_at, created_at";

// Row level security already limits rows to the signed-in user; the explicit
// filters keep queries on the right index.

// With a person, only the visits for them (PRO-03), filtered in the query so
// the row cap never hides them.
export async function listPatientAppointments(
  patientId: string,
  careRecipientId?: string | null,
) {
  const supabase = await createClient();
  let query = supabase
    .from("appointments")
    .select(APPOINTMENT_COLUMNS)
    .eq("patient_id", patientId);
  if (careRecipientId) query = query.eq("care_recipient_id", careRecipientId);
  const { data, error } = await query
    .order("starts_at", { ascending: false })
    .limit(200)
    .returns<AppointmentRow[]>();

  if (error) throw new Error(`appointments: ${error.message}`);
  return data.map(toAppointment);
}

// The patient's next booked visits, soonest first, for the overview. A visit
// that ended in the last half hour is included so one whose call is still
// open shows (it closes 15 minutes after the end); filtering on the end keeps
// past visits still waiting for an outcome from taking the rows. Callers drop
// the closed ones with `groupAppointments`.
export async function listUpcomingPatientAppointments(
  patientId: string,
  careRecipientId: string | null,
  limit = 5,
) {
  const supabase = await createClient();
  let query = supabase
    .from("appointments")
    .select(APPOINTMENT_COLUMNS)
    .eq("patient_id", patientId)
    .eq("status", "booked")
    .gt("ends_at", new Date(Date.now() - 30 * 60 * 1000).toISOString());
  if (careRecipientId) query = query.eq("care_recipient_id", careRecipientId);
  const { data, error } = await query
    .order("starts_at", { ascending: true })
    .limit(limit)
    .returns<AppointmentRow[]>();

  if (error) throw new Error(`appointments: ${error.message}`);
  return data.map(toAppointment);
}

export async function listDoctorAppointments(
  doctorId: string,
  { since }: { since?: Date } = {},
) {
  const supabase = await createClient();
  let query = supabase
    .from("appointments")
    .select(APPOINTMENT_COLUMNS)
    .eq("doctor_id", doctorId);
  if (since) query = query.gte("starts_at", since.toISOString());

  const { data, error } = await query
    .order("starts_at", { ascending: true })
    .limit(1000)
    .returns<AppointmentRow[]>();

  if (error) throw new Error(`appointments: ${error.message}`);
  return data.map(toAppointment);
}

// One doctor's appointments with one person treated (PRO-03), newest first.
export async function listDoctorPatientAppointments(
  doctorId: string,
  careRecipientId: string,
) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("appointments")
    .select(APPOINTMENT_COLUMNS)
    .eq("doctor_id", doctorId)
    .eq("care_recipient_id", careRecipientId)
    .order("starts_at", { ascending: false })
    .limit(500)
    .returns<AppointmentRow[]>();

  if (error) throw new Error(`appointments: ${error.message}`);
  return data.map(toAppointment);
}

// One appointment, for its own patient or doctor only (row level security).
// Cached per request: a page and the view inside it may both need it.
export const getAppointment = cache(async (appointmentId: string) => {
  if (!z.uuid().safeParse(appointmentId).success) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("appointments")
    .select(APPOINTMENT_COLUMNS)
    .eq("id", appointmentId)
    .maybeSingle<AppointmentRow>();

  if (error) throw new Error(`appointments: ${error.message}`);
  return data ? toAppointment(data) : null;
});
