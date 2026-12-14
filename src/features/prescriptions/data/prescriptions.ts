import "server-only";

import { z } from "zod";

import {
  toPrescription,
  type PrescriptionRow,
  type PrescriptionSummary,
} from "@/features/prescriptions/lib/prescriptions";
import { createClient } from "@/lib/supabase/server";

const PRESCRIPTION_COLUMNS =
  "id, appointment_id, doctor_id, patient_id, status, diagnosis, advice, doctor_name, doctor_specialization, doctor_license, clinic_address, patient_name, care_recipient_id, care_recipient_name, care_recipient_relation, patient_age_months, patient_gender, patient_weight_kg, doctor_signature_path, timezone, replaces_id, issued_at, verification_code, cancelled_at, cancellation_reason, prescription_items(id, sort_order, medicine, strength, form, dose, frequency, dose_times, meal, duration_days, instructions)";

// Row level security already limits rows to the prescription's own patient
// and doctor; the explicit filters keep queries on the right index.
// Replaced versions are history only, so lists leave them out.

// With a person, only theirs (PRO-03), filtered before the row cap.
export async function listPatientPrescriptions(
  patientId: string,
  careRecipientId?: string | null,
) {
  const supabase = await createClient();
  let query = supabase
    .from("prescriptions")
    .select(PRESCRIPTION_COLUMNS)
    .eq("patient_id", patientId);
  if (careRecipientId) query = query.eq("care_recipient_id", careRecipientId);
  const { data, error } = await query
    .neq("status", "replaced")
    .order("issued_at", { ascending: false })
    .limit(200)
    .returns<PrescriptionRow[]>();

  if (error) throw new Error(`prescriptions: ${error.message}`);
  return data.map(toPrescription);
}

// The active prescription and any cancelled ones for one appointment,
// newest first.
export async function listAppointmentPrescriptions(appointmentId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("prescriptions")
    .select(PRESCRIPTION_COLUMNS)
    .eq("appointment_id", appointmentId)
    .neq("status", "replaced")
    .order("issued_at", { ascending: false })
    .returns<PrescriptionRow[]>();

  if (error) throw new Error(`prescriptions: ${error.message}`);
  return data.map(toPrescription);
}

export async function getPrescription(prescriptionId: string) {
  if (!z.uuid().safeParse(prescriptionId).success) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("prescriptions")
    .select(PRESCRIPTION_COLUMNS)
    .eq("id", prescriptionId)
    .maybeSingle<PrescriptionRow>();

  if (error) throw new Error(`prescriptions: ${error.message}`);
  return data ? toPrescription(data) : null;
}

// The version that replaced this one, for old links to an edited prescription.
export async function getReplacementId(prescriptionId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("prescriptions")
    .select("id")
    .eq("replaces_id", prescriptionId)
    .maybeSingle<{ id: string }>();

  if (error) throw new Error(`prescriptions: ${error.message}`);
  return data?.id ?? null;
}

type SummaryRow = {
  id: string;
  appointment_id: string;
  status: PrescriptionSummary["status"];
  issued_at: string;
  prescription_items: { medicine: string; sort_order: number }[];
};

// For a doctor's appointment lists, keyed by appointment id: the active
// prescription, or else the latest cancelled one. For one patient, or for the
// appointments on one page of a list.
export async function getDoctorPrescriptionSummaries(
  doctorId: string,
  filter: { careRecipientId: string } | { appointmentIds: string[] },
) {
  if ("appointmentIds" in filter && filter.appointmentIds.length === 0) {
    return {};
  }

  const supabase = await createClient();
  let query = supabase
    .from("prescriptions")
    .select(
      "id, appointment_id, status, issued_at, prescription_items(medicine, sort_order)",
    )
    .eq("doctor_id", doctorId);
  query =
    "careRecipientId" in filter
      ? query.eq("care_recipient_id", filter.careRecipientId)
      : query.in("appointment_id", filter.appointmentIds);

  const { data, error } = await query
    .neq("status", "replaced")
    .order("issued_at", { ascending: false })
    .limit(1000)
    .returns<SummaryRow[]>();

  if (error) throw new Error(`prescriptions: ${error.message}`);

  const summaries: Record<string, PrescriptionSummary> = {};
  for (const row of data) {
    const existing = summaries[row.appointment_id];
    if (existing && (existing.status === "active" || row.status !== "active")) {
      continue;
    }
    summaries[row.appointment_id] = {
      id: row.id,
      status: row.status,
      medicines: [...row.prescription_items]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((item) => item.medicine),
    };
  }
  return summaries;
}
