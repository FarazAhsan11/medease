import { listUpcomingPatientAppointments } from "@/features/appointments/data/appointments";
import { groupAppointments } from "@/features/appointments/lib/appointments";
import { PersonFilter } from "@/features/family/components/person-filter";
import { getPeople } from "@/features/family/data/people";
import { findPerson } from "@/features/family/lib/people";
import { getPatientLabBookings } from "@/features/lab-booking/data/lab-bookings";
import { LabResultsCard } from "@/features/patient-dashboard/components/lab-results-card";
import { MedicationRemindersCard } from "@/features/patient-dashboard/components/medication-reminders-card";
import { NextAppointmentBanner } from "@/features/patient-dashboard/components/next-appointment-banner";
import { QuickActions } from "@/features/patient-dashboard/components/quick-actions";
import { TodoListCard } from "@/features/patient-dashboard/components/todo-list-card";
import { UpcomingVisitsCard } from "@/features/patient-dashboard/components/upcoming-visits-card";
import { getPatientTodos } from "@/features/patient-dashboard/data/todos";
import { listPatientPrescriptions } from "@/features/prescriptions/data/prescriptions";
import { getCurrentMedicines } from "@/features/prescriptions/lib/prescriptions";
import { patientRoutes } from "@/config/routes";
import { requireRole } from "@/lib/auth/session";
import { CLINIC_TIMEZONE, toDateKey } from "@/lib/datetime";

export default async function PatientOverviewPage({
  searchParams,
}: PageProps<"/patient">) {
  const user = await requireRole("patient");
  const [people, params] = await Promise.all([
    getPeople(user.id),
    searchParams,
  ]);
  // One person's at a time (PRO-03), filtered in the queries.
  const person = findPerson(people, params.person);
  const personId = person?.id ?? null;
  const [appointments, prescriptions, labBookings, todos] = await Promise.all([
    listUpcomingPatientAppointments(user.id, personId),
    listPatientPrescriptions(user.id, personId),
    getPatientLabBookings(user.id, 3, false, personId),
    getPatientTodos(personId),
  ]);
  const { upcoming } = groupAppointments(appointments);
  const [next] = upcoming;
  const medicines = getCurrentMedicines(prescriptions);

  return (
    <>
      <NextAppointmentBanner
        patientName={user.name}
        appointment={next ?? null}
      />
      <PersonFilter
        people={people}
        active={person}
        href={patientRoutes.homeFor}
      />
      <TodoListCard
        todos={todos}
        people={people}
        today={toDateKey(new Date(), CLINIC_TIMEZONE)}
      />
      <QuickActions />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
          <UpcomingVisitsCard appointments={upcoming.slice(0, 3)} />
          <LabResultsCard bookings={labBookings} />
        </div>
        <MedicationRemindersCard medicines={medicines} />
      </div>
    </>
  );
}
