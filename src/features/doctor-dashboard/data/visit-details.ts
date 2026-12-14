import "server-only";

import { getAppointmentNotes } from "@/features/appointments/data/appointment-notes";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { countPreviousVisits } from "@/features/doctor-dashboard/data/doctor-lists";
import { getLabOrders } from "@/features/lab-orders/data/lab-orders";
import { getMedicalProfiles } from "@/features/medical-profile/data/medical-profiles";
import { getDoctorPrescriptionSummaries } from "@/features/prescriptions/data/prescriptions";
import { getVisitSummaries } from "@/features/visit-summaries/data/visit-summaries";

// What a doctor's list shows beside each appointment on the page, read in one
// round of queries keyed by the page's appointment ids.
export async function getVisitDetails(
  doctorId: string,
  appointments: Appointment[],
) {
  const ids = appointments.map((item) => item.id);
  const [notes, summaries, labOrders, profiles, prescriptions, previousVisits] =
    await Promise.all([
      getAppointmentNotes(ids),
      getVisitSummaries(ids),
      getLabOrders(ids),
      getMedicalProfiles(appointments.map((item) => item.careRecipientId)),
      getDoctorPrescriptionSummaries(doctorId, { appointmentIds: ids }),
      countPreviousVisits(ids),
    ]);
  return { notes, summaries, labOrders, profiles, prescriptions, previousVisits };
}

export type VisitDetails = Awaited<ReturnType<typeof getVisitDetails>>;
