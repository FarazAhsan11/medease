import "server-only";

import { listPatientAppointments } from "@/features/appointments/data/appointments";
import { hasTakenPlace } from "@/features/appointments/lib/appointments";
import { aboutPerson } from "@/features/family/lib/people";
import { buildTimeline } from "@/features/health-timeline/lib/health-timeline";
import { listPatientLabReports } from "@/features/lab-reports/data/lab-reports";
import type { PatientDocument } from "@/features/patient-documents/lib/patient-documents";
import { listPatientPrescriptions } from "@/features/prescriptions/data/prescriptions";
import { getVisitSummaries } from "@/features/visit-summaries/data/visit-summaries";

// Every loader reads through row level security, so a patient sees only their
// own records. The records page loads the documents too, so it passes in that
// request rather than starting a second one. With a person, only the records
// about them (PRO-03).
export async function getHealthTimeline(
  patientId: string,
  documentsLoading: Promise<PatientDocument[]>,
  personId: string | null,
) {
  const now = Date.now();
  const loaded = await Promise.all([
    listPatientAppointments(patientId, personId),
    listPatientPrescriptions(patientId, personId),
    documentsLoading,
    listPatientLabReports(patientId),
  ]);
  const [appointments, prescriptions] = loaded;
  // Documents and lab reports are read whole, so filter them here.
  const documents = aboutPerson(loaded[2], personId);
  const labReports = aboutPerson(loaded[3], personId);
  const summaries = await getVisitSummaries(
    appointments
      .filter((appointment) => hasTakenPlace(appointment, now))
      .map((appointment) => appointment.id),
  );

  return buildTimeline(
    { appointments, summaries, prescriptions, documents, labReports },
    now,
  );
}
