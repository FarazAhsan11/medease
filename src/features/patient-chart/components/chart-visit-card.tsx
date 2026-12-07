import type { AppointmentNote } from "@/features/appointments/lib/appointment-notes";
import { AppointmentStatusBadge } from "@/features/appointments/components/appointment-status-badge";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { AppointmentDetailsSheet } from "@/features/doctor-dashboard/components/appointment-details-sheet";
import { LabOrderBadge } from "@/features/lab-orders/components/lab-order-badge";
import { LabOrderTests } from "@/features/lab-orders/components/lab-order-tests";
import type { LabOrder } from "@/features/lab-orders/lib/lab-orders";
import type { MedicalProfile } from "@/features/medical-profile/lib/medical-profile";
import { NoteAddenda } from "@/features/doctor-dashboard/components/note-addenda";
import { NoteMeta } from "@/features/doctor-dashboard/components/note-meta";
import { ChartSection } from "@/features/patient-chart/components/chart-section";
import { PrescriptionStatusBadge } from "@/features/prescriptions/components/prescription-status-badge";
import type { PrescriptionSummary } from "@/features/prescriptions/lib/prescriptions";
import { VisitSummaryView } from "@/features/visit-summaries/components/visit-summary-view";
import type { VisitSummary } from "@/features/visit-summaries/lib/visit-summaries";
import { formatDate, formatTime } from "@/lib/datetime";

type ChartVisitCardProps = {
  appointment: Appointment;
  notes: AppointmentNote | null;
  previousVisits: number;
  prescription: PrescriptionSummary | null;
  summary: VisitSummary | null;
  labOrder: LabOrder | null;
  profile: MedicalProfile | null;
};

// One visit in the chart, read at a glance. Details opens the same sheet as
// the appointments page, for notes, the summary, the prescription, lab tests
// and actions.
export function ChartVisitCard(props: ChartVisitCardProps) {
  const { appointment, notes, prescription, summary, labOrder } = props;
  const { timezone } = appointment;
  const cancelled = appointment.status === "cancelled";

  return (
    <article className="grid gap-4 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h3 className="text-sm font-semibold">
            {formatDate(appointment.startsAt, timezone)}
          </h3>
          <p className="text-xs text-muted-foreground">
            {formatTime(appointment.startsAt, timezone)} –{" "}
            {formatTime(appointment.endsAt, timezone)}
            {/* The chart is the account's; name a family member's visits. */}
            {appointment.careRecipientRelation !== "self" &&
              ` · For ${appointment.careRecipientName} (${appointment.careRecipientRelation})`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AppointmentStatusBadge appointment={appointment} viewer="doctor" />
          <AppointmentDetailsSheet {...props} />
        </div>
      </div>

      <ChartSection
        title={cancelled ? "Cancellation reason" : "Reason for visit"}
      >
        <p className="text-sm break-words">
          {(cancelled ? appointment.cancellationReason : appointment.reason) ??
            "Not provided"}
        </p>
      </ChartSection>

      {summary && (
        <ChartSection title="Visit summary (seen by the patient)">
          <VisitSummaryView summary={summary} />
        </ChartSection>
      )}

      {prescription && (
        <ChartSection title="Prescription">
          <div className="flex flex-wrap items-center gap-2">
            <PrescriptionStatusBadge status={prescription.status} />
            <p className="text-sm break-words text-muted-foreground">
              {prescription.medicines.join(", ")}
            </p>
          </div>
        </ChartSection>
      )}

      {labOrder && (
        <ChartSection title="Lab tests ordered">
          <div className="grid gap-2">
            <LabOrderBadge order={labOrder} />
            <LabOrderTests order={labOrder} />
          </div>
        </ChartSection>
      )}

      {notes && (notes.text || notes.addenda.length > 0) && (
        <ChartSection title="Your private notes">
          <div className="grid gap-2">
            {notes.text && (
              <p className="rounded-xl bg-muted p-3 text-sm break-words whitespace-pre-line">
                {notes.text}
              </p>
            )}
            <NoteAddenda addenda={notes.addenda} timezone={timezone} />
            <NoteMeta
              appointmentId={appointment.id}
              note={notes}
              timezone={timezone}
            />
          </div>
        </ChartSection>
      )}
    </article>
  );
}
