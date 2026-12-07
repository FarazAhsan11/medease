"use client";

import { RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { setAppointmentOutcome } from "@/features/appointments/actions/set-appointment-outcome";
import {
  outcomeChangeClosesAt,
  type Appointment,
} from "@/features/appointments/lib/appointments";
import { useFormAction } from "@/hooks/use-form-action";
import { formatDateTime } from "@/lib/datetime";
import { initialFormState } from "@/lib/form-state";

type AppointmentOutcomeChangeProps = {
  appointment: Appointment;
};

// FIX-13: a completed or no-show mark can be changed for 24 hours after it was
// first set. The database logs each change.
// Shown only when canChangeOutcome allows it.
export function AppointmentOutcomeChange({
  appointment,
}: AppointmentOutcomeChangeProps) {
  const { pending, onSubmit } = useFormAction(
    setAppointmentOutcome,
    initialFormState,
  );
  const closesAt = outcomeChangeClosesAt(appointment);
  const next = appointment.status === "completed" ? "no_show" : "completed";
  if (closesAt === null) return null;

  return (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground">
        Marked by mistake? You can change it until{" "}
        {formatDateTime(new Date(closesAt), appointment.timezone)}.
      </p>
      <form method="post" onSubmit={onSubmit}>
        <input type="hidden" name="appointmentId" value={appointment.id} />
        <input type="hidden" name="outcome" value={next} />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={pending}
          className="gap-1.5"
        >
          <RotateCcwIcon aria-hidden />
          {next === "no_show" ? "Change to no-show" : "Change to completed"}
        </Button>
      </form>
    </div>
  );
}
