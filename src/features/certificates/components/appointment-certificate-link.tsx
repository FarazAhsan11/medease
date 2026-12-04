import { FileBadgeIcon } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { doctorRoutes } from "@/config/routes";
import type { Appointment } from "@/features/appointments/lib/appointments";
import {
  certificateBlockMessages,
  getCertificateBlock,
} from "@/features/certificates/lib/certificates";

// The certificate part of the appointment details: the way to the page that
// issues, prints or cancels one. A cancelled or no-show visit has none.
export function AppointmentCertificateLink({
  appointment,
}: {
  appointment: Appointment;
}) {
  const block = getCertificateBlock(appointment);
  if (block === "cancelled" || block === "no_show") return null;

  return (
    <div className="grid gap-2 border-t pt-5">
      <p className="text-sm font-medium">Medical certificate</p>
      <p className="text-xs text-muted-foreground">
        {block === "not_started"
          ? certificateBlockMessages.not_started
          : block === "window_closed"
            ? `${certificateBlockMessages.window_closed} You can still view or cancel one.`
            : "Sick leave or fitness to resume, with a code anyone can check."}
      </p>
      {block !== "not_started" && (
        <Link
          href={doctorRoutes.certificate(appointment.id)}
          className={buttonVariants({
            size: "sm",
            variant: "outline",
            className: "w-fit gap-1.5",
          })}
        >
          <FileBadgeIcon aria-hidden />
          Open certificates
        </Link>
      )}
    </div>
  );
}
