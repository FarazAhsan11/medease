import type { Appointment } from "@/features/appointments/lib/appointments";

export const VISITS_PER_PAGE = 25;
export const PATIENTS_PER_PAGE = 24;

// The appointments page's tabs, each read from the database a page at a time.
export type DoctorView = "upcoming" | "needsOutcome" | "past" | "cancelled";

export type DoctorCounts = Record<DoctorView, number> & {
  // Not cancelled, today in the doctor's timezone.
  today: number;
  // Upcoming and starting within seven days.
  nextWeek: number;
  patients: number;
};

// Completed visits each patient had before each appointment, keyed by
// appointment id. One pass in time order, for a list that holds every visit
// with one patient (the chart).
export function countPreviousVisits(appointments: Appointment[]) {
  const counts: Record<string, number> = {};
  const completedSoFar = new Map<string, number>();

  for (const appointment of [...appointments].sort((a, b) =>
    a.startsAt.localeCompare(b.startsAt),
  )) {
    const before = completedSoFar.get(appointment.patientId) ?? 0;
    counts[appointment.id] = before;
    if (appointment.status === "completed") {
      completedSoFar.set(appointment.patientId, before + 1);
    }
  }
  return counts;
}

export type VisitTime = { startsAt: string; timezone: string };

export type PatientSummary = {
  patientId: string;
  name: string;
  email: string;
  phone: string | null;
  completedVisits: number;
  // At least one visit has taken place, which opens their chart.
  seen: boolean;
  lastVisit: VisitTime | null;
  nextVisit: VisitTime | null;
};
