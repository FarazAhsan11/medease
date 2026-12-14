import type { Metadata } from "next";

import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import {
  parseVisitsView,
  VisitsTabs,
} from "@/features/doctor-dashboard/components/visits-tabs";
import {
  countDoctorAppointments,
  getDoctorAppointmentsPage,
} from "@/features/doctor-dashboard/data/doctor-lists";
import { getVisitDetails } from "@/features/doctor-dashboard/data/visit-details";
import { requireRole } from "@/lib/auth/session";
import { searchParam } from "@/lib/directory-search";
import { parseCursor } from "@/lib/keyset-cursor";

export const metadata: Metadata = {
  title: "Appointments",
};

export default async function DoctorAppointmentsPage({
  searchParams,
}: PageProps<"/doctor/appointments">) {
  const params = await searchParams;
  const view = parseVisitsView(searchParam(params.view));
  const cursor = parseCursor(searchParam(params.after));
  const user = await requireRole("doctor");
  const [{ appointments, more }, counts] = await Promise.all([
    getDoctorAppointmentsPage(view, { cursor }),
    countDoctorAppointments(),
  ]);
  const details = await getVisitDetails(user.id, appointments);

  return (
    <>
      <DashboardPageHeader
        title="Appointments"
        description="Everything booked with you. Open an appointment for patient details, notes, visit summaries, prescriptions, lab tests and actions."
      />
      <VisitsTabs
        view={view}
        counts={counts}
        appointments={appointments}
        details={details}
        more={more}
        paged={cursor !== null}
      />
    </>
  );
}
