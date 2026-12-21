"use client";

import { ClockAlertIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { getCallWindow } from "@/features/appointments/lib/appointments";
import { sendRunningLate } from "@/features/video-call/actions/send-running-late";
import { RUNNING_LATE_MINUTES } from "@/features/video-call/lib/running-late";
import { useFormAction } from "@/hooks/use-form-action";
import { useNow } from "@/hooks/use-now";
import { initialFormState } from "@/lib/form-state";

type RunningLateButtonsProps = {
  appointmentId: string;
  startsAt: string;
  endsAt: string;
};

const LEAD_MS = 30 * 60_000;

// CALL-06: one tap tells the patient how late the doctor will be. Shown from
// half an hour before the start until the call closes, as send_running_late
// allows.
export function RunningLateButtons({
  appointmentId,
  startsAt,
  endsAt,
}: RunningLateButtonsProps) {
  const now = useNow();
  const { pending, onSubmit } = useFormAction(sendRunningLate, initialFormState);
  const { closesAt } = getCallWindow(startsAt, endsAt);

  if (now === 0 || now < Date.parse(startsAt) - LEAD_MS || now >= closesAt) {
    return null;
  }

  return (
    <div
      role="group"
      aria-labelledby={`running-late-${appointmentId}`}
      className="grid gap-2 rounded-xl border p-3"
    >
      <p
        id={`running-late-${appointmentId}`}
        className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
      >
        <ClockAlertIcon className="size-3.5" aria-hidden />
        Running late? Tell the patient
      </p>
      <div className="flex flex-wrap gap-1.5">
        {RUNNING_LATE_MINUTES.map((minutes) => (
          <form key={minutes} method="post" onSubmit={onSubmit}>
            <input type="hidden" name="appointmentId" value={appointmentId} />
            <input type="hidden" name="minutes" value={minutes} />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={pending}
              aria-label={`${minutes} minutes late`}
            >
              {minutes} min
            </Button>
          </form>
        ))}
      </div>
    </div>
  );
}
