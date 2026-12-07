import type { Metadata } from "next";
import { HistoryIcon } from "lucide-react";
import { notFound } from "next/navigation";

import { BackLink } from "@/components/shared/back-link";
import { DashboardPageHeader } from "@/components/shared/dashboard-page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { doctorRoutes } from "@/config/routes";
import { getNoteHistory } from "@/features/appointments/data/appointment-notes";
import { getAppointment } from "@/features/appointments/data/appointments";
import { NoteHistoryList } from "@/features/doctor-dashboard/components/note-history-list";
import { requireRole } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/datetime";

export const metadata: Metadata = {
  title: "Notes history",
};

export default async function DoctorNotesHistoryPage({
  params,
}: PageProps<"/doctor/appointments/[appointmentId]/notes">) {
  const user = await requireRole("doctor");
  const { appointmentId } = await params;

  const appointment = await getAppointment(appointmentId);
  if (!appointment || appointment.doctorId !== user.id) notFound();
  const entries = await getNoteHistory(appointment.id);

  return (
    <div className="grid gap-6">
      <div className="grid gap-4">
        <BackLink href={doctorRoutes.appointments}>
          Back to appointments
        </BackLink>
        <DashboardPageHeader
          title="Notes history"
          description={`Your private notes on the visit with ${appointment.careRecipientName} on ${formatDateTime(appointment.startsAt, appointment.timezone)}. Every save is kept, and only you can see them.`}
        />
      </div>
      {entries.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="No notes yet"
          description="Notes you save on this visit, and any addenda, appear here."
        />
      ) : (
        <NoteHistoryList entries={entries} timezone={appointment.timezone} />
      )}
    </div>
  );
}
