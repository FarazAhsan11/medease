import "server-only";

import { z } from "zod";

import {
  CERTIFICATE_COLUMNS,
  toCertificate,
  type CertificateRow,
} from "@/features/certificates/lib/certificates";
import { createClient } from "@/lib/supabase/server";

// Row level security limits rows to the certificate's patient and doctor;
// the explicit filters keep queries on the right index.

// With a person, only theirs (PRO-03), filtered before the row cap.
export async function listPatientCertificates(
  patientId: string,
  careRecipientId?: string | null,
) {
  const supabase = await createClient();
  let query = supabase
    .from("medical_certificates")
    .select(CERTIFICATE_COLUMNS)
    .eq("patient_id", patientId);
  if (careRecipientId) query = query.eq("care_recipient_id", careRecipientId);
  const { data, error } = await query
    .order("issued_at", { ascending: false })
    .limit(200)
    .returns<CertificateRow[]>();

  if (error) throw new Error(`medical_certificates: ${error.message}`);
  return data.map(toCertificate);
}

// One appointment's certificates, newest first: at most one active.
export async function listAppointmentCertificates(appointmentId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("medical_certificates")
    .select(CERTIFICATE_COLUMNS)
    .eq("appointment_id", appointmentId)
    .order("issued_at", { ascending: false })
    .returns<CertificateRow[]>();

  if (error) throw new Error(`medical_certificates: ${error.message}`);
  return data.map(toCertificate);
}

export async function getCertificate(certificateId: string) {
  if (!z.uuid().safeParse(certificateId).success) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("medical_certificates")
    .select(CERTIFICATE_COLUMNS)
    .eq("id", certificateId)
    .maybeSingle<CertificateRow>();

  if (error) throw new Error(`medical_certificates: ${error.message}`);
  return data ? toCertificate(data) : null;
}
