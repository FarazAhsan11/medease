import "server-only";

import { z } from "zod";

import { getAppointmentNotes } from "@/features/appointments/data/appointment-notes";
import { listDoctorPatientAppointments } from "@/features/appointments/data/appointments";
import {
  hasTakenPlace,
  isUpcoming,
} from "@/features/appointments/lib/appointments";
import { countPreviousVisits } from "@/features/doctor-dashboard/lib/practice";
import { bookedByLabel } from "@/features/family/lib/relations";
import { getMedicalProfiles } from "@/features/medical-profile/data/medical-profiles";
import { getDoctorPrescriptionSummaries } from "@/features/prescriptions/data/prescriptions";
import { getLabOrders } from "@/features/lab-orders/data/lab-orders";
import { getVisitSummaries } from "@/features/visit-summaries/data/visit-summaries";

// What one doctor has for one person treated (PRO-03): their visits together,
// with the notes, summaries, prescriptions and lab orders the doctor wrote. A
// child's chart is the child's, not the parent's account. Every read goes
// through row level security, so another doctor's records never appear. Only
// for a person the doctor has seen: an upcoming booking alone opens nothing.
// Documents the patient uploads join once they can share them (REC-03).
export async function getPatientChart(
  doctorId: string,
  careRecipientId: string,
) {
  if (!z.uuid().safeParse(careRecipientId).success) return null;

  const [appointments, prescriptions] = await Promise.all([
    listDoctorPatientAppointments(doctorId, careRecipientId),
    getDoctorPrescriptionSummaries(doctorId, { careRecipientId }),
  ]);
  const now = Date.now();
  // Appointments come newest first.
  const seen = appointments.filter((item) => hasTakenPlace(item, now));
  if (seen.length === 0) return null;

  const ids = appointments.map((appointment) => appointment.id);
  const [notes, summaries, labOrders, profiles] = await Promise.all([
    getAppointmentNotes(ids),
    getVisitSummaries(ids),
    getLabOrders(ids),
    getMedicalProfiles([careRecipientId]),
  ]);

  // The newest booking has the freshest names and contact details.
  const [latest] = appointments;
  return {
    patient: {
      name: latest.careRecipientName,
      // "Sara Khan's child" for a family member; null for the holder.
      bookedBy: bookedByLabel(latest),
      // The account holder books, gets the messages and is the contact.
      accountId: latest.patientId,
      holderName: latest.patientName,
      email: latest.patientEmail,
      phone:
        appointments.find((item) => item.patientPhone)?.patientPhone ?? null,
    },
    firstVisit: seen.at(-1)!,
    nextVisit: appointments.findLast((item) => isUpcoming(item, now)) ?? null,
    completedVisits: appointments.filter((item) => item.status === "completed")
      .length,
    appointments,
    notes,
    prescriptions,
    summaries,
    labOrders,
    profile: profiles[careRecipientId] ?? null,
    previousVisits: countPreviousVisits(appointments),
  };
}

export type PatientChart = NonNullable<
  Awaited<ReturnType<typeof getPatientChart>>
>;
