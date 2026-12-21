import { CalendarXIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";

import { BackLink } from "@/components/shared/back-link";
import { buttonVariants } from "@/components/ui/button";
import { CallNotice } from "@/features/video-call/components/call-notice";
import { CallRoom } from "@/features/video-call/components/call-room";
import {
  getCallAppointment,
  getRunningLate,
} from "@/features/video-call/data/call-appointment";
import type { CallRole } from "@/features/video-call/lib/call-connection";
import { getIceServers } from "@/features/video-call/lib/ice-servers";
import { bookedByLabel } from "@/features/family/lib/relations";

type ConsultationViewProps = {
  appointmentId: string;
  role: CallRole;
  userId: string;
  backHref: string;
  // Extra actions next to the back link.
  actions?: ReactNode;
};

export async function ConsultationView({
  appointmentId,
  role,
  userId,
  backHref,
  actions,
}: ConsultationViewProps) {
  const [appointment, runningLate] = await Promise.all([
    getCallAppointment(appointmentId),
    role === "patient" ? getRunningLate(appointmentId) : null,
  ]);
  const ownId =
    role === "patient" ? appointment?.patientId : appointment?.doctorId;
  if (!appointment || ownId !== userId) notFound();

  const other =
    role === "patient"
      ? {
          name: appointment.doctorName,
          subtitle: appointment.doctorSpecialization,
        }
      : {
          name: appointment.careRecipientName,
          subtitle: bookedByLabel(appointment) ?? "Patient",
        };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackLink href={backHref}>Back to appointments</BackLink>
        {actions}
      </div>
      {appointment.status === "booked" ? (
        <CallRoom
          appointmentId={appointment.id}
          role={role}
          userId={userId}
          other={other}
          startsAt={appointment.startsAt}
          endsAt={appointment.endsAt}
          timezone={appointment.timezone}
          iceServers={getIceServers()}
          backHref={backHref}
          runningLate={runningLate}
        />
      ) : (
        <CallNotice
          icon={CalendarXIcon}
          title={
            appointment.status === "cancelled"
              ? "This appointment was cancelled"
              : "This appointment is already closed"
          }
          description="There's no call for it anymore."
        >
          <Link
            href={backHref}
            className={buttonVariants({ variant: "secondary" })}
          >
            Back to appointments
          </Link>
        </CallNotice>
      )}
    </>
  );
}
