import "server-only";

import {
  toAppointment,
  type AppointmentRow,
} from "@/features/appointments/lib/appointments";
import { APPOINTMENT_COLUMNS } from "@/features/appointments/data/appointments";
import {
  PATIENTS_PER_PAGE,
  VISITS_PER_PAGE,
  type DoctorCounts,
  type DoctorView,
  type PatientSummary,
} from "@/features/doctor-dashboard/lib/practice";
import type { CareRecipientRelation } from "@/features/family/lib/relations";
import type { KeysetCursor } from "@/lib/keyset-cursor";
import { createClient } from "@/lib/supabase/server";

// The doctor's lists are read a page at a time by database functions that
// check the caller (FIX-22, `*_doctor_lists.sql`).

const RPC_VIEW: Record<DoctorView | "today", string> = {
  upcoming: "upcoming",
  needsOutcome: "needs_outcome",
  past: "past",
  cancelled: "cancelled",
  today: "today",
};

export async function getDoctorAppointmentsPage(
  view: DoctorView | "today",
  { cursor = null, limit = VISITS_PER_PAGE } = {} as {
    cursor?: KeysetCursor | null;
    limit?: number;
  },
) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("get_doctor_appointments", {
      p_view: RPC_VIEW[view],
      p_cursor_at: cursor?.at,
      p_cursor_id: cursor?.id,
      // One more than shown says whether there's a next page.
      p_limit: limit + 1,
    })
    .select(APPOINTMENT_COLUMNS);

  if (error) throw new Error(`get_doctor_appointments: ${error.message}`);
  const rows = data as AppointmentRow[];
  return {
    appointments: rows.slice(0, limit).map(toAppointment),
    more: rows.length > limit,
  };
}

export async function countDoctorAppointments(): Promise<DoctorCounts> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("count_doctor_appointments");
  if (error) throw new Error(`count_doctor_appointments: ${error.message}`);

  const counts = data as Record<string, number>;
  return {
    upcoming: counts.upcoming,
    needsOutcome: counts.needs_outcome,
    past: counts.past,
    cancelled: counts.cancelled,
    today: counts.today,
    nextWeek: counts.next_week,
    patients: counts.patients,
  };
}

// Completed visits before each appointment, keyed by appointment id.
export async function countPreviousVisits(appointmentIds: string[]) {
  if (appointmentIds.length === 0) return {};

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("count_previous_visits", {
    p_appointment_ids: appointmentIds,
  });
  if (error) throw new Error(`count_previous_visits: ${error.message}`);

  return Object.fromEntries(
    (data as { appointment_id: string; previous_visits: number }[]).map(
      (row) => [row.appointment_id, row.previous_visits],
    ),
  ) as Record<string, number>;
}

type PatientRow = {
  care_recipient_id: string;
  patient_id: string;
  name: string;
  relation: CareRecipientRelation;
  holder_name: string;
  email: string;
  phone: string | null;
  completed_visits: number;
  seen: boolean;
  last_visit_at: string | null;
  last_visit_timezone: string | null;
  next_visit_at: string | null;
  next_visit_timezone: string | null;
  total_count: number;
};

const visit = (at: string | null, timezone: string | null) =>
  at && timezone ? { startsAt: at, timezone } : null;

// One row per person the doctor has treated (PRO-03), or only the people on
// one account.
export async function getDoctorPatients(
  query: string,
  page: number,
  accountId?: string,
) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_doctor_patients", {
    p_query: query || undefined,
    p_page: page,
    p_page_size: PATIENTS_PER_PAGE,
    p_account_id: accountId,
  });
  if (error) throw new Error(`get_doctor_patients: ${error.message}`);

  const rows = data as PatientRow[];
  return {
    total: rows[0]?.total_count ?? 0,
    patients: rows.map((row): PatientSummary => ({
      careRecipientId: row.care_recipient_id,
      patientId: row.patient_id,
      name: row.name,
      relation: row.relation,
      holderName: row.holder_name,
      email: row.email,
      phone: row.phone,
      completedVisits: row.completed_visits,
      seen: row.seen,
      lastVisit: visit(row.last_visit_at, row.last_visit_timezone),
      nextVisit: visit(row.next_visit_at, row.next_visit_timezone),
    })),
  };
}
