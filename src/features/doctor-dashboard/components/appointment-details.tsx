import { MailIcon, PhoneIcon } from "lucide-react";

import { DetailList } from "@/components/shared/detail-list";
import { doctorRoutes } from "@/config/routes";
import { UserAvatar } from "@/components/shared/user-avatar";
import type { AppointmentNote } from "@/features/appointments/lib/appointment-notes";
import { AppointmentStatusBadge } from "@/features/appointments/components/appointment-status-badge";
import { CancelAppointmentDialog } from "@/features/appointments/components/cancel-appointment-dialog";
import {
  canChangeOutcome,
  isActive,
  isUpcoming,
  needsOutcome,
  type Appointment,
} from "@/features/appointments/lib/appointments";
import { AppointmentNotes } from "@/features/doctor-dashboard/components/appointment-notes";
import { AppointmentOutcomeButtons } from "@/features/doctor-dashboard/components/appointment-outcome-buttons";
import { AppointmentOutcomeChange } from "@/features/doctor-dashboard/components/appointment-outcome-change";
import { AppointmentPrescription } from "@/features/doctor-dashboard/components/appointment-prescription";
import { AppointmentCertificateLink } from "@/features/certificates/components/appointment-certificate-link";
import { bookedByLabel } from "@/features/family/lib/relations";
import { DoctorLabOrder } from "@/features/lab-orders/components/doctor-lab-order";
import type { LabOrder } from "@/features/lab-orders/lib/lab-orders";
import { MedicalProfileDetails } from "@/features/medical-profile/components/medical-profile-details";
import type { MedicalProfile } from "@/features/medical-profile/lib/medical-profile";
import type { PrescriptionSummary } from "@/features/prescriptions/lib/prescriptions";
import type { VisitSummary } from "@/features/visit-summaries/lib/visit-summaries";
import { DoctorVisitSummary } from "@/features/visit-summaries/components/doctor-visit-summary";
import { JoinCallButton } from "@/features/video-call/components/join-call-button";
import { RunningLateButtons } from "@/features/video-call/components/running-late-buttons";
import { formatDate, formatDateTime, formatTime } from "@/lib/datetime";
import { telHref } from "@/lib/format";
import { formatPhone } from "@/lib/phone";

// "10:02 AM – 10:24 AM (22 min)" once a call has happened.
function describeCall(appointment: Appointment) {
  if (!appointment.callStartedAt) return null;
  const start = formatTime(appointment.callStartedAt, appointment.timezone);
  if (!appointment.callEndedAt) return `Started ${start}`;

  const minutes = Math.max(
    1,
    Math.round(
      (Date.parse(appointment.callEndedAt) -
        Date.parse(appointment.callStartedAt)) /
        60_000,
    ),
  );
  return `${start} – ${formatTime(appointment.callEndedAt, appointment.timezone)} (${minutes} min)`;
}

type AppointmentDetailsProps = {
  appointment: Appointment;
  notes: AppointmentNote | null;
  // Completed visits with this patient, this one excluded.
  previousVisits: number;
  prescription: PrescriptionSummary | null;
  summary: VisitSummary | null;
  labOrder: LabOrder | null;
  // Missing when the booking was cancelled and nothing else is booked.
  profile: MedicalProfile | null;
};

export function AppointmentDetails({
  appointment,
  notes,
  previousVisits,
  prescription,
  summary,
  labOrder,
  profile,
}: AppointmentDetailsProps) {
  const { timezone } = appointment;
  const call = describeCall(appointment);
  const bookedBy = bookedByLabel(appointment);
  // Someone who was prescribed for, sent for tests or given a summary attended.
  const allowNoShow =
    prescription?.status !== "active" &&
    labOrder?.status !== "active" &&
    !summary;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <UserAvatar name={appointment.careRecipientName} className="size-11" />
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            {appointment.careRecipientName}
          </p>
          {bookedBy && (
            <p className="text-xs text-muted-foreground">{bookedBy}</p>
          )}
          <AppointmentStatusBadge appointment={appointment} viewer="doctor" />
        </div>
      </div>

      <div className="grid gap-1.5 text-sm">
        <a
          href={`mailto:${appointment.patientEmail}`}
          className="flex items-center gap-2 text-primary hover:underline"
        >
          <MailIcon className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{appointment.patientEmail}</span>
        </a>
        {appointment.patientPhone && (
          <a
            href={telHref(appointment.patientPhone)}
            className="flex items-center gap-2 text-primary hover:underline"
          >
            <PhoneIcon className="size-4 shrink-0" aria-hidden />
            {formatPhone(appointment.patientPhone)}
          </a>
        )}
      </div>

      <DetailList
        items={[
          { label: "Date", value: formatDate(appointment.startsAt, timezone) },
          {
            label: "Time",
            value: `${formatTime(appointment.startsAt, timezone)} – ${formatTime(appointment.endsAt, timezone)}`,
          },
          {
            label: "Previous visits",
            value: previousVisits === 0 ? "First visit" : previousVisits,
          },
          {
            label: "Booked",
            value: formatDateTime(appointment.createdAt, timezone),
          },
          ...(call ? [{ label: "Video call", value: call }] : []),
        ]}
      />

      {isActive(appointment) && (
        <JoinCallButton
          startsAt={appointment.startsAt}
          endsAt={appointment.endsAt}
          href={doctorRoutes.consultation(appointment.id)}
          className="h-9 w-full"
        />
      )}

      {appointment.status === "booked" && (
        <RunningLateButtons
          appointmentId={appointment.id}
          startsAt={appointment.startsAt}
          endsAt={appointment.endsAt}
        />
      )}

      <div className="rounded-xl bg-muted p-3 text-sm">
        <p className="text-xs font-medium text-muted-foreground">
          {appointment.status === "cancelled"
            ? "Cancellation reason"
            : "Reason for visit"}
        </p>
        <p className="mt-1">
          {(appointment.status === "cancelled"
            ? appointment.cancellationReason
            : appointment.reason) ?? "Not provided"}
        </p>
      </div>

      {appointment.status !== "cancelled" && profile && (
        <div className="grid gap-3 border-t pt-5">
          <p className="text-sm font-medium">Medical profile</p>
          <MedicalProfileDetails profile={profile} />
        </div>
      )}

      {appointment.status !== "cancelled" && (
        <div className="border-t pt-5">
          <AppointmentNotes appointment={appointment} note={notes} />
        </div>
      )}

      <DoctorVisitSummary appointment={appointment} summary={summary} />

      <AppointmentPrescription
        appointment={appointment}
        prescription={prescription}
      />

      <DoctorLabOrder appointment={appointment} order={labOrder} />

      <AppointmentCertificateLink appointment={appointment} />

      {needsOutcome(appointment) && (
        <div className="grid gap-2 border-t pt-5">
          <p className="text-xs text-muted-foreground">
            How did this appointment go?
          </p>
          <AppointmentOutcomeButtons
            appointmentId={appointment.id}
            allowNoShow={allowNoShow}
          />
        </div>
      )}

      {canChangeOutcome(appointment, allowNoShow) && (
        <div className="border-t pt-5">
          <AppointmentOutcomeChange appointment={appointment} />
        </div>
      )}

      {isUpcoming(appointment) && (
        <div className="border-t pt-4">
          <CancelAppointmentDialog
            appointmentId={appointment.id}
            summary={`${appointment.careRecipientName} on ${formatDateTime(appointment.startsAt, timezone)}`}
            notify="patient"
            triggerLabel="Cancel appointment"
          />
        </div>
      )}
    </div>
  );
}
