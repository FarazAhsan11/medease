// Medical certificates (RX-05): sick leave or fitness to resume, issued by
// the doctor for one visit. Safe to import from client components.

import type { Appointment } from "@/features/appointments/lib/appointments";
import type { CareRecipientRelation } from "@/features/family/lib/relations";
import {
  getPrescribeBlock,
  PRESCRIBE_WINDOW_DAYS,
  type PrescribeBlock,
} from "@/features/prescriptions/lib/prescriptions";
import {
  addDaysToDateKey,
  daysBetweenDateKeys,
  formatDateKey,
  toDateKey,
} from "@/lib/datetime";

export const CERTIFICATE_KINDS = ["sick_leave", "fitness"] as const;
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number];
export const certificateKindLabels: Record<CertificateKind, string> = {
  sick_leave: "Sick leave",
  fitness: "Fitness to resume",
};

// Keep in step with issue_medical_certificate in the document verification
// migration. Sick leave may start up to 3 days before the visit (the visit is
// the assessment) and lasts at most 14 days; fitness to resume starts between
// the visit and 14 days after.
export const SICK_LEAVE_BACKDATE_DAYS = 3;
export const SICK_LEAVE_MAX_DAYS = 14;
export const FITNESS_AHEAD_DAYS = 14;
export const MAX_REMARK = 300;

export type CertificateStatus = "active" | "cancelled";

export type Certificate = {
  id: string;
  appointmentId: string;
  doctorId: string;
  patientId: string;
  kind: CertificateKind;
  // Clinic-time date keys.
  assessedOn: string;
  startsOn: string;
  endsOn: string | null;
  remark: string | null;
  status: CertificateStatus;
  doctorName: string;
  doctorSpecialization: string;
  doctorLicense: string;
  clinicAddress: string;
  careRecipientId: string;
  careRecipientName: string;
  careRecipientRelation: CareRecipientRelation;
  timezone: string;
  verificationCode: string;
  issuedAt: string;
  cancelledAt: string | null;
  cancellationReason: string | null;
};

export type CertificateRow = {
  id: string;
  appointment_id: string;
  doctor_id: string;
  patient_id: string;
  kind: CertificateKind;
  assessed_on: string;
  starts_on: string;
  ends_on: string | null;
  remark: string | null;
  status: CertificateStatus;
  doctor_name: string;
  doctor_specialization: string;
  doctor_license: string;
  clinic_address: string;
  care_recipient_id: string;
  care_recipient_name: string;
  care_recipient_relation: CareRecipientRelation;
  timezone: string;
  verification_code: string;
  issued_at: string;
  cancelled_at: string | null;
  cancellation_reason: string | null;
};

export const CERTIFICATE_COLUMNS =
  "id, appointment_id, doctor_id, patient_id, kind, assessed_on, starts_on, ends_on, remark, status, doctor_name, doctor_specialization, doctor_license, clinic_address, care_recipient_id, care_recipient_name, care_recipient_relation, timezone, verification_code, issued_at, cancelled_at, cancellation_reason";

export const toCertificate = (row: CertificateRow): Certificate => ({
  id: row.id,
  appointmentId: row.appointment_id,
  doctorId: row.doctor_id,
  patientId: row.patient_id,
  kind: row.kind,
  assessedOn: row.assessed_on,
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  remark: row.remark,
  status: row.status,
  doctorName: row.doctor_name,
  doctorSpecialization: row.doctor_specialization,
  doctorLicense: row.doctor_license,
  clinicAddress: row.clinic_address,
  careRecipientId: row.care_recipient_id,
  careRecipientName: row.care_recipient_name,
  careRecipientRelation: row.care_recipient_relation,
  timezone: row.timezone,
  verificationCode: row.verification_code,
  issuedAt: row.issued_at,
  cancelledAt: row.cancelled_at,
  cancellationReason: row.cancellation_reason,
});

// "From 2 Dec 2026 to 5 Dec 2026 (4 days)" or "From 6 Dec 2026".
export function describeCertificatePeriod({
  kind,
  startsOn,
  endsOn,
}: Pick<Certificate, "kind" | "startsOn" | "endsOn">) {
  if (kind === "fitness" || !endsOn) {
    return `From ${formatDateKey(startsOn)}`;
  }
  const days = daysBetweenDateKeys(startsOn, endsOn) + 1;
  return `${formatDateKey(startsOn)} to ${formatDateKey(endsOn)} (${days} ${days === 1 ? "day" : "days"})`;
}

// Same window as a prescription; issue_medical_certificate checks it too.
export const getCertificateBlock = (
  appointment: Pick<Appointment, "status" | "startsAt">,
  now?: number,
): PrescribeBlock | null => getPrescribeBlock(appointment, now);

export const certificateBlockMessages: Record<PrescribeBlock, string> = {
  cancelled: "This appointment was cancelled, so it can't have a certificate.",
  no_show:
    "This appointment was marked as a no-show, so it can't have a certificate.",
  not_started:
    "You can issue a certificate once the appointment has started, during or after the call.",
  window_closed: `Certificates can be issued up to ${PRESCRIBE_WINDOW_DAYS} days after the appointment.`,
};

// The dates a doctor can pick, as clinic-time date keys.
export function certificateDateRanges(
  appointment: Pick<Appointment, "startsAt" | "timezone">,
) {
  const visitDay = toDateKey(appointment.startsAt, appointment.timezone);
  return {
    visitDay,
    sickLeaveStart: {
      min: addDaysToDateKey(visitDay, -SICK_LEAVE_BACKDATE_DAYS),
      max: visitDay,
    },
    fitnessStart: {
      min: visitDay,
      max: addDaysToDateKey(visitDay, FITNESS_AHEAD_DAYS),
    },
  };
}
